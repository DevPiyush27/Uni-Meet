import { z } from 'zod';
import { evaluateMinimumAge } from '../_shared/age-gate.ts';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  hashIdentifier,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const REQUIRED_CONSENTS = [
  'terms_and_guidelines',
  'dpdp_privacy_notice',
  'live_selfie_verification',
] as const;

const AgeConsentPayloadSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('check_age'),
    dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    legalRegionCode: z.string().regex(/^[A-Z]{2}$/).default('IN'),
    deviceId: z.string().min(4).max(128).optional(),
  }),
  z.object({
    action: z.literal('submit_age_and_consents'),
    dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    legalRegionCode: z.string().regex(/^[A-Z]{2}$/).default('IN'),
    consents: z.object({
      terms_and_guidelines: z.literal(true),
      dpdp_privacy_notice: z.literal(true),
      live_selfie_verification: z.literal(true),
    }),
    deviceId: z.string().min(4).max(128).optional(),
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
    const parsed = AgeConsentPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse(
        'INVALID_INPUT',
        'Valid YYYY-MM-DD date of birth and required fields must be provided.',
        400
      );
    }

    const { data: region } = await admin
      .from('legal_regions')
      .select('code, minimum_age_years, consent_text_version, is_active')
      .eq('code', parsed.data.legalRegionCode)
      .eq('is_active', true)
      .maybeSingle();

    if (!region) {
      return errorResponse('INVALID_REGION', 'Unsupported legal region.', 400);
    }

    const ageEval = evaluateMinimumAge(parsed.data.dob, region.minimum_age_years as number);
    if (!ageEval.validDate) {
      return errorResponse('INVALID_DOB', 'Please enter a valid date of birth.', 400);
    }

    const emailHash = await hashIdentifier(cfg.hmacSecret, 'email', authUser.email);
    const deviceRaw = parsed.data.deviceId ?? req.headers.get('x-device-id');
    const deviceHash = deviceRaw
      ? await hashIdentifier(cfg.hmacSecret, 'device', deviceRaw)
      : null;

    if (!ageEval.is18Plus) {
      // Strict 18+ gate: keep only minimal irreversible block hashes, purge user & account.
      const blockRows = [{ identifier_hash: emailHash, identifier_type: 'email_hash' }];
      if (deviceHash) {
        blockRows.push({ identifier_hash: deviceHash, identifier_type: 'device_hash' });
      }
      await admin.from('underage_blocks').upsert(blockRows, { onConflict: 'identifier_hash' });

      await admin.from('audit_logs').insert({
        actor_id: authUser.userId,
        actor_role: 'system',
        action: 'underage_gate_blocked',
        target_type: 'account',
        target_id: authUser.userId,
        metadata: { reason: 'dob_under_minimum_age' },
      });

      await admin.from('accounts').delete().eq('id', authUser.userId);
      await admin.auth.admin.deleteUser(authUser.userId);

      return errorResponse(
        'UNDERAGE_BLOCKED',
        'Uni-Meet is strictly 18+ only. Your signup data has been deleted.',
        403
      );
    }

    if (parsed.data.action === 'check_age') {
      return jsonResponse({
        ok: true,
        is18Plus: true,
        nextStep: 'consent',
        consentVersion: region.consent_text_version,
      });
    }

    const nowIso = new Date().toISOString();

    await admin.from('accounts_private').upsert(
      {
        user_id: authUser.userId,
        dob: ageEval.isoDob,
        is_18_plus: true,
        device_hash: deviceHash,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' }
    );

    const consentRows = REQUIRED_CONSENTS.map((consentType) => ({
      user_id: authUser.userId,
      consent_type: consentType,
      legal_region_code: region.code as string,
      consent_version: region.consent_text_version as string,
      granted: true,
      recorded_at: nowIso,
    }));

    await admin.from('user_consents').insert(consentRows);

    await admin
      .from('accounts')
      .update({
        status: 'pending_selfie',
        age_verified_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', authUser.userId);

    return jsonResponse({
      ok: true,
      nextStep: 'pending_selfie',
      consentVersion: region.consent_text_version,
    });
  } catch (err) {
    console.error(
      'onboarding-age-and-consent error:',
      err instanceof Error ? err.message : 'unknown'
    );
    return errorResponse('INTERNAL_ERROR', 'Unable to save age and consent verification.', 500);
  }
});
