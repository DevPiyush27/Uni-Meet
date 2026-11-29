import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { checkInteractionAllowed } from '../_shared/interaction-guard.ts';
import { buildHydratedProfileCard } from '../_shared/profile-card.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const ChatListSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('get_messages'),
    matchId: z.string().uuid(),
    limit: z.number().int().min(1).max(100).optional(),
    markRead: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('mark_read'),
    matchId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('inbox'),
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

    const rawBody = await req.json().catch(() => ({ action: 'inbox' }));
    const parsed = ChatListSchema.safeParse(rawBody ?? { action: 'inbox' });
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid chat query request.', 400);
    }

    if (parsed.data.action === 'inbox') {
      const [{ data: viewerAccount }, { data: matchRows }] = await Promise.all([
        admin.from('accounts').select('college_id').eq('id', authUser.userId).maybeSingle(),
        admin
          .from('matches')
          .select('id, user_low, user_high, origin, created_at')
          .eq('status', 'active')
          .or(`user_low.eq.${authUser.userId},user_high.eq.${authUser.userId}`)
          .order('created_at', { ascending: false }),
      ]);

      const viewerCollegeId = (viewerAccount?.college_id as string | undefined) ?? '';
      const threads = [];

      for (const m of matchRows ?? []) {
        const otherId =
          m.user_low === authUser.userId ? (m.user_high as string) : (m.user_low as string);
        const allowed = await checkInteractionAllowed(admin, authUser.userId, otherId);
        if (!allowed) continue;

        const [card, { data: latestMsgs }, { count: unreadCount }] = await Promise.all([
          buildHydratedProfileCard({
            admin,
            req,
            isLocalDev: cfg.isLocalDev,
            viewerCollegeId,
            targetUserId: otherId,
          }),
          admin
            .from('messages')
            .select('id, sender_id, body, created_at')
            .eq('match_id', m.id)
            .order('created_at', { ascending: false })
            .limit(1),
          admin
            .from('messages')
            .select('id', { count: 'exact', head: true })
            .eq('match_id', m.id)
            .eq('recipient_id', authUser.userId)
            .is('read_at', null),
        ]);

        if (!card) continue;
        const lastMsg = latestMsgs?.[0] ?? null;

        threads.push({
          matchId: m.id,
          origin: m.origin,
          createdAt: m.created_at,
          unreadCount: unreadCount ?? 0,
          lastMessage: lastMsg
            ? {
                id: lastMsg.id,
                senderId: lastMsg.sender_id,
                body: lastMsg.body,
                createdAt: lastMsg.created_at,
              }
            : null,
          profile: card,
        });
      }

      return jsonResponse({ ok: true, threads });
    }

    const matchId = parsed.data.matchId;
    const [{ data: viewerAccount }, { data: match }] = await Promise.all([
      admin.from('accounts').select('college_id').eq('id', authUser.userId).maybeSingle(),
      admin
        .from('matches')
        .select('id, user_low, user_high, origin, status, created_at')
        .eq('id', matchId)
        .maybeSingle(),
    ]);

    if (
      !match ||
      match.status !== 'active' ||
      (match.user_low !== authUser.userId && match.user_high !== authUser.userId)
    ) {
      return errorResponse('MATCH_UNAVAILABLE', 'Conversation is unavailable.', 404);
    }

    const partnerId =
      match.user_low === authUser.userId ? (match.user_high as string) : (match.user_low as string);

    const allowed = await checkInteractionAllowed(admin, authUser.userId, partnerId);
    if (!allowed) {
      return errorResponse('MATCH_UNAVAILABLE', 'Conversation is unavailable.', 404);
    }

    if (parsed.data.action === 'mark_read') {
      const nowIso = new Date().toISOString();
      await admin
        .from('messages')
        .update({ read_at: nowIso })
        .eq('match_id', matchId)
        .eq('recipient_id', authUser.userId)
        .is('read_at', null);

      return jsonResponse({ ok: true, matchId, readAt: nowIso });
    }

    const limit = parsed.data.limit ?? 50;
    const [{ data: messageRows }, partnerCard] = await Promise.all([
      admin
        .from('messages')
        .select('id, match_id, sender_id, recipient_id, body, read_at, created_at')
        .eq('match_id', matchId)
        .order('created_at', { ascending: false })
        .limit(limit),
      buildHydratedProfileCard({
        admin,
        req,
        isLocalDev: cfg.isLocalDev,
        viewerCollegeId: (viewerAccount?.college_id as string | undefined) ?? '',
        targetUserId: partnerId,
      }),
    ]);

    if (parsed.data.markRead !== false) {
      await admin
        .from('messages')
        .update({ read_at: new Date().toISOString() })
        .eq('match_id', matchId)
        .eq('recipient_id', authUser.userId)
        .is('read_at', null);
    }

    const messages = (messageRows ?? [])
      .slice()
      .reverse()
      .map((row) => ({
        id: row.id,
        matchId: row.match_id,
        senderId: row.sender_id,
        recipientId: row.recipient_id,
        body: row.body,
        readAt: row.read_at,
        createdAt: row.created_at,
      }));

    return jsonResponse({
      ok: true,
      match: {
        matchId: match.id,
        origin: match.origin,
        createdAt: match.created_at,
        partner: partnerCard,
      },
      messages,
    });
  } catch (err) {
    console.error('chat-list error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to load conversation.', 500);
  }
});
