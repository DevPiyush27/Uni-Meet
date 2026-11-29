import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { hmacSha256Hex } from './crypto.ts';
import { CORS_HEADERS, errorResponse } from './http.ts';
import { evaluateRateLimitState, type RateLimitRecord } from './rate-limit.ts';

export interface ServerConfig {
  readonly supabaseUrl: string;
  readonly serviceRoleKey: string;
  readonly anonKey: string;
  readonly hmacSecret: string;
  readonly isLocalDev: boolean;
  readonly livenessProvider: string | undefined;
}

export function getServerConfig(): ServerConfig {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const configuredEnv = Deno.env.get('APP_ENV') ?? 'dev';

  const isLocalDev =
    configuredEnv === 'dev' &&
    (supabaseUrl.startsWith('http://127.0.0.1') ||
      supabaseUrl.startsWith('http://localhost') ||
      supabaseUrl.startsWith('http://kong'));

  const hmacSecret =
    Deno.env.get('OTP_HMAC_SECRET') ??
    (isLocalDev ? 'local-dev-only-hmac-secret-do-not-use-in-prod' : '');

  if (!supabaseUrl || !serviceRoleKey || !hmacSecret) {
    throw new Error('Missing mandatory server environment configuration.');
  }

  return {
    supabaseUrl,
    serviceRoleKey,
    anonKey,
    hmacSecret,
    isLocalDev,
    livenessProvider: Deno.env.get('LIVENESS_PROVIDER'),
  };
}

export function createServiceClients(cfg: ServerConfig): {
  admin: SupabaseClient;
  anon: SupabaseClient;
} {
  const admin = createClient(cfg.supabaseUrl, cfg.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const anon = createClient(cfg.supabaseUrl, cfg.anonKey || cfg.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return { admin, anon };
}

export function handlePreflight(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return errorResponse('METHOD_NOT_ALLOWED', 'Only POST requests are allowed.', 405);
  }
  return null;
}

export async function requireAuthenticatedUser(
  req: Request,
  admin: SupabaseClient
): Promise<{ userId: string; email: string } | Response> {
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return errorResponse('UNAUTHORIZED', 'Authentication required.', 401);
  }

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user || !data.user.email) {
    return errorResponse('UNAUTHORIZED', 'Invalid or expired session.', 401);
  }

  return { userId: data.user.id, email: data.user.email.toLowerCase() };
}

export async function enforceRateLimitBucket(
  admin: SupabaseClient,
  bucketKey: string,
  maxHits: number,
  windowSeconds: number,
  blockSeconds: number
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const { data: existing } = await admin
    .from('rate_limits')
    .select('window_started_at, hit_count, blocked_until')
    .eq('bucket_key', bucketKey)
    .maybeSingle();

  const { decision, nextState } = evaluateRateLimitState(
    (existing as RateLimitRecord | null) ?? null,
    maxHits,
    windowSeconds,
    blockSeconds
  );

  await admin.from('rate_limits').upsert(
    {
      bucket_key: bucketKey,
      ...nextState,
    },
    { onConflict: 'bucket_key' }
  );

  return decision;
}

export async function hashIdentifier(secret: string, kind: string, raw: string): Promise<string> {
  return hmacSha256Hex(secret, `${kind}:${raw.trim().toLowerCase()}`);
}

/**
 * In local Docker (`supabase start`), Storage SDK signs URLs with internal `http://kong:8000`.
 * Rewrites that internal origin to the externally reachable origin so clients can fetch signed URLs.
 */
export function normalizeSignedStorageUrl(signedUrl: string, req: Request, isLocalDev: boolean): string {
  if (!isLocalDev || !signedUrl.startsWith('http://kong:8000')) {
    return signedUrl;
  }
  const publicBase =
    Deno.env.get('PUBLIC_SUPABASE_URL') ??
    (() => {
      const forwardedHost = req.headers.get('x-forwarded-host');
      const forwardedProto = req.headers.get('x-forwarded-proto') ?? 'http';
      const forwardedPort = req.headers.get('x-forwarded-port');
      if (forwardedHost && !forwardedHost.startsWith('kong')) {
        const hostWithPort =
          forwardedHost.includes(':') || !forwardedPort || forwardedPort === '80' || forwardedPort === '443'
            ? forwardedHost
            : `${forwardedHost}:${forwardedPort}`;
        if (hostWithPort !== '127.0.0.1' && hostWithPort !== 'localhost') {
          return `${forwardedProto}://${hostWithPort}`;
        }
      }
      return 'http://127.0.0.1:54321';
    })();
  return signedUrl.replace('http://kong:8000', publicBase.replace(/\/+$/, ''));
}

/**
 * Sends a transactional email through an HTTPS provider in staging/prod,
 * or via local Mailpit SMTP inside Docker during local development.
 */
export async function sendTransactionalEmail(
  toEmail: string,
  subject: string,
  textBody: string,
  isLocalDev: boolean
): Promise<void> {
  const apiUrl = Deno.env.get('EMAIL_API_URL');
  const apiKey = Deno.env.get('EMAIL_API_KEY');
  const fromEmail = Deno.env.get('EMAIL_FROM') ?? 'verify@unimeet.local';

  if (apiUrl && apiKey) {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject,
        text: textBody,
      }),
    });
    if (!res.ok) {
      throw new Error(`SMTP HTTP delivery failed (${res.status})`);
    }
    return;
  }

  if (!isLocalDev) {
    throw new Error('Custom SMTP provider (EMAIL_API_URL / EMAIL_API_KEY) is required outside dev.');
  }

  // Local Docker Mailpit SMTP delivery (no OTP or sensitive content ever written to logs).
  const smtpHosts = [
    { hostname: 'supabase_inbucket_Uni-meet', port: 1025 },
    { hostname: 'inbucket', port: 1025 },
    { hostname: '127.0.0.1', port: 54325 },
  ];

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  for (const target of smtpHosts) {
    try {
      const conn = await Deno.connect(target);
      try {
        const readLine = async () => {
          const buf = new Uint8Array(1024);
          await conn.read(buf);
          return decoder.decode(buf);
        };
        const writeCmd = async (cmd: string) => {
          await conn.write(encoder.encode(`${cmd}\r\n`));
          return readLine();
        };

        await readLine();
        await writeCmd('HELO localhost');
        await writeCmd(`MAIL FROM:<${fromEmail}>`);
        await writeCmd(`RCPT TO:<${toEmail}>`);
        await writeCmd('DATA');
        await conn.write(
          encoder.encode(
            `From: Uni-Meet <${fromEmail}>\r\nTo: <${toEmail}>\r\nSubject: ${subject}\r\n\r\n${textBody}\r\n.\r\n`
          )
        );
        await readLine();
        await writeCmd('QUIT');
        return;
      } finally {
        conn.close();
      }
    } catch {
      // Try next local Mailpit host alias
    }
  }

  throw new Error('Failed to reach local Mailpit SMTP container.');
}

/**
 * Sends a 6-digit OTP email through an HTTPS provider in staging/prod,
 * or via local Mailpit SMTP inside Docker during local development.
 */
export async function sendOtpEmail(
  toEmail: string,
  otpCode: string,
  collegeName: string,
  isLocalDev: boolean
): Promise<void> {
  const subject = 'Your Uni-Meet verification code';
  const textBody = `Your Uni-Meet code for ${collegeName} is: ${otpCode}\n\nThis code expires in 10 minutes. Never share it with anyone.`;
  await sendTransactionalEmail(toEmail, subject, textBody, isLocalDev);
}
