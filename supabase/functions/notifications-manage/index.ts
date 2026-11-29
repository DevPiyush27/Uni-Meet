import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { checkInteractionAllowed } from '../_shared/interaction-guard.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const NotificationsManageSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({
    action: z.literal('update_preferences'),
    matchAlerts: z.boolean(),
    messageAlerts: z.boolean(),
    dropAlerts: z.boolean(),
    safetyAlerts: z.boolean(),
  }),
  z.object({
    action: z.literal('mark_read'),
    notificationId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('register_push_token'),
    deviceId: z.string().min(4).max(128),
    token: z.string().min(12).max(255),
    platform: z.enum(['ios', 'android', 'web']),
  }),
  z.object({
    action: z.literal('unregister_push_token'),
    deviceId: z.string().min(4).max(128),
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

    const rawBody = await req.json().catch(() => ({ action: 'list' }));
    const parsed = NotificationsManageSchema.safeParse(rawBody ?? { action: 'list' });
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid notification action payload.', 400);
    }

    if (parsed.data.action === 'update_preferences') {
      const nowIso = new Date().toISOString();
      await admin.from('notification_preferences').upsert(
        {
          user_id: authUser.userId,
          match_alerts: parsed.data.matchAlerts,
          message_alerts: parsed.data.messageAlerts,
          drop_alerts: parsed.data.dropAlerts,
          safety_alerts: parsed.data.safetyAlerts,
          updated_at: nowIso,
        },
        { onConflict: 'user_id' }
      );
      return jsonResponse({
        ok: true,
        preferences: {
          matchAlerts: parsed.data.matchAlerts,
          messageAlerts: parsed.data.messageAlerts,
          dropAlerts: parsed.data.dropAlerts,
          safetyAlerts: parsed.data.safetyAlerts,
        },
      });
    }

    if (parsed.data.action === 'mark_read') {
      const nowIso = new Date().toISOString();
      const query = admin
        .from('notifications')
        .update({ is_read: true, read_at: nowIso })
        .eq('user_id', authUser.userId)
        .eq('is_read', false);

      if (parsed.data.notificationId) {
        await query.eq('id', parsed.data.notificationId);
      } else {
        await query;
      }

      return jsonResponse({ ok: true, readAt: nowIso });
    }

    if (parsed.data.action === 'register_push_token') {
      const { token, deviceId, platform } = parsed.data;
      const validPushFormat =
        token.startsWith('ExponentPushToken[') ||
        token.startsWith('ExpoPushToken[') ||
        (cfg.isLocalDev && token.startsWith('local-test-push-'));
      if (!validPushFormat) {
        return errorResponse('INVALID_PUSH_TOKEN', 'Unrecognized push token format.', 400);
      }

      await admin.from('push_tokens').upsert(
        {
          user_id: authUser.userId,
          device_id: deviceId.trim(),
          token,
          platform,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,device_id' }
      );

      return jsonResponse({ ok: true, registered: true });
    }

    if (parsed.data.action === 'unregister_push_token') {
      await admin
        .from('push_tokens')
        .delete()
        .eq('user_id', authUser.userId)
        .eq('device_id', parsed.data.deviceId.trim());

      return jsonResponse({ ok: true, unregistered: true });
    }

    const [{ data: prefRow }, { data: notifRows }] = await Promise.all([
      admin
        .from('notification_preferences')
        .select('match_alerts, message_alerts, drop_alerts, safety_alerts')
        .eq('user_id', authUser.userId)
        .maybeSingle(),
      admin
        .from('notifications')
        .select('id, kind, actor_user_id, match_id, title, body, is_read, read_at, created_at')
        .eq('user_id', authUser.userId)
        .order('created_at', { ascending: false })
        .limit(40),
    ]);

    const visibleNotifications = [];
    const allowedActorCache = new Map<string, boolean>();
    for (const row of notifRows ?? []) {
      if (row.actor_user_id) {
        const actorId = row.actor_user_id as string;
        let allowed = allowedActorCache.get(actorId);
        if (allowed === undefined) {
          allowed = await checkInteractionAllowed(admin, authUser.userId, actorId);
          allowedActorCache.set(actorId, allowed);
        }
        if (!allowed) continue;
      }
      visibleNotifications.push({
        id: row.id,
        kind: row.kind,
        matchId: row.match_id,
        title: row.title,
        body: row.body,
        isRead: row.is_read,
        readAt: row.read_at,
        createdAt: row.created_at,
      });
    }

    const unreadCount = visibleNotifications.filter((n) => !n.isRead).length;

    return jsonResponse({
      ok: true,
      preferences: {
        matchAlerts: prefRow ? prefRow.match_alerts !== false : true,
        messageAlerts: prefRow ? prefRow.message_alerts !== false : true,
        dropAlerts: prefRow ? prefRow.drop_alerts !== false : true,
        safetyAlerts: prefRow ? prefRow.safety_alerts !== false : true,
      },
      notifications: visibleNotifications,
      unreadCount,
    });
  } catch (err) {
    console.error('notifications-manage error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to manage notifications.', 500);
  }
});
