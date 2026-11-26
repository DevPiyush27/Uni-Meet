import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import {
  evaluateLivenessDecision,
  LIVENESS_THRESHOLDS,
} from '../_shared/liveness-policy.ts';
import { createLivenessProvider } from '../_shared/liveness-provider.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const LivenessRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create_session') }),
  z.object({
    action: z.literal('evaluate_session'),
    sessionRef: z.string().min(6).max(128),
    devOutcomeHint: z.enum(['pass', 'borderline', 'fail', 'underage']).optional(),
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
    const parsed = LivenessRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid verification action payload.', 400);
    }

    const { data: account } = await admin
      .from('accounts')
      .select('status, age_verified_at')
      .eq('id', authUser.userId)
      .maybeSingle();

    if (!account || !account.age_verified_at) {
      return errorResponse('PRECONDITION_FAILED', 'Complete 18+ and consent checks first.', 400);
    }

    if (account.status === 'suspended' || account.status === 'age_blocked') {
      return errorResponse('ACCOUNT_SUSPENDED', 'Account is suspended pending review.', 403);
    }

    const { data: consentRow } = await admin
      .from('user_consents')
      .select('granted')
      .eq('user_id', authUser.userId)
      .eq('consent_type', 'live_selfie_verification')
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!consentRow?.granted) {
      return errorResponse('CONSENT_REQUIRED', 'Live selfie verification consent is required.', 403);
    }

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count: recentAttempts } = await admin
      .from('verification_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', authUser.userId)
      .gte('created_at', since24h);

    if ((recentAttempts ?? 0) >= LIVENESS_THRESHOLDS.maxAttemptsPer24Hours) {
      return errorResponse(
        'DAILY_ATTEMPT_LIMIT',
        'Maximum 3 selfie verification attempts per 24 hours reached.',
        429
      );
    }

    const provider = createLivenessProvider(cfg.livenessProvider, cfg.isLocalDev);

    if (parsed.data.action === 'create_session') {
      const created = await provider.createSession({ userId: authUser.userId });
      return jsonResponse({
        ok: true,
        provider: created.provider,
        sessionRef: created.sessionRef,
        clientConfig: created.clientConfig,
      });
    }

    const rawResult = await provider.evaluateSession({
      userId: authUser.userId,
      sessionRef: parsed.data.sessionRef,
      devOutcomeHint: cfg.isLocalDev ? parsed.data.devOutcomeHint : undefined,
    });

    const decision = evaluateLivenessDecision(rawResult);
    const nowIso = new Date().toISOString();

    await admin.from('verification_attempts').insert({
      user_id: authUser.userId,
      provider: provider.name,
      provider_session_ref: parsed.data.sessionRef,
      status: decision.status,
      liveness_score: rawResult.livenessScore,
      face_match_score: rawResult.faceMatchScore,
      estimated_age_min: rawResult.estimatedAgeMin,
      estimated_age_max: rawResult.estimatedAgeMax,
      created_at: nowIso,
    });

    await admin
      .from('accounts')
      .update({
        status: decision.accountStatus,
        is_verified: decision.isVerified,
        selfie_verified_at: decision.isVerified ? nowIso : null,
        last_reverified_at: decision.isVerified ? nowIso : null,
        updated_at: nowIso,
      })
      .eq('id', authUser.userId);

    if (decision.shouldTriggerUnderageReview) {
      await admin.from('audit_logs').insert({
        actor_id: authUser.userId,
        actor_role: 'system',
        action: 'underage_liveness_signal',
        target_type: 'account',
        target_id: authUser.userId,
        metadata: {
          estimatedAgeMin: rawResult.estimatedAgeMin,
          estimatedAgeMax: rawResult.estimatedAgeMax,
        },
      });
    }

    return jsonResponse({
      ok: true,
      verificationStatus: decision.status,
      accountStatus: decision.accountStatus,
      isVerified: decision.isVerified,
    });
  } catch (err) {
    console.error('verification-liveness error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to process verification.', 500);
  }
});
