import { z } from 'zod';
import {
  type CandidateMatchInput,
  DROP_CONFIG,
  getIstWeekKey,
  isCandidateEligible,
  scoreDropCandidate,
  type StealthRuleInput,
} from '../_shared/drop-scoring.ts';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { dispatchUserNotification } from '../_shared/notifications.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const DropGenerateSchema = z.object({
  weekKey: z.string().regex(/^\d{4}-W\d{2}$/).optional(),
  dropSize: z.number().int().min(1).max(10).optional(),
  weeklyExposureCap: z.number().int().min(1).max(100).optional(),
});

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);
    const authHeader = req.headers.get('Authorization') ?? '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const isServiceBatch = bearer.length > 0 && bearer === cfg.serviceRoleKey;

    let callerUserId: string | null = null;
    if (!isServiceBatch) {
      const authUser = await requireAuthenticatedUser(req, admin);
      if (authUser instanceof Response) return authUser;
      callerUserId = authUser.userId;
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = DropGenerateSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid Drop generation parameters.', 400);
    }

    const weekKey = parsed.data.weekKey ?? getIstWeekKey();
    const dropSize = isServiceBatch
      ? (parsed.data.dropSize ?? DROP_CONFIG.defaultDropSize)
      : DROP_CONFIG.defaultDropSize;
    const weeklyExposureCap = isServiceBatch
      ? (parsed.data.weeklyExposureCap ?? DROP_CONFIG.defaultWeeklyExposureCap)
      : DROP_CONFIG.defaultWeeklyExposureCap;

    // Fetch verified, complete, unpaused active pool
    const [
      { data: verifiedAccounts },
      { data: activeProfiles },
      { data: prefsRows },
      { data: interestRows },
      { data: stealthRows },
      { data: blockRows },
      { data: priorDrops },
      { data: existingMatches },
      { data: existingLikes },
    ] = await Promise.all([
      admin
        .from('accounts')
        .select('id, updated_at')
        .eq('is_verified', true)
        .eq('status', 'verified'),
      admin
        .from('profiles')
        .select('user_id, college_id, city, graduation_year, branch, gender, intents, languages, updated_at')
        .eq('is_complete', true)
        .eq('is_paused', false),
      admin
        .from('discovery_preferences')
        .select('user_id, show_me, university_scope, city_scope'),
      admin
        .from('profile_interests')
        .select('user_id, interest_id, interests(category)'),
      admin
        .from('stealth_rules')
        .select('user_id, is_enabled, hidden_user_ids, hidden_college_ids, hidden_grad_years, hidden_branches'),
      admin.from('blocks').select('blocker_id, blocked_id'),
      admin.from('drop_items').select('viewer_id, candidate_id, week_key'),
      admin.from('matches').select('user_low, user_high'),
      admin.from('likes').select('sender_id, recipient_id'),
    ]);

    const verifiedMap = new Map((verifiedAccounts ?? []).map((a) => [a.id as string, a]));
    const prefsMap = new Map((prefsRows ?? []).map((p) => [p.user_id as string, p]));

    const userInterests = new Map<string, string[]>();
    const userCategories = new Map<string, string[]>();
    const interestFreq = new Map<string, number>();

    for (const row of interestRows ?? []) {
      const uid = row.user_id as string;
      const iid = row.interest_id as string;
      const cat = ((row.interests as { category?: string } | null)?.category ?? 'other');
      if (!userInterests.has(uid)) userInterests.set(uid, []);
      if (!userCategories.has(uid)) userCategories.set(uid, []);
      userInterests.get(uid)!.push(iid);
      userCategories.get(uid)!.push(cat);
      interestFreq.set(iid, (interestFreq.get(iid) ?? 0) + 1);
    }

    const stealthMap = new Map<string, StealthRuleInput>();
    for (const row of stealthRows ?? []) {
      stealthMap.set(row.user_id as string, {
        isEnabled: Boolean(row.is_enabled),
        hiddenUserIds: (row.hidden_user_ids as string[] | null) ?? [],
        hiddenCollegeIds: (row.hidden_college_ids as string[] | null) ?? [],
        hiddenGradYears: (row.hidden_grad_years as number[] | null) ?? [],
        hiddenBranches: (row.hidden_branches as string[] | null) ?? [],
      });
    }

    const blockedSet = new Set<string>();
    for (const b of blockRows ?? []) {
      blockedSet.add(`${b.blocker_id}:${b.blocked_id}`);
      blockedSet.add(`${b.blocked_id}:${b.blocker_id}`);
    }

    const weeklyExposure = new Map<string, number>();
    const priorSeenSet = new Set<string>();
    for (const item of priorDrops ?? []) {
      priorSeenSet.add(`${item.viewer_id}:${item.candidate_id}`);
      if (item.week_key === weekKey) {
        weeklyExposure.set(
          item.candidate_id as string,
          (weeklyExposure.get(item.candidate_id as string) ?? 0) + 1
        );
      }
    }

    for (const m of existingMatches ?? []) {
      priorSeenSet.add(`${m.user_low}:${m.user_high}`);
      priorSeenSet.add(`${m.user_high}:${m.user_low}`);
    }
    for (const l of existingLikes ?? []) {
      priorSeenSet.add(`${l.sender_id}:${l.recipient_id}`);
    }

    const pool: CandidateMatchInput[] = [];
    for (const p of activeProfiles ?? []) {
      const uid = p.user_id as string;
      const acc = verifiedMap.get(uid);
      if (!acc) continue;
      const pref = prefsMap.get(uid);
      pool.push({
        userId: uid,
        collegeId: p.college_id as string,
        city: p.city as string,
        graduationYear: p.graduation_year as number,
        branch: (p.branch as string | null) ?? null,
        gender: (p.gender as string | null) ?? null,
        showMe: (pref?.show_me as 'men' | 'women' | 'everyone' | null) ?? null,
        universityScope:
          (pref?.university_scope as 'all_universities' | 'my_university_only' | undefined) ??
          'all_universities',
        cityScope: (pref?.city_scope as 'same_city' | 'all_cities' | undefined) ?? 'same_city',
        intents: (p.intents as string[]) ?? [],
        languages: (p.languages as string[]) ?? ['en'],
        interestIds: userInterests.get(uid) ?? [],
        interestCategories: userCategories.get(uid) ?? [],
        lastActiveIso: (p.updated_at as string) ?? (acc.updated_at as string),
        weeklyExposureCount: weeklyExposure.get(uid) ?? 0,
      });
    }

    const targetViewers = callerUserId
      ? pool.filter((u) => u.userId === callerUserId)
      : pool;

    if (callerUserId && targetViewers.length === 0) {
      return errorResponse(
        'PROFILE_INCOMPLETE_OR_UNVERIFIED',
        'Complete your profile and verification to receive Weekly Drops.',
        400
      );
    }

    let usersProcessed = 0;
    let itemsGenerated = 0;

    for (const viewer of targetViewers) {
      // Idempotency: skip if Drop for (viewer, weekKey) already exists
      const { data: existingDrop } = await admin
        .from('weekly_drops')
        .select('id, drop_size')
        .eq('user_id', viewer.userId)
        .eq('week_key', weekKey)
        .maybeSingle();

      if (existingDrop) {
        usersProcessed += 1;
        itemsGenerated += (existingDrop.drop_size as number) ?? 0;
        continue;
      }

      const ranked = pool
        .map((candidate) => ({
          ...candidate,
          weeklyExposureCount: weeklyExposure.get(candidate.userId) ?? candidate.weeklyExposureCount,
        }))
        .filter((candidate) =>
          isCandidateEligible({
            viewer,
            candidate,
            viewerStealth: stealthMap.get(viewer.userId),
            candidateStealth: stealthMap.get(candidate.userId),
            isBlockedBidirectional: blockedSet.has(`${viewer.userId}:${candidate.userId}`),
            alreadyShownOrMatchedOrLiked: priorSeenSet.has(`${viewer.userId}:${candidate.userId}`),
            weeklyExposureCap,
          })
        )
        .map((candidate) => ({
          candidate,
          scored: scoreDropCandidate({
            viewer,
            candidate,
            interestFrequencies: interestFreq,
            totalActiveUsers: pool.length,
            weeklyExposureCap,
          }),
        }))
        .sort((a, b) => b.scored.score - a.scored.score)
        .slice(0, dropSize);

      const { data: insertedDrop, error: dropErr } = await admin
        .from('weekly_drops')
        .insert({
          user_id: viewer.userId,
          week_key: weekKey,
          drop_size: ranked.length,
        })
        .select('id')
        .single();

      if (dropErr || !insertedDrop) {
        continue;
      }

      if (ranked.length > 0) {
        await admin.from('drop_items').insert(
          ranked.map((item, idx) => ({
            drop_id: insertedDrop.id,
            viewer_id: viewer.userId,
            candidate_id: item.candidate.userId,
            week_key: weekKey,
            rank_order: idx + 1,
            match_reasons: {
              sharedInterestCount: item.scored.sharedInterestIds.length,
              sharedIntents: item.scored.sharedIntents,
              sharedLanguages: item.scored.sharedLanguages,
            },
          }))
        );

        for (const item of ranked) {
          weeklyExposure.set(
            item.candidate.userId,
            (weeklyExposure.get(item.candidate.userId) ?? 0) + 1
          );
          priorSeenSet.add(`${viewer.userId}:${item.candidate.userId}`);
        }
        itemsGenerated += ranked.length;
        if (isServiceBatch) {
          await dispatchUserNotification({
            admin,
            userId: viewer.userId,
            kind: 'weekly_drop',
            actorUserId: null,
            title: 'Your Weekly Drop is ready',
            body: `Cycle ${weekKey} has new compatible profiles waiting in Weekly Drop.`,
            routeUrl: '/drop',
          });
        }
      }
      usersProcessed += 1;
    }

    if (isServiceBatch) {
      await admin.from('drop_runs').upsert(
        {
          week_key: weekKey,
          users_processed: usersProcessed,
          items_generated: itemsGenerated,
        },
        { onConflict: 'week_key' }
      );
    }

    return jsonResponse({
      ok: true,
      weekKey,
      usersProcessed,
      itemsGenerated,
    });
  } catch (err) {
    console.error('drop-generate error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to generate Weekly Drop.', 500);
  }
});
