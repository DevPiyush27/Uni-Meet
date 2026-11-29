import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError } from '@/lib/monitoring';
import {
  fetchSafetySummary,
  type SafetySummaryResponse,
  submitStrikeAppeal,
  unblockUser,
} from '@/lib/phase4-api';

export default function SafetyCenterScreen() {
  const theme = useTheme();
  const [summary, setSummary] = useState<SafetySummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [appealDrafts, setAppealDrafts] = useState<Record<string, string>>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchSafetySummary()
      .then((res) => {
        if (!active) return;
        setSummary(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'safety/index', step: 'initial_load' });
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load Safety Center.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function refreshSummary() {
    const res = await fetchSafetySummary();
    setSummary(res);
  }

  async function handleUnblock(userId: string, displayName: string) {
    setErrorMessage(null);
    setNoticeMessage(null);
    setBusyKey(`unblock-${userId}`);
    try {
      await unblockUser(userId);
      await refreshSummary();
      setNoticeMessage(`Unblocked ${displayName}. Previously unmatched conversations stay closed.`);
    } catch (err) {
      void reportError(err, { screen: 'safety/index', step: 'unblock' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to unblock user.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSubmitAppeal(strikeId: string) {
    const reason = (appealDrafts[strikeId] ?? '').trim();
    if (reason.length < 10) {
      setErrorMessage('Please explain your appeal in at least 10 characters.');
      return;
    }

    setErrorMessage(null);
    setNoticeMessage(null);
    setBusyKey(`appeal-${strikeId}`);
    try {
      await submitStrikeAppeal(strikeId, reason);
      await refreshSummary();
      setNoticeMessage('Appeal submitted to the Trust & Safety team.');
    } catch (err) {
      void reportError(err, { screen: 'safety/index', step: 'appeal' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to submit appeal.');
    } finally {
      setBusyKey(null);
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
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ padding: Spacing.three, gap: Spacing.three }}>
      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.one,
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="subtitle">Safety Center</ThemedText>
        <ThemedText
          selectable
          type="smallBold"
          style={{
            color:
              summary?.accountStatus === 'verified' ? theme.success : theme.danger,
          }}>
          Account status: {summary?.accountStatus ?? 'unknown'}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Uni-Meet enforces 18+ verification, encrypted private media, zero reporter disclosure,
          and automated strike escalation with one appeal per action.
        </ThemedText>
      </View>

      {noticeMessage ? (
        <ThemedText selectable type="smallBold" style={{ color: theme.success }}>
          {noticeMessage}
        </ThemedText>
      ) : null}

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
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="smallBold">Account Notices & Appeals</ThemedText>
        {!summary || summary.strikes.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            No warnings, suspensions, or safety strikes on your account.
          </ThemedText>
        ) : (
          summary.strikes.map((strike) => (
            <View
              key={strike.id}
              style={{
                paddingTop: Spacing.two,
                borderTopWidth: 1,
                borderTopColor: theme.separator,
                gap: Spacing.two,
              }}>
              <ThemedText selectable type="smallBold" style={{ color: theme.danger }}>
                {strike.action.replace('_', ' ').toUpperCase()} · {strike.reasonCode}
              </ThemedText>
              <ThemedText selectable type="small" themeColor="textSecondary">
                Appeal status: {strike.appealStatus}
              </ThemedText>
              {strike.appealStatus === 'none' ? (
                <View style={{ gap: Spacing.two }}>
                  <TextInput
                    value={appealDrafts[strike.id] ?? ''}
                    onChangeText={(text) =>
                      setAppealDrafts((prev) => ({ ...prev, [strike.id]: text }))
                    }
                    maxLength={500}
                    multiline
                    placeholder="Provide clear context for your 1-time appeal (no external links)..."
                    placeholderTextColor={theme.textSecondary}
                    style={{
                      minHeight: 72,
                      backgroundColor: theme.background,
                      color: theme.text,
                      borderRadius: Radius.md,
                      borderCurve: 'continuous',
                      borderWidth: 1,
                      borderColor: theme.separator,
                      padding: Spacing.two,
                      textAlignVertical: 'top',
                    }}
                  />
                  <Button
                    title="Submit One-Time Appeal"
                    size="sm"
                    loading={busyKey === `appeal-${strike.id}`}
                    disabled={busyKey !== null}
                    onPress={() => void handleSubmitAppeal(strike.id)}
                  />
                </View>
              ) : null}
            </View>
          ))
        )}
      </View>

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
        }}>
        <ThemedText type="smallBold">Blocked Users</ThemedText>
        {!summary || summary.blockedUsers.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            You haven&apos;t blocked anyone.
          </ThemedText>
        ) : (
          summary.blockedUsers.map((blocked) => (
            <View
              key={blocked.userId}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: Spacing.two,
                paddingTop: Spacing.two,
                borderTopWidth: 1,
                borderTopColor: theme.separator,
              }}>
              <View style={{ flex: 1 }}>
                <ThemedText selectable type="default">
                  {blocked.displayName}
                </ThemedText>
                <ThemedText selectable type="small" themeColor="textSecondary">
                  {blocked.universityName}
                </ThemedText>
              </View>
              <Button
                title="Unblock"
                variant="secondary"
                size="sm"
                loading={busyKey === `unblock-${blocked.userId}`}
                disabled={busyKey !== null}
                onPress={() => void handleUnblock(blocked.userId, blocked.displayName)}
              />
            </View>
          ))
        )}
      </View>

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
        }}>
        <ThemedText type="smallBold">Your Submitted Reports</ThemedText>
        {!summary || summary.submittedReports.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            No submitted reports.
          </ThemedText>
        ) : (
          summary.submittedReports.map((rep) => (
            <View
              key={rep.id}
              style={{
                paddingTop: Spacing.two,
                borderTopWidth: 1,
                borderTopColor: theme.separator,
                gap: 2,
              }}>
              <ThemedText selectable type="default">
                {rep.category.replace('_', ' ')} ({rep.contextType})
              </ThemedText>
              <ThemedText selectable type="small" themeColor="textSecondary">
                Status: {rep.status} · Priority P{rep.priority}
              </ThemedText>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}
