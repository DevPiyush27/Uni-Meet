import type { SupabaseClient } from '@supabase/supabase-js';

export type NotificationKind = 'new_match' | 'new_message' | 'weekly_drop' | 'safety_update';

export interface NotificationDispatchParams {
  admin: SupabaseClient;
  userId: string;
  kind: NotificationKind;
  actorUserId: string | null;
  matchId?: string | null;
  title: string;
  body: string;
  routeUrl?: string;
}

const PREF_COLUMN_BY_KIND: Record<
  NotificationKind,
  'match_alerts' | 'message_alerts' | 'drop_alerts' | 'safety_alerts'
> = {
  new_match: 'match_alerts',
  new_message: 'message_alerts',
  weekly_drop: 'drop_alerts',
  safety_update: 'safety_alerts',
};

/**
 * Emits a privacy-safe notification (NEVER store or transmit raw chat text or emails).
 * Respects owner opt-out notification_preferences cleanly.
 */
export async function dispatchUserNotification(
  params: NotificationDispatchParams
): Promise<{ sentInApp: boolean; pushAttempted: number }> {
  const { admin, userId, kind, actorUserId, matchId = null, title, body, routeUrl } = params;

  const { data: prefs } = await admin
    .from('notification_preferences')
    .select('match_alerts, message_alerts, drop_alerts, safety_alerts')
    .eq('user_id', userId)
    .maybeSingle();

  const prefColumn = PREF_COLUMN_BY_KIND[kind];
  const isOptedIn = prefs ? prefs[prefColumn] !== false : true;
  if (!isOptedIn) {
    return { sentInApp: false, pushAttempted: 0 };
  }

  const { error: insertErr } = await admin.from('notifications').insert({
    user_id: userId,
    kind,
    actor_user_id: actorUserId,
    match_id: matchId,
    title: title.slice(0, 120),
    body: body.slice(0, 240),
  });

  if (insertErr) {
    return { sentInApp: false, pushAttempted: 0 };
  }

  const { data: tokens } = await admin
    .from('push_tokens')
    .select('token')
    .eq('user_id', userId)
    .eq('is_active', true);

  const validExpoTokens = (tokens ?? [])
    .map((t) => String(t.token ?? ''))
    .filter(
      (token) =>
        (token.startsWith('ExponentPushToken[') || token.startsWith('ExpoPushToken[')) &&
        !token.includes('local-')
    );

  const remotePushEnabled = Deno.env.get('ENABLE_REMOTE_PUSH') === 'true';
  if (!remotePushEnabled || validExpoTokens.length === 0) {
    return { sentInApp: true, pushAttempted: 0 };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const expoAccessToken = Deno.env.get('EXPO_PUSH_ACCESS_TOKEN');
  if (expoAccessToken) {
    headers.Authorization = `Bearer ${expoAccessToken}`;
  }

  const messages = validExpoTokens.map((to) => ({
    to,
    sound: 'default',
    title: title.slice(0, 120),
    body: body.slice(0, 240),
    data: routeUrl ? { url: routeUrl } : {},
  }));

  await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers,
    body: JSON.stringify(messages),
  }).catch(() => undefined);

  return { sentInApp: true, pushAttempted: validExpoTokens.length };
}
