import { z } from 'zod';
import { executeFullAccountDeletion } from '../_shared/account-deletion.ts';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const PrivacyActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('privacy_summary') }),
  z.object({ action: z.literal('export_my_data') }),
  z.object({
    action: z.literal('delete_account'),
    confirmationText: z.literal('DELETE'),
    reason: z.string().max(300).optional(),
    idempotencyKey: z.string().min(8).max(128),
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

    const rawBody = await req.json().catch(() => ({ action: 'privacy_summary' }));
    const parsed = PrivacyActionSchema.safeParse(rawBody ?? { action: 'privacy_summary' });
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid privacy request.', 400);
    }

    if (parsed.data.action === 'privacy_summary') {
      const [{ data: acc }, { data: consents }] = await Promise.all([
        admin
          .from('accounts')
          .select('status, is_verified, email_domain, created_at')
          .eq('id', authUser.userId)
          .maybeSingle(),
        admin
          .from('user_consents')
          .select('consent_type, consent_version, granted, recorded_at, legal_region_code')
          .eq('user_id', authUser.userId)
          .order('recorded_at', { ascending: false }),
      ]);

      return jsonResponse({
        ok: true,
        accountStatus: acc?.status ?? 'onboarding',
        isVerified: Boolean(acc?.is_verified),
        emailDomain: acc?.email_domain ?? null,
        consents: consents ?? [],
      });
    }

    if (parsed.data.action === 'export_my_data') {
      const rate = await enforceRateLimitBucket(
        admin,
        `dpdp_export:user:${authUser.userId}`,
        10,
        3600,
        900
      );
      if (!rate.allowed) {
        return errorResponse('RATE_LIMITED', 'Too many export requests. Please wait.', 429, {
          retryAfterSeconds: rate.retryAfterSeconds,
        });
      }

      const [
        { data: acc },
        { data: profile },
        { data: prefs },
        { data: consents },
        { data: interests },
        { data: prompts },
        { data: sentLikes },
        { data: sentCrushes },
        { data: matches },
        { data: strikes },
      ] = await Promise.all([
        admin
          .from('accounts')
          .select('status, is_verified, email_domain, created_at')
          .eq('id', authUser.userId)
          .maybeSingle(),
        admin.from('profiles').select('*').eq('user_id', authUser.userId).maybeSingle(),
        admin.from('discovery_preferences').select('*').eq('user_id', authUser.userId).maybeSingle(),
        admin.from('user_consents').select('*').eq('user_id', authUser.userId),
        admin.from('profile_interests').select('interest_id').eq('user_id', authUser.userId),
        admin.from('profile_prompts').select('prompt_id, position, answer').eq('user_id', authUser.userId),
        admin.from('likes').select('target_type, status, created_at').eq('sender_id', authUser.userId),
        admin.from('crushes').select('week_key, status, created_at').eq('sender_id', authUser.userId),
        admin
          .from('matches')
          .select('id, origin, status, created_at')
          .or(`user_low.eq.${authUser.userId},user_high.eq.${authUser.userId}`),
        admin
          .from('safety_strikes')
          .select('action, reason_code, appeal_status, created_at')
          .eq('user_id', authUser.userId),
      ]);

      await admin.from('audit_logs').insert({
        actor_id: authUser.userId,
        actor_role: 'authenticated',
        action: 'dpdp_data_exported',
        target_type: 'account',
        target_id: authUser.userId,
        metadata: {},
      });

      return jsonResponse({
        ok: true,
        exportedAt: new Date().toISOString(),
        data: {
          account: acc,
          profile,
          discoveryPreferences: prefs,
          consents: consents ?? [],
          interests: interests ?? [],
          prompts: prompts ?? [],
          sentLikes: sentLikes ?? [],
          sentCrushes: sentCrushes ?? [],
          matches: matches ?? [],
          safetyStrikes: strikes ?? [],
        },
      });
    }

    // action === 'delete_account' (F-22 hard erasure)
    const rate = await enforceRateLimitBucket(
      admin,
      `acct_delete:user:${authUser.userId}`,
      3,
      3600,
      3600
    );
    if (!rate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many deletion requests. Please wait.', 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const result = await executeFullAccountDeletion({
      admin,
      cfg,
      userId: authUser.userId,
      email: authUser.email,
      source: 'in_app',
      reason: parsed.data.reason,
      idempotencyKey: parsed.data.idempotencyKey,
    });

    return jsonResponse({
      ok: true,
      status: 'completed',
      deletionRequestId: result.deletionRequestId,
      deletedStorageObjects: result.deletedStorageObjects,
    });
  } catch (err) {
    console.error('account-privacy error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to process privacy request.', 500);
  }
});
