import { getSupabaseClient, validatePublicEnv } from '@/lib/supabase';

interface EdgeApiError {
  readonly ok: false;
  readonly errorCode: string;
  readonly message: string;
  readonly retryAfterSeconds?: number;
}

export async function getAccessTokenOrThrow(): Promise<string> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase client is not configured.');
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Session expired. Please verify your college email again.');
  return token;
}

export async function callEdgeFunction<T>(
  fnName: string,
  body: Record<string, unknown>,
  accessToken?: string
): Promise<T> {
  const { url, anonKey } = validatePublicEnv(process.env as Record<string, string | undefined>);
  const authToken = accessToken ?? anonKey;

  const res = await fetch(`${url}/functions/v1/${fnName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${authToken}`,
    },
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
