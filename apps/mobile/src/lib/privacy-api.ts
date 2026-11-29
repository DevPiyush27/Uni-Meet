import { createIdempotencyKey } from './discovery-api';
import { callEdgeFunction, getAccessTokenOrThrow } from './edge-client';

export interface ConsentRecordItem {
  readonly consent_type: string;
  readonly consent_version: string;
  readonly granted: boolean;
  readonly recorded_at: string;
  readonly legal_region_code: string;
}

export interface PrivacySummaryResponse {
  readonly ok: true;
  readonly accountStatus: string;
  readonly isVerified: boolean;
  readonly emailDomain: string | null;
  readonly consents: ConsentRecordItem[];
}

export interface DpdpExportResponse {
  readonly ok: true;
  readonly exportedAt: string;
  readonly data: Record<string, unknown>;
}

export async function fetchPrivacySummary(): Promise<PrivacySummaryResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<PrivacySummaryResponse>(
    'account-privacy',
    { action: 'privacy_summary' },
    accessToken
  );
}

export async function exportMyDpdpData(): Promise<DpdpExportResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<DpdpExportResponse>(
    'account-privacy',
    { action: 'export_my_data' },
    accessToken
  );
}

export async function deleteMyAccount(params: {
  reason?: string;
  idempotencyKey?: string;
}): Promise<{ ok: true; status: 'completed'; deletionRequestId: string; deletedStorageObjects: number }> {
  const accessToken = await getAccessTokenOrThrow();
  const trimmedReason = params.reason?.trim() ?? '';
  return callEdgeFunction(
    'account-privacy',
    {
      action: 'delete_account',
      confirmationText: 'DELETE',
      reason: trimmedReason.length > 0 ? trimmedReason : undefined,
      idempotencyKey: params.idempotencyKey ?? createIdempotencyKey('acctdel'),
    },
    accessToken
  );
}
