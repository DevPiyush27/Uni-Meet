import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type AdminRole,
  type AdminRoleRow,
  decodeJwtPayloadClaims,
  evaluateAdminMfaAndRole,
} from './admin-policy.ts';
import { errorResponse } from './http.ts';
import { requireAuthenticatedUser } from './server.ts';

export { type AdminRole, type AdminRoleRow, decodeJwtPayloadClaims, evaluateAdminMfaAndRole };

export async function requireAdminWithMfa(params: {
  req: Request;
  admin: SupabaseClient;
  requiredRole?: AdminRole;
}): Promise<{ userId: string; email: string; role: AdminRole } | Response> {
  const { req, admin, requiredRole = 'moderator' } = params;

  const authUser = await requireAuthenticatedUser(req, admin);
  if (authUser instanceof Response) return authUser;

  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const claims = decodeJwtPayloadClaims(token);

  const [{ data: roleRow }, { data: authRecord }] = await Promise.all([
    admin
      .from('admin_roles')
      .select('role, is_active')
      .eq('user_id', authUser.userId)
      .maybeSingle(),
    admin.auth.admin.getUserById(authUser.userId),
  ]);

  const factors = authRecord.user?.factors ?? [];
  const hasVerifiedMfaFactor = factors.some(
    (f: { status?: string }) => f.status === 'verified'
  );

  const verdict = evaluateAdminMfaAndRole({
    roleRow: roleRow as AdminRoleRow | null,
    requiredRole,
    jwtAal: claims?.aal,
    hasVerifiedMfaFactor,
  });

  if (!verdict.ok) {
    await admin.from('audit_logs').insert({
      actor_id: authUser.userId,
      actor_role: 'authenticated',
      action:
        verdict.errorCode === 'MFA_REQUIRED'
          ? 'admin_mfa_challenge_required'
          : 'admin_access_denied',
      target_type: 'admin_console',
      target_id: authUser.userId,
      metadata: { errorCode: verdict.errorCode, requiredRole },
    });
    return errorResponse(verdict.errorCode, verdict.message, verdict.status);
  }

  return { userId: authUser.userId, email: authUser.email, role: verdict.role };
}
