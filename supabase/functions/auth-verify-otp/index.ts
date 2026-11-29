import { z } from 'zod';
import { hmacSha256Hex, timingSafeEqualHex } from '../_shared/crypto.ts';
import { normalizeCollegeEmail } from '../_shared/domain-policy.ts';
import { errorResponse, getClientIp, jsonResponse } from '../_shared/http.ts';
import { computeOtpBackoffSeconds } from '../_shared/rate-limit.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  hashIdentifier,
} from '../_shared/server.ts';

const VerifyOtpSchema = z.object({
  collegeId: z.string().uuid(),
  email: z.string().min(5).max(254),
  code: z.string().regex(/^\d{6}$/),
  deviceId: z.string().min(4).max(128).optional(),
});

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = VerifyOtpSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Valid collegeId, email, and 6-digit code are required.', 400);
    }

    const cfg = getServerConfig();
    const { admin, anon } = createServiceClients(cfg);
    const clientIp = getClientIp(req);
    const deviceRaw = parsed.data.deviceId ?? req.headers.get('x-device-id') ?? 'unknown-device';

    const ipHash = await hashIdentifier(cfg.hmacSecret, 'ip', clientIp);
    const ipRate = await enforceRateLimitBucket(admin, `otp_ver:ip:${ipHash}`, 20, 600, 900);
    if (!ipRate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many verification attempts.', 429, {
        retryAfterSeconds: ipRate.retryAfterSeconds,
      });
    }

    const norm = normalizeCollegeEmail(parsed.data.email);
    if (!norm.valid) {
      return errorResponse('INVALID_OTP', 'Invalid or expired verification code.', 400);
    }

    const emailHash = await hashIdentifier(cfg.hmacSecret, 'email', norm.normalizedEmail);
    const deviceHash = await hashIdentifier(cfg.hmacSecret, 'device', deviceRaw);

    const [{ data: underageHit }, { data: banHit }] = await Promise.all([
      admin
        .from('underage_blocks')
        .select('id')
        .in('identifier_hash', [emailHash, deviceHash])
        .limit(1)
        .maybeSingle(),
      admin
        .from('safety_ban_ledger')
        .select('id')
        .eq('email_hash', emailHash)
        .limit(1)
        .maybeSingle(),
    ]);

    if (underageHit || banHit) {
      return errorResponse('ELIGIBILITY_BLOCKED', 'This account is not eligible for Uni-Meet.', 403);
    }

    const { data: challenge } = await admin
      .from('otp_challenges')
      .select('*')
      .eq('email_hash', emailHash)
      .eq('college_id', parsed.data.collegeId)
      .is('consumed_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!challenge) {
      return errorResponse('INVALID_OTP', 'Invalid or expired verification code.', 400);
    }

    const nowMs = Date.now();
    if (Date.parse(challenge.expires_at as string) <= nowMs) {
      return errorResponse('INVALID_OTP', 'Invalid or expired verification code.', 400);
    }

    if (challenge.locked_until && Date.parse(challenge.locked_until as string) > nowMs) {
      const waitSec = Math.max(1, Math.ceil((Date.parse(challenge.locked_until as string) - nowMs) / 1000));
      return errorResponse('RATE_LIMITED', 'Please wait before retrying the code.', 429, {
        retryAfterSeconds: waitSec,
      });
    }

    if ((challenge.attempt_count as number) >= (challenge.max_attempts as number)) {
      return errorResponse('OTP_LOCKED', 'Maximum verification attempts exceeded. Request a new code.', 429);
    }

    const expectedHash = await hmacSha256Hex(cfg.hmacSecret, `otp:${emailHash}:${parsed.data.code}`);
    const matches = timingSafeEqualHex(expectedHash, challenge.code_hash as string);

    if (!matches) {
      const nextCount = (challenge.attempt_count as number) + 1;
      const backoffSec = computeOtpBackoffSeconds(nextCount);
      const lockedUntil =
        nextCount >= (challenge.max_attempts as number)
          ? new Date(nowMs + 15 * 60 * 1000).toISOString()
          : new Date(nowMs + backoffSec * 1000).toISOString();

      await admin
        .from('otp_challenges')
        .update({ attempt_count: nextCount, locked_until: lockedUntil })
        .eq('id', challenge.id);

      return errorResponse('INVALID_OTP', 'Invalid or expired verification code.', 400);
    }

    // Consume atomically to prevent replay attacks
    const { data: consumedRow, error: consumeErr } = await admin
      .from('otp_challenges')
      .update({ consumed_at: new Date(nowMs).toISOString() })
      .eq('id', challenge.id)
      .is('consumed_at', null)
      .select('id')
      .maybeSingle();

    if (consumeErr || !consumedRow) {
      return errorResponse('INVALID_OTP', 'Invalid or expired verification code.', 400);
    }

    // Ensure one account per college email
    const { data: existingAccount } = await admin
      .from('accounts')
      .select('id, status')
      .eq('email_hash', emailHash)
      .maybeSingle();

    let userId = existingAccount?.id as string | undefined;

    if (!userId) {
      const { data: created, error: createUserErr } = await admin.auth.admin.createUser({
        email: norm.normalizedEmail,
        email_confirm: true,
        user_metadata: { college_id: parsed.data.collegeId },
      });
      if (createUserErr || !created.user) {
        // Handle race or pre-existing auth user cleanly
        const { data: linkProbe, error: probeErr } = await admin.auth.admin.generateLink({
          type: 'magiclink',
          email: norm.normalizedEmail,
        });
        if (probeErr || !linkProbe.user) {
          return errorResponse('AUTH_CREATE_FAILED', 'Unable to provision account.', 500);
        }
        userId = linkProbe.user.id;
      } else {
        userId = created.user.id;
      }

      await Promise.all([
        admin.from('accounts').upsert(
          {
            id: userId,
            college_id: parsed.data.collegeId,
            email_hash: emailHash,
            email_domain: norm.domain,
            status: 'onboarding',
            email_verified_at: new Date(nowMs).toISOString(),
          },
          { onConflict: 'id' }
        ),
        admin.rpc('increment_telemetry_rollup', {
          p_metric_date: new Date(nowMs).toISOString().slice(0, 10),
          p_metric_key: 'daily_signups',
          p_delta: 1,
        }),
      ]);
    } else if (existingAccount?.status === 'suspended' || existingAccount?.status === 'age_blocked') {
      return errorResponse('ELIGIBILITY_BLOCKED', 'This account is not eligible for Uni-Meet.', 403);
    }

    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email: norm.normalizedEmail,
    });

    const tokenHash = linkData?.properties?.hashed_token;
    if (linkErr || !tokenHash) {
      return errorResponse('SESSION_ISSUE_FAILED', 'Unable to issue verification session.', 500);
    }

    const { data: sessionData, error: sessionErr } = await anon.auth.verifyOtp({
      token_hash: tokenHash,
      type: 'magiclink',
    });

    if (sessionErr || !sessionData.session) {
      return errorResponse('SESSION_ISSUE_FAILED', 'Unable to issue verification session.', 500);
    }

    return jsonResponse({
      ok: true,
      session: sessionData.session,
      userId,
    });
  } catch (err) {
    console.error('auth-verify-otp error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to verify code.', 500);
  }
});
