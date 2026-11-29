import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const LINK_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|in|org|net|io|me|ly|co)\b)/i;

const SafetyStatusSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('summary') }),
  z.object({
    action: z.literal('submit_appeal'),
    strikeId: z.string().uuid(),
    appealReason: z.string().min(10).max(500),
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

    const rawBody = await req.json().catch(() => ({ action: 'summary' }));
    const parsed = SafetyStatusSchema.safeParse(rawBody ?? { action: 'summary' });
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid safety status request.', 400);
    }

    if (parsed.data.action === 'submit_appeal') {
      const rate = await enforceRateLimitBucket(
        admin,
        `safety_appeal:user:${authUser.userId}`,
        5,
        86400,
        3600
      );
      if (!rate.allowed) {
        return errorResponse('RATE_LIMITED', 'Too many appeal attempts. Try again later.', 429, {
          retryAfterSeconds: rate.retryAfterSeconds,
        });
      }

      if (LINK_RE.test(parsed.data.appealReason)) {
        return errorResponse('LINKS_NOT_ALLOWED', 'Links are not permitted in appeals.', 400);
      }

      const { data: strike } = await admin
        .from('safety_strikes')
        .select('id, user_id, appeal_status')
        .eq('id', parsed.data.strikeId)
        .eq('user_id', authUser.userId)
        .maybeSingle();

      if (!strike) {
        return errorResponse('STRIKE_NOT_FOUND', 'Safety record not found.', 404);
      }
      if (strike.appeal_status !== 'none') {
        return errorResponse(
          'APPEAL_ALREADY_SUBMITTED',
          'Only one appeal is permitted per safety action.',
          400
        );
      }

      const nowIso = new Date().toISOString();
      await admin
        .from('safety_strikes')
        .update({
          appeal_status: 'submitted',
          appeal_reason: parsed.data.appealReason.trim(),
          appealed_at: nowIso,
        })
        .eq('id', strike.id);

      await admin.from('audit_logs').insert({
        actor_id: authUser.userId,
        actor_role: 'authenticated',
        action: 'safety_appeal_submitted',
        target_type: 'safety_strike',
        target_id: strike.id as string,
        metadata: {},
      });

      return jsonResponse({
        ok: true,
        strikeId: strike.id,
        appealStatus: 'submitted',
        appealedAt: nowIso,
      });
    }

    const [{ data: acc }, { data: strikes }, { data: reports }, { data: blocks }] =
      await Promise.all([
        admin.from('accounts').select('status, is_verified').eq('id', authUser.userId).maybeSingle(),
        admin
          .from('safety_strikes')
          .select('id, action, reason_code, expires_at, appeal_status, appealed_at, created_at')
          .eq('user_id', authUser.userId)
          .order('created_at', { ascending: false }),
        admin
          .from('reports')
          .select('id, category, context_type, status, priority, created_at')
          .eq('reporter_id', authUser.userId)
          .order('created_at', { ascending: false })
          .limit(25),
        admin
          .from('blocks')
          .select('blocked_id, created_at')
          .eq('blocker_id', authUser.userId)
          .order('created_at', { ascending: false }),
      ]);

    const blockedIds = (blocks ?? []).map((b) => b.blocked_id as string);
    const { data: blockedProfiles } = blockedIds.length
      ? await admin
          .from('profiles')
          .select('user_id, display_name, colleges(display_name)')
          .in('user_id', blockedIds)
      : { data: [] };

    const blockedProfMap = new Map(
      (blockedProfiles ?? []).map((p) => [p.user_id as string, p])
    );

    return jsonResponse({
      ok: true,
      accountStatus: acc?.status ?? 'onboarding',
      isVerified: Boolean(acc?.is_verified),
      strikes: (strikes ?? []).map((s) => ({
        id: s.id,
        action: s.action,
        reasonCode: s.reason_code,
        expiresAt: s.expires_at,
        appealStatus: s.appeal_status,
        appealedAt: s.appealed_at,
        createdAt: s.created_at,
      })),
      submittedReports: (reports ?? []).map((r) => ({
        id: r.id,
        category: r.category,
        contextType: r.context_type,
        status: r.status,
        priority: r.priority,
        createdAt: r.created_at,
      })),
      blockedUsers: (blocks ?? []).map((b) => {
        const p = blockedProfMap.get(b.blocked_id as string) as
          | { display_name?: string; colleges?: { display_name?: string } | null }
          | undefined;
        return {
          userId: b.blocked_id,
          displayName: p?.display_name ?? 'Blocked User',
          universityName: p?.colleges?.display_name ?? 'Verified University',
          blockedAt: b.created_at,
        };
      }),
    });
  } catch (err) {
    console.error('safety-status error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to load safety status.', 500);
  }
});
