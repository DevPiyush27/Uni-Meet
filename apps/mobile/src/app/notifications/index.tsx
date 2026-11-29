import { Host, Switch } from '@expo/ui';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError } from '@/lib/monitoring';
import {
  fetchNotifications,
  markNotificationRead,
  type NotificationItem,
  type NotificationPreferences,
  syncDevicePushRegistration,
  updateNotificationPreferences,
} from '@/lib/phase4-api';
import { getSupabaseClient } from '@/lib/supabase';

export default function NotificationsScreen() {
  const theme = useTheme();
  const [preferences, setPreferences] = useState<NotificationPreferences>({
    matchAlerts: true,
    messageAlerts: true,
    dropAlerts: true,
    safetyAlerts: true,
  });
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const supabase = getSupabaseClient();
    let activeChannel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;

    Promise.all([
      supabase ? supabase.auth.getSession() : Promise.resolve({ data: { session: null } }),
      fetchNotifications(),
    ])
      .then(([sessionRes, data]) => {
        if (!active) return;
        setPreferences(data.preferences);
        setNotifications(data.notifications);
        setUnreadCount(data.unreadCount);
        setLoading(false);

        const uid = sessionRes.data.session?.user?.id;
        if (!supabase || !uid) return;

        activeChannel = supabase
          .channel(`user-notifs-${uid}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'notifications',
              filter: `user_id=eq.${uid}`,
            },
            () => {
              if (!active) return;
              void fetchNotifications()
                .then((latest) => {
                  if (!active) return;
                  setNotifications(latest.notifications);
                  setUnreadCount(latest.unreadCount);
                })
                .catch(() => undefined);
            }
          )
          .subscribe();
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'notifications/index', step: 'initial_load' });
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load notifications.');
        setLoading(false);
      });

    return () => {
      active = false;
      if (supabase && activeChannel) {
        void supabase.removeChannel(activeChannel);
      }
    };
  }, []);

  async function handleTogglePreference(key: keyof NotificationPreferences, nextValue: boolean) {
    const previous = preferences;
    const updated = { ...preferences, [key]: nextValue };
    setPreferences(updated);
    setErrorMessage(null);
    try {
      await updateNotificationPreferences(updated);
    } catch (err) {
      setPreferences(previous);
      void reportError(err, { screen: 'notifications/index', step: 'update_preferences' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update preferences.');
    }
  }

  async function handleEnablePush() {
    setErrorMessage(null);
    setBusyAction('push');
    try {
      const res = await syncDevicePushRegistration();
      setPushStatusMsg(res.message);
    } catch (err) {
      void reportError(err, { screen: 'notifications/index', step: 'register_push' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to register device push.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleMarkAllRead() {
    setErrorMessage(null);
    setBusyAction('mark_all');
    try {
      await markNotificationRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      void reportError(err, { screen: 'notifications/index', step: 'mark_all' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to mark notifications read.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleOpenNotification(item: NotificationItem) {
    if (!item.isRead) {
      setNotifications((prev) =>
        prev.map((entry) => (entry.id === item.id ? { ...entry, isRead: true } : entry))
      );
      setUnreadCount((count) => Math.max(0, count - 1));
      void markNotificationRead(item.id).catch(() => undefined);
    }

    if ((item.kind === 'new_message' || item.kind === 'new_match') && item.matchId) {
      router.push({ pathname: '/chat/[matchId]', params: { matchId: item.matchId } });
      return;
    }
    if (item.kind === 'weekly_drop') {
      router.push('/drop');
      return;
    }
    if (item.kind === 'safety_update') {
      router.push('/safety');
    }
  }

  if (loading) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.background,
        }}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ padding: Spacing.three, gap: Spacing.three }}>
      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
          boxShadow: Shadows.card,
        }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View>
            <ThemedText type="subtitle">Notifications</ThemedText>
            <ThemedText selectable type="small" themeColor="textSecondary">
              {unreadCount} unread · Lock-screen safe (no raw chat text in push alerts)
            </ThemedText>
          </View>
          <Button
            title="Mark Read"
            variant="ghost"
            size="sm"
            loading={busyAction === 'mark_all'}
            disabled={unreadCount === 0 || busyAction !== null}
            onPress={() => void handleMarkAllRead()}
          />
        </View>
        <Button
          title="Sync Device Push Alerts"
          variant="secondary"
          size="sm"
          loading={busyAction === 'push'}
          disabled={busyAction !== null}
          onPress={() => void handleEnablePush()}
        />
        {pushStatusMsg ? (
          <ThemedText selectable type="small" themeColor="textSecondary">
            {pushStatusMsg}
          </ThemedText>
        ) : null}
      </View>

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
        }}>
        <ThemedText type="smallBold">Alert Preferences</ThemedText>
        <Host matchContents>
          <Switch
            value={preferences.matchAlerts}
            onValueChange={(v) => void handleTogglePreference('matchAlerts', v)}
            label="Mutual match alerts"
          />
        </Host>
        <Host matchContents>
          <Switch
            value={preferences.messageAlerts}
            onValueChange={(v) => void handleTogglePreference('messageAlerts', v)}
            label="New chat message alerts"
          />
        </Host>
        <Host matchContents>
          <Switch
            value={preferences.dropAlerts}
            onValueChange={(v) => void handleTogglePreference('dropAlerts', v)}
            label="Weekly Drop cycle ready alerts"
          />
        </Host>
        <Host matchContents>
          <Switch
            value={preferences.safetyAlerts}
            onValueChange={(v) => void handleTogglePreference('safetyAlerts', v)}
            label="Safety and appeal notices"
          />
        </Host>
      </View>

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="smallBold">Recent Activity</ThemedText>
        {notifications.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            No notifications yet. Matches, new messages, and Weekly Drops appear here.
          </ThemedText>
        ) : (
          notifications.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => void handleOpenNotification(item)}
              style={{
                paddingTop: Spacing.two,
                borderTopWidth: 1,
                borderTopColor: theme.separator,
                gap: 2,
              }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <ThemedText
                  type="smallBold"
                  style={{ color: item.isRead ? theme.text : theme.accent }}>
                  {item.isRead ? item.title : `● ${item.title}`}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Open
                </ThemedText>
              </View>
              <ThemedText selectable type="small" themeColor="textSecondary">
                {item.body}
              </ThemedText>
            </Pressable>
          ))
        )}
      </View>
    </ScrollView>
  );
}
