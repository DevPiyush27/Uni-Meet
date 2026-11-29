import { z } from 'zod';
import { generateNumericOtp, hmacSha256Hex } from '../_shared/crypto.ts';
import { validateCollegeEmailDomain } from '../_shared/domain-policy.ts';
import { errorResponse, getClientIp, jsonResponse } from '../_shared/http.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  hashIdentifier,
  sendOtpEmail,
} from '../_shared/server.ts';

const RequestOtpSchema = z.object({
  collegeId: z.string().uuid(),
  email: z.string().min(5).max(254),
  deviceId: z.string().min(4).max(128).optional(),
});

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = RequestOtpSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Valid collegeId and email are required.', 400);
    }

    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);
    const clientIp = getClientIp(req);
    const deviceRaw = parsed.data.deviceId ?? req.headers.get('x-device-id') ?? 'unknown-device';

    const [ipHash, deviceHash] = await Promise.all([
      hashIdentifier(cfg.hmacSecret, 'ip', clientIp),
      hashIdentifier(cfg.hmacSecret, 'device', deviceRaw),
    ]);

    const ipRate = await enforceRateLimitBucket(admin, `otp_req:ip:${ipHash}`, 10, 600, 900);
    if (!ipRate.allowed) {
      return errorResponse(
        'RATE_LIMITED',
        'Too many requests. Please wait before trying again.',
        429,
        { retryAfterSeconds: ipRate.retryAfterSeconds }
      );
    }

    const devRate = await enforceRateLimitBucket(admin, `otp_req:dev:${deviceHash}`, 5, 600, 900);
    if (!devRate.allowed) {
      return errorResponse(
        'RATE_LIMITED',
        'Too many requests from this device. Please wait before trying again.',
        429,
        { retryAfterSeconds: devRate.retryAfterSeconds }
      );
    }

    const { data: college } = await admin
      .from('colleges')
      .select('id, display_name, allowed_email_domains, is_active')
      .eq('id', parsed.data.collegeId)
      .eq('is_active', true)
      .maybeSingle();

    if (!college) {
      return errorResponse('INVALID_COLLEGE', 'Selected college is not active.', 400);
    }

    const { data: disposableRows } = await admin
      .from('disposable_email_domains')
      .select('domain');
    const disposableSet = new Set(
      (disposableRows ?? []).map((row: { domain: string }) => row.domain.toLowerCase())
    );

    const domainCheck = validateCollegeEmailDomain(
      parsed.data.email,
      college.allowed_email_domains as string[],
      disposableSet
    );

    if (!domainCheck.ok) {
      return errorResponse(
        'INVALID_COLLEGE_EMAIL',
        'Please use a valid non-disposable student email for the selected campus.',
        400
      );
    }

    const emailHash = await hashIdentifier(cfg.hmacSecret, 'email', domainCheck.normalizedEmail);
    const emailRate = await enforceRateLimitBucket(admin, `otp_req:email:${emailHash}`, 3, 600, 900);
    if (!emailRate.allowed) {
      return errorResponse(
        'RATE_LIMITED',
        'Please wait before requesting another verification code.',
        429,
        { retryAfterSeconds: emailRate.retryAfterSeconds }
      );
    }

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

    const otpCode = generateNumericOtp(6);
    const codeHash = await hmacSha256Hex(cfg.hmacSecret, `otp:${emailHash}:${otpCode}`);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await admin.from('otp_challenges').insert({
      email_hash: emailHash,
      college_id: college.id,
      code_hash: codeHash,
      expires_at: expiresAt,
    });

    await sendOtpEmail(
      domainCheck.normalizedEmail,
      otpCode,
      college.display_name as string,
      cfg.isLocalDev
    );

    return jsonResponse({
      ok: true,
      expiresInSeconds: 600,
      maxAttempts: 5,
    });
  } catch (err) {
    console.error('auth-request-otp error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to process verification request.', 500);
  }
});
