import { getSupabaseClient, validatePublicEnv } from '@/lib/supabase';

export interface ActiveCollege {
  readonly id: string;
  readonly slug: string;
  readonly display_name: string;
  readonly city: string;
  readonly allowed_email_domains: readonly string[];
}

export interface LegalRegionInfo {
  readonly code: string;
  readonly consent_text_version: string;
  readonly grievance_contact: {
    readonly status?: string;
    readonly entityName?: string;
    readonly officerName?: string;
    readonly email?: string;
  };
}

interface EdgeApiError {
  readonly ok: false;
  readonly errorCode: string;
  readonly message: string;
  readonly retryAfterSeconds?: number;
}

async function callEdgeFunction<T>(
  fnName: string,
  body: Record<string, unknown>,
  accessToken?: string
): Promise<T> {
  const { url, anonKey } = validatePublicEnv(process.env as Record<string, string | undefined>);
  const authToken = accessToken ?? anonKey;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: anonKey,
    Authorization: `Bearer ${authToken}`,
  };

  const res = await fetch(`${url}/functions/v1/${fnName}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const payload = (await res.json().catch(() => null)) as (T & EdgeApiError) | null;
  if (!res.ok || !payload) {
    const errMessage = payload?.message ?? `Request failed (${res.status})`;
    const error = new Error(errMessage) as Error & {
      code?: string;
      retryAfterSeconds?: number;
    };
    error.code = payload?.errorCode ?? 'REQUEST_FAILED';
    error.retryAfterSeconds = payload?.retryAfterSeconds;
    throw error;
  }

  return payload;
}

export async function fetchActiveColleges(): Promise<ActiveCollege[]> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase URL and anon key are not configured in local environment.');
  }

  const { data, error } = await client
    .from('colleges')
    .select('id, slug, display_name, city, allowed_email_domains')
    .eq('is_active', true)
    .order('display_name');

  if (error) throw new Error(error.message);
  return (data ?? []) as ActiveCollege[];
}

export async function fetchActiveLegalRegion(code = 'IN'): Promise<LegalRegionInfo | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  const { data, error } = await client
    .from('legal_regions')
    .select('code, consent_text_version, grievance_contact')
    .eq('code', code)
    .eq('is_active', true)
    .maybeSingle();

  if (error) return null;
  return (data as LegalRegionInfo | null) ?? null;
}

export async function requestCollegeOtp(collegeId: string, email: string) {
  return callEdgeFunction<{ ok: true; expiresInSeconds: number; maxAttempts: number }>(
    'auth-request-otp',
    { collegeId, email }
  );
}

export async function verifyCollegeOtp(collegeId: string, email: string, code: string) {
  const result = await callEdgeFunction<{
    ok: true;
    session: { access_token: string; refresh_token: string };
    userId: string;
  }>('auth-verify-otp', { collegeId, email, code });

  const client = getSupabaseClient();
  if (client && result.session) {
    await client.auth.setSession({
      access_token: result.session.access_token,
      refresh_token: result.session.refresh_token,
    });
  }
  return result;
}

async function getAccessTokenOrThrow(): Promise<string> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase client is not configured.');
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Session expired. Please verify your college email again.');
  return token;
}

export async function checkMinimumAge(dobIso: string) {
  const token = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; is18Plus: true; nextStep: 'consent'; consentVersion: string }>(
    'onboarding-age-and-consent',
    { action: 'check_age', dob: dobIso, legalRegionCode: 'IN' },
    token
  );
}

export async function submitAgeAndConsents(
  dobIso: string,
  consents: {
    terms_and_guidelines: true;
    dpdp_privacy_notice: true;
    live_selfie_verification: true;
  }
) {
  const token = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; nextStep: 'pending_selfie'; consentVersion: string }>(
    'onboarding-age-and-consent',
    { action: 'submit_age_and_consents', dob: dobIso, legalRegionCode: 'IN', consents },
    token
  );
}

export async function createLivenessSession() {
  const token = await getAccessTokenOrThrow();
  return callEdgeFunction<{
    ok: true;
    provider: string;
    sessionRef: string;
    clientConfig: Record<string, unknown>;
  }>('verification-liveness', { action: 'create_session' }, token);
}

export async function evaluateLivenessSession(
  sessionRef: string,
  devOutcomeHint?: 'pass' | 'borderline' | 'fail' | 'underage'
) {
  const token = await getAccessTokenOrThrow();
  return callEdgeFunction<{
    ok: true;
    verificationStatus: 'passed' | 'borderline_review' | 'failed' | 'underage_suspected';
    accountStatus: string;
    isVerified: boolean;
  }>(
    'verification-liveness',
    { action: 'evaluate_session', sessionRef, devOutcomeHint },
    token
  );
}
