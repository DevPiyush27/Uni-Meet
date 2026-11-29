export type AdminRole = 'moderator' | 'admin';

export interface AdminAuditAction {
  readonly actorRole: AdminRole;
  readonly action: string;
  readonly reasonCode: string;
}

export interface AdminPortalConfig {
  readonly supabaseUrl: string;
  readonly anonKey: string;
  readonly appEnv: 'dev' | 'staging' | 'prod';
}

export interface ObservabilityMetrics {
  readonly p1OpenReports: number;
  readonly p2OpenReports: number;
  readonly p3OpenReports: number;
  readonly appealsPending: number;
  readonly verifiedUsers: number;
  readonly suspendedUsers: number;
  readonly activeMatches: number;
  readonly totalMessages: number;
  readonly deletionsCompleted: number;
}

export interface ModerationQueueItem {
  readonly reportId: string;
  readonly reportedUserId: string;
  readonly reportedDisplayName: string;
  readonly reportedUniversityName: string;
  readonly contextType: string;
  readonly category: string;
  readonly priority: 1 | 2 | 3;
  readonly status: string;
  readonly autoEscalated: boolean;
  readonly evidenceFlagged: boolean;
  readonly blurByDefault: true;
  readonly hasMedia: boolean;
  readonly createdAt: string;
}

export function validateAdminPortalConfig(
  envObj: Record<string, string | undefined>
): AdminPortalConfig {
  for (const key of Object.keys(envObj)) {
    if (!key.startsWith('NEXT_PUBLIC_') && !key.startsWith('ADMIN_PUBLIC_')) continue;
    const upper = key.toUpperCase();
    if (upper.includes('SERVICE_ROLE') || upper.includes('SECRET') || upper.includes('PASSWORD')) {
      throw new Error(`Forbidden secret-like public key in admin portal config: ${key}`);
    }
  }

  const supabaseUrl = (envObj.PUBLIC_SUPABASE_URL ?? envObj.EXPO_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321').replace(/\/+$/, '');
  const anonKey = envObj.PUBLIC_SUPABASE_ANON_KEY ?? envObj.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const rawEnv = envObj.APP_ENV ?? envObj.EXPO_PUBLIC_ENV ?? 'dev';
  const appEnv = rawEnv === 'prod' || rawEnv === 'staging' ? rawEnv : 'dev';

  if (!anonKey || anonKey.length < 10) {
    throw new Error('PUBLIC_SUPABASE_ANON_KEY is required for the Admin & Deletion Portal.');
  }

  return { supabaseUrl, anonKey, appEnv };
}

export function parseJwtAalClaim(accessToken: string): 'aal1' | 'aal2' | null {
  try {
    const parts = accessToken.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const json = JSON.parse(Buffer.from(`${b64}${pad}`, 'base64').toString('utf8')) as {
      aal?: unknown;
    };
    return json.aal === 'aal2' ? 'aal2' : json.aal === 'aal1' ? 'aal1' : null;
  } catch {
    return null;
  }
}

export function createAdminApiClient(params: {
  config: AdminPortalConfig;
  accessToken?: string;
}) {
  const { config, accessToken } = params;

  async function postEdge<T>(fnName: string, body: Record<string, unknown>, requireMfa: boolean): Promise<T> {
    if (requireMfa) {
      if (!accessToken || parseJwtAalClaim(accessToken) !== 'aal2') {
        throw new Error('TOTP Two-Factor Authentication (aal2) is required before accessing moderation endpoints.');
      }
    }

    const token = accessToken ?? config.anonKey;
    const res = await fetch(`${config.supabaseUrl}/functions/v1/${fnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.anonKey,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json()) as T & { ok?: boolean; message?: string };
    if (!res.ok) {
      throw new Error(data.message ?? `Admin API error (${res.status})`);
    }
    return data;
  }

  return {
    getObservabilitySummary: () =>
      postEdge<{ ok: true; role: AdminRole; metrics: ObservabilityMetrics }>('admin-console', { action: 'summary' }, true),
    listQueue: (status?: 'open' | 'in_review' | 'actioned' | 'dismissed', limit = 20) =>
      postEdge<{ ok: true; queue: ModerationQueueItem[] }>(
        'admin-console',
        { action: 'list_queue', ...(status ? { status } : {}), limit: Math.min(20, Math.max(1, limit)) },
        true
      ),
    unblurReportedMedia: (reportId: string, reportedUserId: string) =>
      postEdge<{ ok: true; photos: { id: string; position: number; signedUrl: string | null }[] }>(
        'admin-console',
        { action: 'review_media_unblur', reportId, reportedUserId },
        true
      ),
    resolveReport: (payload: {
      reportId?: string;
      strikeId?: string;
      decision: 'dismiss' | 'warn' | 'temp_suspend' | 'permanent_ban' | 'overturn_appeal';
      reasonCode: string;
    }) => postEdge<{ ok: true }>('admin-console', { action: 'resolve_report', ...payload }, true),
    listAuditLogs: (limit = 20) =>
      postEdge<{ ok: true; logs: Record<string, unknown>[] }>(
        'admin-console',
        { action: 'list_audit_logs', limit: Math.min(25, Math.max(1, limit)) },
        true
      ),
    requestWebDeletion: (email: string) =>
      postEdge<{ ok: true; message: string }>(
        'account-delete-web',
        { action: 'request_web_deletion', email },
        false
      ),
    confirmWebDeletion: (payload: {
      email: string;
      code: string;
      reason?: string;
      idempotencyKey: string;
    }) =>
      postEdge<{ ok: true; status: 'completed'; deletionRequestId?: string; deletedStorageObjects: number }>(
        'account-delete-web',
        { action: 'confirm_web_deletion', ...payload },
        false
      ),
  };
}
