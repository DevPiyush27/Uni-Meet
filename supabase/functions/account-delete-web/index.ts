import { z } from 'zod';
import { executeFullAccountDeletion } from '../_shared/account-deletion.ts';
import { generateNumericOtp, hmacSha256Hex, timingSafeEqualHex } from '../_shared/crypto.ts';
import { errorResponse, getClientIp, jsonResponse } from '../_shared/http.ts';
import { computeOtpBackoffSeconds } from '../_shared/rate-limit.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  hashIdentifier,
  sendOtpEmail,
} from '../_shared/server.ts';

const WebDeletionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('request_web_deletion'),
    email: z.string().email().max(254),
  }),
  z.object({
    action: z.literal('confirm_web_deletion'),
    email: z.string().email().max(254),
    code: z.string().regex(/^\d{6}$/),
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
    const clientIp = getClientIp(req);
    const ipHash = await hashIdentifier(cfg.hmacSecret, 'ip', clientIp);

    const ipRate = await enforceRateLimitBucket(admin, `web_del:ip:${ipHash}`, 10, 600, 900);
    if (!ipRate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many requests. Please wait.', 429, {
        retryAfterSeconds: ipRate.retryAfterSeconds,
      });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = WebDeletionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Valid email and confirmation payload required.', 400);
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const emailHash = await hashIdentifier(cfg.hmacSecret, 'email', normalizedEmail);

    if (parsed.data.action === 'request_web_deletion') {
      const emailRate = await enforceRateLimitBucket(admin, `web_del:email:${emailHash}`, 3, 600, 900);
      if (!emailRate.allowed) {
        return errorResponse('RATE_LIMITED', 'Please wait before requesting another code.', 429, {
          retryAfterSeconds: emailRate.retryAfterSeconds,
        });
      }

      const { data: account } = await admin
        .from('accounts')
        .select('id, college_id, status')
        .eq('email_hash', emailHash)
        .neq('status', 'deleted')
        .maybeSingle();

      // Anti-enumeration: identical work & response whether account exists or not
      if (account?.id && account.college_id) {
        const otpCode = generateNumericOtp(6);
        const codeHash = await hmacSha256Hex(
          cfg.hmacSecret,
          `web_delete:${emailHash}:${otpCode}`
        );
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

        await admin.from('otp_challenges').insert({
          email_hash: emailHash,
          college_id: account.college_id,
          code_hash: codeHash,
          expires_at: expiresAt,
        });

        await sendOtpEmail(
          normalizedEmail,
          otpCode,
          'Account Deletion Confirmation',
          cfg.isLocalDev
        );
      }

      return jsonResponse({
        ok: true,
        message:
          'If an active Uni-Meet account matches that email, a 6-digit deletion confirmation code has been sent.',
      });
    }

    // confirm_web_deletion
    const { data: challenge } = await admin
      .from('otp_challenges')
      .select('*')
      .eq('email_hash', emailHash)
      .is('consumed_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!challenge) {
      return errorResponse('INVALID_CODE', 'Invalid or expired verification code.', 400);
    }

    const nowMs = Date.now();
    if (Date.parse(challenge.expires_at as string) <= nowMs) {
      return errorResponse('INVALID_CODE', 'Invalid or expired verification code.', 400);
    }

    if (challenge.locked_until && Date.parse(challenge.locked_until as string) > nowMs) {
      const waitSec = Math.max(1, Math.ceil((Date.parse(challenge.locked_until as string) - nowMs) / 1000));
      return errorResponse('RATE_LIMITED', 'Too many invalid attempts.', 429, {
        retryAfterSeconds: waitSec,
      });
    }

    if ((challenge.attempt_count as number) >= (challenge.max_attempts as number)) {
      return errorResponse('CODE_LOCKED', 'Maximum attempts exceeded. Request a new code.', 429);
    }

    const expectedHash = await hmacSha256Hex(
      cfg.hmacSecret,
      `web_delete:${emailHash}:${parsed.data.code}`
    );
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

      return errorResponse('INVALID_CODE', 'Invalid or expired verification code.', 400);
    }

    const { data: consumed } = await admin
      .from('otp_challenges')
      .update({ consumed_at: new Date(nowMs).toISOString() })
      .eq('id', challenge.id)
      .is('consumed_at', null)
      .select('id')
      .maybeSingle();

    if (!consumed) {
      return errorResponse('INVALID_CODE', 'Verification code already used.', 400);
    }

    const { data: account } = await admin
      .from('accounts')
      .select('id')
      .eq('email_hash', emailHash)
      .neq('status', 'deleted')
      .maybeSingle();

    if (!account?.id) {
      return jsonResponse({
        ok: true,
        status: 'completed',
        deletedStorageObjects: 0,
      });
    }

    const result = await executeFullAccountDeletion({
      admin,
      cfg,
      userId: account.id as string,
      email: normalizedEmail,
      source: 'web_portal',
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
    console.error('account-delete-web error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to process web deletion request.', 500);
  }
});
