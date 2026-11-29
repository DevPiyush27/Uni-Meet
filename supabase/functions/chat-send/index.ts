import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { checkInteractionAllowed } from '../_shared/interaction-guard.ts';
import { dispatchUserNotification } from '../_shared/notifications.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';
import { moderateChatMessage } from '../_shared/text-moderation.ts';

const ChatSendSchema = z.object({
  matchId: z.string().uuid(),
  body: z.string().min(1).max(2000),
  idempotencyKey: z.string().min(8).max(128),
});

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);
    const authUser = await requireAuthenticatedUser(req, admin);
    if (authUser instanceof Response) return authUser;

    const rate = await enforceRateLimitBucket(
      admin,
      `chat_send:user:${authUser.userId}`,
      30,
      60,
      120
    );
    if (!rate.allowed) {
      return errorResponse('RATE_LIMITED', 'Sending messages too fast. Please pause briefly.', 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = ChatSendSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Valid matchId, body, and idempotencyKey are required.', 400);
    }

    const { data: match } = await admin
      .from('matches')
      .select('id, user_low, user_high, status')
      .eq('id', parsed.data.matchId)
      .maybeSingle();

    if (
      !match ||
      match.status !== 'active' ||
      (match.user_low !== authUser.userId && match.user_high !== authUser.userId)
    ) {
      return errorResponse('MATCH_UNAVAILABLE', 'Conversation is unavailable.', 404);
    }

    const recipientId =
      match.user_low === authUser.userId ? (match.user_high as string) : (match.user_low as string);

    const allowed = await checkInteractionAllowed(admin, authUser.userId, recipientId);
    if (!allowed) {
      return errorResponse('MATCH_UNAVAILABLE', 'Conversation is unavailable.', 404);
    }

    // Idempotent replay check scoped strictly to sender + idempotencyKey + matchId
    const { data: existing } = await admin
      .from('messages')
      .select('id, match_id, sender_id, recipient_id, body, read_at, created_at')
      .eq('sender_id', authUser.userId)
      .eq('idempotency_key', parsed.data.idempotencyKey)
      .maybeSingle();

    if (existing) {
      if (existing.match_id !== parsed.data.matchId) {
        return errorResponse('IDEMPOTENCY_CONFLICT', 'Idempotency key belongs to a different match.', 409);
      }
      return jsonResponse({
        ok: true,
        deduplicated: true,
        message: {
          id: existing.id,
          matchId: existing.match_id,
          senderId: existing.sender_id,
          recipientId: existing.recipient_id,
          body: existing.body,
          readAt: existing.read_at,
          createdAt: existing.created_at,
        },
      });
    }

    const mod = moderateChatMessage(parsed.data.body);
    if (!mod.ok) {
      if (mod.severeSafetyFlag) {
        // Log reason code only — NEVER store or log message content in audit metadata
        await admin.from('audit_logs').insert({
          actor_id: authUser.userId,
          actor_role: 'authenticated',
          action: 'chat_message_flagged',
          target_type: 'match',
          target_id: parsed.data.matchId,
          metadata: { reasonCode: mod.reasonCode },
        });
      }
      return errorResponse(mod.reasonCode, mod.message, 400);
    }

    const cleanBody = parsed.data.body.trim();
    const { data: inserted, error: insertErr } = await admin
      .from('messages')
      .insert({
        match_id: parsed.data.matchId,
        sender_id: authUser.userId,
        recipient_id: recipientId,
        body: cleanBody,
        idempotency_key: parsed.data.idempotencyKey,
      })
      .select('id, match_id, sender_id, recipient_id, body, read_at, created_at')
      .single();

    if (insertErr || !inserted) {
      return errorResponse('SEND_FAILED', 'Unable to deliver message.', 500);
    }

    // Emit privacy-safe notification (NEVER exposes raw message body)
    await dispatchUserNotification({
      admin,
      userId: recipientId,
      kind: 'new_message',
      actorUserId: authUser.userId,
      matchId: parsed.data.matchId,
      title: 'New message on Uni-Meet',
      body: 'You received a new message from a match. Open chat to read.',
      routeUrl: `/chat/${parsed.data.matchId}`,
    });

    return jsonResponse({
      ok: true,
      deduplicated: false,
      message: {
        id: inserted.id,
        matchId: inserted.match_id,
        senderId: inserted.sender_id,
        recipientId: inserted.recipient_id,
        body: inserted.body,
        readAt: inserted.read_at,
        createdAt: inserted.created_at,
      },
    });
  } catch (err) {
    console.error('chat-send error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to process chat message.', 500);
  }
});
