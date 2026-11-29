import { z } from 'zod';
import { getIstWeekKey } from '../_shared/drop-scoring.ts';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { checkInteractionAllowed } from '../_shared/interaction-guard.ts';
import { dispatchUserNotification } from '../_shared/notifications.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const MAX_CRUSHES_PER_WEEK = 3;

const CrushSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('search_candidates'),
    query: z.string().max(60).optional(),
  }),
  z.object({
    action: z.literal('list_mine'),
  }),
  z.object({
    action: z.literal('add'),
    recipientId: z.string().uuid(),
    idempotencyKey: z.string().min(8).max(128),
  }),
  z.object({
    action: z.literal('withdraw'),
    recipientId: z.string().uuid(),
  }),
]);

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);
    const authUser = await requireAuthenticatedUser(req, admin);
    if (authUser instanceof Response) return authUser;

    const rawBody = await req.json().catch(() => null);
    const parsed = CrushSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid Secret Crush request.', 400);
    }

    const weekKey = getIstWeekKey();

    if (parsed.data.action === 'list_mine') {
      // Strictly sender_id = authUser.userId ONLY. Never reveals incoming crushes.
      const { data: myCrushes } = await admin
        .from('crushes')
        .select('id, recipient_id, week_key, status, created_at')
        .eq('sender_id', authUser.userId)
        .in('status', ['active', 'matched'])
        .order('created_at', { ascending: false });

      const recipientIds = (myCrushes ?? []).map((c) => c.recipient_id as string);
      const { data: profiles } = recipientIds.length
        ? await admin
            .from('profiles')
            .select('user_id, display_name, college_id, colleges(display_name, city)')
            .in('user_id', recipientIds)
        : { data: [] };

      const profMap = new Map((profiles ?? []).map((p) => [p.user_id as string, p]));

      const { count: weeklyCount } = await admin
        .from('crushes')
        .select('id', { count: 'exact', head: true })
        .eq('sender_id', authUser.userId)
        .eq('week_key', weekKey);

      return jsonResponse({
        ok: true,
        weekKey,
        weeklyUsed: weeklyCount ?? 0,
        weeklyLimit: MAX_CRUSHES_PER_WEEK,
        crushes: (myCrushes ?? []).map((c) => {
          const p = profMap.get(c.recipient_id as string) as
            | {
                display_name?: string;
                colleges?: { display_name?: string; city?: string } | null;
              }
            | undefined;
          return {
            id: c.id,
            recipientId: c.recipient_id,
            displayName: p?.display_name ?? 'Student',
            universityName: p?.colleges?.display_name ?? 'Verified University',
            status: c.status,
            weekKey: c.week_key,
          };
        }),
      });
    }

    if (parsed.data.action === 'search_candidates') {
      const { data: callerAcc } = await admin
        .from('accounts')
        .select('is_verified, status')
        .eq('id', authUser.userId)
        .maybeSingle();

      if (!callerAcc?.is_verified || callerAcc.status !== 'verified') {
        return errorResponse('VERIFICATION_REQUIRED', 'Complete verification first.', 403);
      }

      const q = parsed.data.query?.trim().toLowerCase() ?? '';
      // Multi-university search: fetches active complete profiles across ALL approved universities
      const { data: rows } = await admin
        .from('profiles')
        .select('user_id, display_name, graduation_year, city, colleges(display_name)')
        .eq('is_complete', true)
        .eq('is_paused', false)
        .neq('user_id', authUser.userId)
        .limit(40);

      const candidates = [];
      for (const r of rows ?? []) {
        const uid = r.user_id as string;
        const uniName = ((r.colleges as { display_name?: string } | null)?.display_name ?? '');
        if (
          q &&
          !(r.display_name as string).toLowerCase().includes(q) &&
          !uniName.toLowerCase().includes(q)
        ) {
          continue;
        }
        const allowed = await checkInteractionAllowed(admin, authUser.userId, uid);
        if (!allowed) continue;

        candidates.push({
          userId: uid,
          displayName: r.display_name,
          graduationYear: r.graduation_year,
          universityName: uniName,
          city: r.city,
        });
        if (candidates.length >= 20) break;
      }

      return jsonResponse({ ok: true, candidates });
    }

    if (parsed.data.action === 'withdraw') {
      const { data: updated } = await admin
        .from('crushes')
        .update({ status: 'withdrawn', updated_at: new Date().toISOString() })
        .eq('sender_id', authUser.userId)
        .eq('recipient_id', parsed.data.recipientId)
        .eq('status', 'active')
        .select('id')
        .maybeSingle();

      if (!updated) {
        return errorResponse('CANNOT_WITHDRAW', 'No active crush to withdraw.', 400);
      }
      // Note: weekly slot remains counted for this weekKey to prevent add/withdraw enumeration.
      return jsonResponse({ ok: true, status: 'withdrawn' });
    }

    // action === 'add' (leak-proof constant-work branch)
    if (parsed.data.recipientId === authUser.userId) {
      return errorResponse('INVALID_TARGET', 'Cannot add yourself as a Secret Crush.', 400);
    }

    const rate = await enforceRateLimitBucket(
      admin,
      `crush_add:user:${authUser.userId}`,
      10,
      3600,
      1800
    );
    if (!rate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many crush actions. Please wait.', 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    // Idempotent replay
    const { data: existingIdemp } = await admin
      .from('crushes')
      .select('id, status')
      .eq('sender_id', authUser.userId)
      .eq('idempotency_key', parsed.data.idempotencyKey)
      .maybeSingle();

    if (existingIdemp) {
      return jsonResponse({
        ok: true,
        status: existingIdemp.status === 'matched' ? 'matched' : 'recorded',
        isMatch: existingIdemp.status === 'matched',
      });
    }

    // Enforce weekly quota (all crushes created this week count toward the 3/week limit)
    const { count: weeklyCount } = await admin
      .from('crushes')
      .select('id', { count: 'exact', head: true })
      .eq('sender_id', authUser.userId)
      .eq('week_key', weekKey);

    if ((weeklyCount ?? 0) >= MAX_CRUSHES_PER_WEEK) {
      return errorResponse(
        'WEEKLY_CRUSH_LIMIT',
        'You have reached the limit of 3 Secret Crushes this week.',
        429
      );
    }

    // Perform constant-work lookups regardless of target state, block, stealth, or reciprocity
    const low = authUser.userId < parsed.data.recipientId ? authUser.userId : parsed.data.recipientId;
    const high = authUser.userId < parsed.data.recipientId ? parsed.data.recipientId : authUser.userId;

    const [allowed, { data: reciprocal }, { data: existingMatch }] = await Promise.all([
      checkInteractionAllowed(admin, authUser.userId, parsed.data.recipientId),
      admin
        .from('crushes')
        .select('id, status')
        .eq('sender_id', parsed.data.recipientId)
        .eq('recipient_id', authUser.userId)
        .eq('status', 'active')
        .maybeSingle(),
      admin
        .from('matches')
        .select('id, status')
        .eq('user_low', low)
        .eq('user_high', high)
        .maybeSingle(),
    ]);

    const nowIso = new Date().toISOString();

    if (!allowed) {
      // CRITICAL ANTI-ENUMERATION: Identical response and dummy wait work so blocked, stealth,
      // unverified, or missing targets NEVER leak existence or status.
      await admin.from('crushes').select('id').eq('sender_id', authUser.userId).limit(1);
      return jsonResponse({
        ok: true,
        status: 'recorded',
        isMatch: false,
      });
    }

    const isMutual = Boolean(reciprocal) && existingMatch?.status !== 'unmatched';

    const { error: crushErr } = await admin.from('crushes').upsert(
      {
        sender_id: authUser.userId,
        recipient_id: parsed.data.recipientId,
        week_key: weekKey,
        status: isMutual ? 'matched' : 'active',
        idempotency_key: parsed.data.idempotencyKey,
        updated_at: nowIso,
      },
      { onConflict: 'sender_id,recipient_id' }
    );

    if (crushErr) {
      return errorResponse('SAVE_FAILED', 'Unable to record Secret Crush.', 500);
    }

    if (!isMutual) {
      // Equivalent DB lookup work in non-mutual branch to minimize timing side-channels
      await admin.from('matches').select('id').eq('user_low', low).eq('user_high', high).maybeSingle();
      return jsonResponse({
        ok: true,
        status: 'recorded',
        isMatch: false,
      });
    }

    const { data: matchRows, error: matchErr } = await admin.rpc('create_match_atomic', {
      p_user_a: authUser.userId,
      p_user_b: parsed.data.recipientId,
      p_origin: 'secret_crush',
    });

    if (matchErr || !matchRows?.[0]?.match_id) {
      return errorResponse('MATCH_FAILED', 'Unable to finalize match.', 500);
    }

    await admin
      .from('crushes')
      .update({ status: 'matched', updated_at: nowIso })
      .eq('sender_id', parsed.data.recipientId)
      .eq('recipient_id', authUser.userId);

    const matchId = matchRows[0].match_id as string;
    await Promise.all([
      dispatchUserNotification({
        admin,
        userId: authUser.userId,
        kind: 'new_match',
        actorUserId: parsed.data.recipientId,
        matchId,
        title: 'Mutual Secret Crush!',
        body: 'Your Secret Crush picked you too. Open Matches to start chatting.',
        routeUrl: `/chat/${matchId}`,
      }),
      dispatchUserNotification({
        admin,
        userId: parsed.data.recipientId,
        kind: 'new_match',
        actorUserId: authUser.userId,
        matchId,
        title: 'Mutual Secret Crush!',
        body: 'Someone you picked in Secret Crush picked you too.',
        routeUrl: `/chat/${matchId}`,
      }),
    ]);

    return jsonResponse({
      ok: true,
      status: 'matched',
      isMatch: true,
      matchId,
    });
  } catch (err) {
    console.error('crush-submit error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to process Secret Crush.', 500);
  }
});
