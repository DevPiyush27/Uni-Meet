import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  TextInput,
  View,
} from 'react-native';

import { Button } from '@/components/button';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { createIdempotencyKey, unmatchUser } from '@/lib/discovery-api';
import { reportError } from '@/lib/monitoring';
import {
  type ChatMessage,
  fetchChatMessages,
  markChatRead,
  sendChatMessage,
} from '@/lib/phase4-api';
import type { ProfileViewData } from '@/lib/profile-api';
import { getSupabaseClient } from '@/lib/supabase';

function mergeUniqueMessages(existing: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const idx = existing.findIndex((m) => m.id === incoming.id);
  if (idx >= 0) {
    const next = existing.slice();
    next[idx] = incoming;
    return next;
  }
  return [...existing, incoming];
}

export default function MatchChatScreen() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ matchId?: string }>();
  const matchId = typeof params.matchId === 'string' ? params.matchId : '';

  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [partner, setPartner] = useState<ProfileViewData | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(Boolean(matchId));
  const [errorMessage, setErrorMessage] = useState<string | null>(
    matchId ? null : 'Invalid conversation link.'
  );
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [unmatching, setUnmatching] = useState(false);
  const [safetySheet, setSafetySheet] = useState<{
    isOpen: boolean;
    messageId?: string;
  }>({ isOpen: false });

  useEffect(() => {
    if (!matchId) {
      return;
    }

    let active = true;
    const supabase = getSupabaseClient();

    Promise.all([
      supabase ? supabase.auth.getSession() : Promise.resolve({ data: { session: null } }),
      fetchChatMessages(matchId, 80, true),
    ])
      .then(([sessionRes, convo]) => {
        if (!active) return;
        setCurrentUserId(sessionRes.data.session?.user?.id ?? '');
        setPartner(convo.match.partner);
        setMessages(convo.messages);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'chat/[matchId]', step: 'initial_load' });
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load conversation.');
        setLoading(false);
      });

    if (!supabase) {
      return () => {
        active = false;
      };
    }

    const channel = supabase
      .channel(`match-chat-${matchId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `match_id=eq.${matchId}`,
        },
        (payload) => {
          if (!active) return;
          const row = payload.new as {
            id?: string;
            match_id?: string;
            sender_id?: string;
            recipient_id?: string;
            body?: string;
            read_at?: string | null;
            created_at?: string;
          } | null;
          if (!row?.id || !row.body || !row.sender_id || !row.recipient_id) return;

          const mapped: ChatMessage = {
            id: row.id,
            matchId: row.match_id ?? matchId,
            senderId: row.sender_id,
            recipientId: row.recipient_id,
            body: row.body,
            readAt: row.read_at ?? null,
            createdAt: row.created_at ?? new Date().toISOString(),
          };

          setMessages((prev) => mergeUniqueMessages(prev, mapped));
          if (payload.eventType === 'INSERT') {
            void markChatRead(matchId).catch(() => undefined);
          }
        }
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [matchId]);

  async function handleSend() {
    const trimmed = draft.trim();
    if (!trimmed || !matchId || sending) return;

    setErrorMessage(null);
    setSending(true);
    try {
      const res = await sendChatMessage(matchId, trimmed, createIdempotencyKey(`msg-${matchId}`));
      setMessages((prev) => mergeUniqueMessages(prev, res.message));
      setDraft('');
    } catch (err) {
      void reportError(err, { screen: 'chat/[matchId]', step: 'send' });
      // Keep draft intact on failure so user can edit/retry cleanly
      setErrorMessage(err instanceof Error ? err.message : 'Unable to deliver message.');
    } finally {
      setSending(false);
    }
  }

  async function handleUnmatch() {
    if (!matchId || unmatching) return;
    setErrorMessage(null);
    setUnmatching(true);
    try {
      await unmatchUser(matchId);
      router.replace('/matches');
    } catch (err) {
      void reportError(err, { screen: 'chat/[matchId]', step: 'unmatch' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to unmatch.');
      setUnmatching(false);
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
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.background }}
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={90}>
      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderBottomWidth: 1,
          borderBottomColor: theme.separator,
          gap: Spacing.two,
        }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <ThemedText selectable type="subtitle">
              {partner?.displayName ?? 'Match Chat'}
            </ThemedText>
            {partner ? (
              <ThemedText selectable type="small" style={{ color: theme.accent }}>
                {partner.verifiedUniversity.name} · {partner.verifiedUniversity.proximityLabel}
              </ThemedText>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', gap: Spacing.one }}>
            {partner ? (
              <Button
                title="Report / Block"
                variant="secondary"
                size="sm"
                onPress={() => setSafetySheet({ isOpen: true })}
              />
            ) : null}
            <Button
              title="Unmatch"
              variant="ghost"
              size="sm"
              loading={unmatching}
              disabled={unmatching}
              onPress={() => void handleUnmatch()}
            />
          </View>
        </View>
      </View>

      {errorMessage ? (
        <View style={{ paddingHorizontal: Spacing.three, paddingTop: Spacing.two }}>
          <ThemedText selectable type="small" style={{ color: theme.danger }}>
            {errorMessage}
          </ThemedText>
        </View>
      ) : null}

      <FlatList
        data={messages}
        keyExtractor={(item) => item.id}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: Spacing.three, gap: Spacing.two, flexGrow: 1 }}
        ListEmptyComponent={
          <View
            style={{
              backgroundColor: theme.backgroundElement,
              padding: Spacing.four,
              borderRadius: Radius.lg,
              borderCurve: 'continuous',
              gap: Spacing.one,
              boxShadow: Shadows.card,
            }}>
            <ThemedText type="smallBold">Start the conversation</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {partner
                ? `You matched with ${partner.displayName}. External links, payment requests, and abusive text are blocked automatically.`
                : 'Send a respectful opener. Tap and hold any incoming message to report safety issues.'}
            </ThemedText>
          </View>
        }
        renderItem={({ item }) => {
          const isMine = currentUserId.length > 0 && item.senderId === currentUserId;
          return (
            <Pressable
              onLongPress={() => {
                if (!isMine && partner) {
                  setSafetySheet({ isOpen: true, messageId: item.id });
                }
              }}
              style={{
                alignSelf: isMine ? 'flex-end' : 'flex-start',
                maxWidth: '82%',
                backgroundColor: isMine ? theme.accent : theme.backgroundElement,
                paddingHorizontal: Spacing.three,
                paddingVertical: Spacing.two,
                borderRadius: Radius.lg,
                borderCurve: 'continuous',
                gap: 4,
              }}>
              <ThemedText
                selectable
                type="default"
                style={{ color: isMine ? theme.onAccent : theme.text }}>
                {item.body}
              </ThemedText>
              <ThemedText
                type="small"
                style={{
                  color: isMine ? theme.onAccent : theme.textSecondary,
                  opacity: 0.8,
                }}>
                {isMine ? (item.readAt ? 'Read' : 'Sent') : 'Tap & hold to report'}
              </ThemedText>
            </Pressable>
          );
        }}
      />

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: Spacing.two,
          padding: Spacing.three,
          borderTopWidth: 1,
          borderTopColor: theme.separator,
          backgroundColor: theme.backgroundElement,
        }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          maxLength={2000}
          multiline
          placeholder="Message your match (no links or UPI)..."
          placeholderTextColor={theme.textSecondary}
          style={{
            flex: 1,
            maxHeight: 110,
            backgroundColor: theme.background,
            color: theme.text,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: theme.separator,
            paddingHorizontal: Spacing.two,
            paddingVertical: Spacing.two,
          }}
        />
        <Button
          title="Send"
          size="sm"
          loading={sending}
          disabled={sending || draft.trim().length === 0 || !partner}
          onPress={() => void handleSend()}
        />
      </View>

      <ReportBlockSheet
        isOpen={safetySheet.isOpen}
        targetUserId={partner?.userId ?? null}
        targetDisplayName={partner?.displayName ?? 'Match'}
        contextType="chat"
        matchId={matchId}
        messageId={safetySheet.messageId}
        onClose={() => setSafetySheet({ isOpen: false })}
        onCompleted={({ blocked }) => {
          if (blocked) {
            router.replace('/matches');
          }
        }}
      />
    </KeyboardAvoidingView>
  );
}
