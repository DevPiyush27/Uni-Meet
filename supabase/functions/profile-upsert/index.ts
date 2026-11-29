import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import {
  ALLOWED_CITY_SCOPE,
  ALLOWED_GENDERS,
  ALLOWED_INTENTS,
  ALLOWED_SHOW_ME,
  ALLOWED_UNIVERSITY_SCOPE,
  validateProfileRules,
} from '../_shared/profile-policy.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const PromptAnswerSchema = z.object({
  promptId: z.string().regex(/^[a-z0-9_]+$/),
  position: z.number().int().min(1).max(3),
  answer: z.string().trim().min(2).max(300),
});

const ProfileUpsertSchema = z.object({
  displayName: z.string().trim().min(2).max(40),
  graduationYear: z.number().int().min(2020).max(2035),
  branch: z.string().trim().max(80).nullable().optional(),
  intents: z.array(z.enum(ALLOWED_INTENTS)).min(1).max(4),
  languages: z.array(z.string().regex(/^[a-z]{2,3}$/)).min(1).max(8),
  gender: z.enum(ALLOWED_GENDERS).nullable().optional(),
  showMe: z.enum(ALLOWED_SHOW_ME).nullable().optional(),
  pronouns: z.string().trim().max(30).nullable().optional(),
  city: z.string().trim().min(2).max(60),
  cityArea: z.string().trim().max(60).nullable().optional(),
  universityScope: z.enum(ALLOWED_UNIVERSITY_SCOPE).default('all_universities'),
  cityScope: z.enum(ALLOWED_CITY_SCOPE).default('same_city'),
  interestIds: z.array(z.string().regex(/^[a-z0-9_]+$/)).min(5).max(8),
  promptAnswers: z.array(PromptAnswerSchema).length(3),
  isPaused: z.boolean().optional(),
});

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);
    const authUser = await requireAuthenticatedUser(req, admin);
    if (authUser instanceof Response) return authUser;

    const rawBody = await req.json().catch(() => null);
    const parsed = ProfileUpsertSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid profile submission fields.', 400);
    }

    const { data: account } = await admin
      .from('accounts')
      .select('college_id, status, age_verified_at')
      .eq('id', authUser.userId)
      .maybeSingle();

    if (!account || !account.age_verified_at) {
      return errorResponse('PRECONDITION_FAILED', 'Complete email and 18+ verification first.', 400);
    }
    if (account.status === 'suspended' || account.status === 'age_blocked' || account.status === 'deleted') {
      return errorResponse('ACCOUNT_NOT_ELIGIBLE', 'Account is not eligible.', 403);
    }

    // Validate curated interest, prompt, and language IDs against active DB reference tables
    const [{ data: activeInterests }, { data: activePrompts }, { data: activeLanguages }, { data: photos }] =
      await Promise.all([
        admin
          .from('interests')
          .select('id')
          .in('id', parsed.data.interestIds)
          .eq('is_active', true),
        admin
          .from('prompts')
          .select('id')
          .in(
            'id',
            parsed.data.promptAnswers.map((p) => p.promptId)
          )
          .eq('is_active', true),
        admin
          .from('languages')
          .select('code')
          .in('code', parsed.data.languages)
          .eq('is_active', true),
        admin
          .from('profile_photos')
          .select('position, moderation_status, face_count')
          .eq('user_id', authUser.userId),
      ]);

    if ((activeInterests ?? []).length !== new Set(parsed.data.interestIds).size) {
      return errorResponse('INVALID_INTERESTS', 'One or more selected interests are invalid.', 400);
    }
    if ((activePrompts ?? []).length !== new Set(parsed.data.promptAnswers.map((p) => p.promptId)).size) {
      return errorResponse('INVALID_PROMPTS', 'One or more selected prompts are invalid.', 400);
    }
    if ((activeLanguages ?? []).length !== new Set(parsed.data.languages).size) {
      return errorResponse('INVALID_LANGUAGES', 'One or more selected languages are invalid.', 400);
    }

    const approvedPhotos = (photos ?? []).filter((p) => p.moderation_status === 'approved');
    const primaryApproved = approvedPhotos.some((p) => p.position === 1 && p.face_count === 1);

    const ruleCheck = validateProfileRules({
      interestIds: parsed.data.interestIds,
      promptAnswers: parsed.data.promptAnswers,
      city: parsed.data.city,
      cityArea: parsed.data.cityArea ?? null,
      approvedPhotoCount: approvedPhotos.length,
      hasApprovedPrimaryPhotoWithOneFace: primaryApproved,
    });

    if (!ruleCheck.ok) {
      return errorResponse(ruleCheck.reasonCode, ruleCheck.message, 400);
    }

    const nowIso = new Date().toISOString();
    const dedupedIntents = Array.from(new Set(parsed.data.intents));
    const dedupedLanguages = Array.from(new Set(parsed.data.languages));

    const { error: profileErr } = await admin.from('profiles').upsert(
      {
        user_id: authUser.userId,
        college_id: account.college_id,
        display_name: parsed.data.displayName,
        graduation_year: parsed.data.graduationYear,
        branch: parsed.data.branch || null,
        intents: dedupedIntents,
        languages: dedupedLanguages,
        gender: parsed.data.gender ?? null,
        pronouns: parsed.data.pronouns || null,
        city: parsed.data.city,
        city_area: parsed.data.cityArea || null,
        is_complete: ruleCheck.isComplete,
        is_paused: parsed.data.isPaused ?? false,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' }
    );

    if (profileErr) {
      return errorResponse('SAVE_FAILED', 'Unable to save profile.', 500);
    }

    await admin.from('discovery_preferences').upsert(
      {
        user_id: authUser.userId,
        show_me: parsed.data.showMe ?? null,
        university_scope: parsed.data.universityScope,
        city_scope: parsed.data.cityScope,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' }
    );

    await admin.from('profile_interests').delete().eq('user_id', authUser.userId);
    await admin.from('profile_interests').insert(
      Array.from(new Set(parsed.data.interestIds)).map((interestId) => ({
        user_id: authUser.userId,
        interest_id: interestId,
      }))
    );

    await admin.from('profile_prompts').delete().eq('user_id', authUser.userId);
    await admin.from('profile_prompts').insert(
      parsed.data.promptAnswers.map((p) => ({
        user_id: authUser.userId,
        prompt_id: p.promptId,
        position: p.position,
        answer: p.answer,
        updated_at: nowIso,
      }))
    );

    return jsonResponse({
      ok: true,
      isComplete: ruleCheck.isComplete,
      approvedPhotoCount: approvedPhotos.length,
    });
  } catch (err) {
    console.error('profile-upsert error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to update profile.', 500);
  }
});
