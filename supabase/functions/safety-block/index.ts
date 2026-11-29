import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const BlockActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('block'),
    targetUserId: z.string().uuid(),
    reason: z.string().max(240).optional(),
  }),
  z.object({
    action: z.literal('unblock'),
    targetUserId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('list_blocked'),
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
    const parsed = BlockActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid block request.', 400);
    }

    if (parsed.data.action === 'list_blocked') {
      const { data: blocks } = await admin
        .from('blocks')
        .select('blocked_id, created_at')
        .eq('blocker_id', authUser.userId)
        .order('created_at', { ascending: false });

      const blockedIds = (blocks ?? []).map((b) => b.blocked_id as string);
      const { data: profiles } = blockedIds.length
        ? await admin
            .from('profiles')
            .select('user_id, display_name, colleges(display_name)')
            .in('user_id', blockedIds)
        : { data: [] };

      const profMap = new Map((profiles ?? []).map((p) => [p.user_id as string, p]));

      return jsonResponse({
        ok: true,
        blockedUsers: (blocks ?? []).map((b) => {
          const p = profMap.get(b.blocked_id as string) as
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
    }

    if (parsed.data.targetUserId === authUser.userId) {
      return errorResponse('INVALID_TARGET', 'Cannot block yourself.', 400);
    }

    const rate = await enforceRateLimitBucket(
      admin,
      `safety_block:user:${authUser.userId}`,
      30,
      3600,
      900
    );
    if (!rate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many block actions. Please wait.', 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    if (parsed.data.action === 'unblock') {
      await admin
        .from('blocks')
        .delete()
        .eq('blocker_id', authUser.userId)
        .eq('blocked_id', parsed.data.targetUserId);

      await admin.from('audit_logs').insert({
        actor_id: authUser.userId,
        actor_role: 'authenticated',
        action: 'user_unblocked',
        target_type: 'user',
        target_id: parsed.data.targetUserId,
        metadata: {},
      });

      return jsonResponse({ ok: true, status: 'unblocked' });
    }

    // Check target existence silently so non-existent UUID returns identical { ok: true, status: 'blocked' }
    const { data: targetAccount } = await admin
      .from('accounts')
      .select('id')
      .eq('id', parsed.data.targetUserId)
      .maybeSingle();

    if (targetAccount?.id) {
      await admin.from('blocks').upsert(
        {
          blocker_id: authUser.userId,
          blocked_id: parsed.data.targetUserId,
          reason: parsed.data.reason?.trim() || null,
        },
        { onConflict: 'blocker_id,blocked_id' }
      );

      const low = authUser.userId < parsed.data.targetUserId ? authUser.userId : parsed.data.targetUserId;
      const high = authUser.userId < parsed.data.targetUserId ? parsed.data.targetUserId : authUser.userId;

      await Promise.all([
        admin
          .from('matches')
          .update({
            status: 'unmatched',
            unmatched_by: authUser.userId,
            unmatched_at: new Date().toISOString(),
          })
          .eq('user_low', low)
          .eq('user_high', high)
          .eq('status', 'active'),
        admin.from('audit_logs').insert({
          actor_id: authUser.userId,
          actor_role: 'authenticated',
          action: 'user_blocked',
          target_type: 'user',
          target_id: parsed.data.targetUserId,
          metadata: {},
        }),
      ]);
    }

    return jsonResponse({ ok: true, status: 'blocked' });
  } catch (err) {
    console.error('safety-block error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to update block state.', 500);
  }
});
