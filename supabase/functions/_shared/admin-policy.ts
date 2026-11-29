export type AdminRole = 'moderator' | 'admin';

export interface AdminRoleRow {
  readonly role: AdminRole;
  readonly is_active: boolean;
}

export function decodeJwtPayloadClaims(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (base64.length % 4)) % 4;
    const padded = `${base64}${'='.repeat(padLen)}`;
    const decoded = atob(padded);
    return JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function evaluateAdminMfaAndRole(params: {
  roleRow: AdminRoleRow | null | undefined;
  requiredRole: AdminRole;
  jwtAal: unknown;
  hasVerifiedMfaFactor: boolean;
}): { ok: true; role: AdminRole } | { ok: false; errorCode: string; status: number; message: string } {
  const { roleRow, requiredRole, jwtAal, hasVerifiedMfaFactor } = params;

  if (!roleRow || !roleRow.is_active) {
    return {
      ok: false,
      errorCode: 'FORBIDDEN_ROLE',
      status: 403,
      message: 'Active moderator or admin role required.',
    };
  }

  if (requiredRole === 'admin' && roleRow.role !== 'admin') {
    return {
      ok: false,
      errorCode: 'FORBIDDEN_ROLE',
      status: 403,
      message: 'Administrator role required for this action.',
    };
  }

  if (jwtAal !== 'aal2' || !hasVerifiedMfaFactor) {
    return {
      ok: false,
      errorCode: 'MFA_REQUIRED',
      status: 403,
      message: 'Two-factor authentication (TOTP) is required before moderator/admin actions.',
    };
  }

  return { ok: true, role: roleRow.role };
}
