import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  addSecretCrush,
  createIdempotencyKey,
  type CrushCandidate,
  fetchMyCrushes,
  type MyCrushItem,
  searchCrushCandidates,
  withdrawSecretCrush,
} from '@/lib/discovery-api';
import { reportError } from '@/lib/monitoring';

export default function SecretCrushesScreen() {
  const theme = useTheme();
  const [weekKey, setWeekKey] = useState('');
  const [weeklyUsed, setWeeklyUsed] = useState(0);
  const [weeklyLimit, setWeeklyLimit] = useState(3);
  const [crushes, setCrushes] = useState<MyCrushItem[]>([]);
  const [candidates, setCandidates] = useState<CrushCandidate[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    message: string;
    isMatch: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fetchMyCrushes(), searchCrushCandidates('')])
      .then(([mine, found]) => {
        if (!active) return;
        setWeekKey(mine.weekKey);
        setWeeklyUsed(mine.weeklyUsed);
        setWeeklyLimit(mine.weeklyLimit);
        setCrushes(mine.crushes);
        setCandidates(found);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'crushes/index', step: 'initial_load' });
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load Secret Crushes.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function refreshAll(searchText = query) {
    const [mine, found] = await Promise.all([
      fetchMyCrushes(),
      searchCrushCandidates(searchText),
    ]);
    setWeekKey(mine.weekKey);
    setWeeklyUsed(mine.weeklyUsed);
    setWeeklyLimit(mine.weeklyLimit);
    setCrushes(mine.crushes);
    setCandidates(found);
  }

  async function handleSearch() {
    setErrorMessage(null);
    setBusyKey('search');
    try {
      const found = await searchCrushCandidates(query);
      setCandidates(found);
    } catch (err) {
      void reportError(err, { screen: 'crushes/index', step: 'search' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to search candidates.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddCrush(candidate: CrushCandidate) {
    setErrorMessage(null);
    setStatusBanner(null);
    setBusyKey(`add-${candidate.userId}`);
    try {
      const res = await addSecretCrush(
        candidate.userId,
        createIdempotencyKey(`crush-${candidate.userId}`)
      );
      await refreshAll();
      if (res.isMatch) {
        setStatusBanner({
          message: `Mutual Secret Crush! You matched with ${candidate.displayName}.`,
          isMatch: true,
        });
      } else {
        setStatusBanner({
          message:
            "Secret Crush saved quietly. Non-mutual crushes are never revealed; we'll notify both of you only if they also pick you.",
          isMatch: false,
        });
      }
    } catch (err) {
      void reportError(err, { screen: 'crushes/index', step: 'add' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save Secret Crush.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleWithdraw(crush: MyCrushItem) {
    setErrorMessage(null);
    setStatusBanner(null);
    setBusyKey(`withdraw-${crush.recipientId}`);
    try {
      await withdrawSecretCrush(crush.recipientId);
      await refreshAll();
      setStatusBanner({
        message: `Removed ${crush.displayName} from active crushes. Note: weekly slots used this week still count toward your limit of ${weeklyLimit}.`,
        isMatch: false,
      });
    } catch (err) {
      void reportError(err, { screen: 'crushes/index', step: 'withdraw' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to withdraw Secret Crush.');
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

  const existingIds = new Set(crushes.map((c) => c.recipientId));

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
          gap: Spacing.one,
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="subtitle">Secret Crush</ThemedText>
        <ThemedText selectable type="smallBold" style={{ color: theme.accent }}>
          {weeklyUsed} / {weeklyLimit} used {weekKey ? `in ${weekKey}` : 'this week'}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Select verified students from any approved university. Non-mutual crushes stay completely
          private—even the recipient never sees a hint or count unless it&apos;s mutual.
        </ThemedText>
      </View>

      {statusBanner ? (
        <View
          style={{
            backgroundColor: theme.backgroundElement,
            borderRadius: Radius.lg,
            borderCurve: 'continuous',
            padding: Spacing.three,
            gap: Spacing.two,
            borderWidth: 1,
            borderColor: statusBanner.isMatch ? theme.success : theme.accent,
          }}>
          <ThemedText
            selectable
            type="smallBold"
            style={{ color: statusBanner.isMatch ? theme.success : theme.accent }}>
            {statusBanner.message}
          </ThemedText>
          {statusBanner.isMatch ? (
            <Button title="Open Matches" size="sm" onPress={() => router.push('/matches')} />
          ) : null}
        </View>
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
        }}>
        <ThemedText type="smallBold">Your Saved Crushes</ThemedText>
        {crushes.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            No active Secret Crushes saved yet.
          </ThemedText>
        ) : (
          crushes.map((crush) => (
            <View
              key={crush.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: Spacing.two,
                paddingTop: Spacing.two,
                borderTopWidth: 1,
                borderTopColor: theme.separator,
              }}>
              <View style={{ flex: 1, gap: 2 }}>
                <ThemedText selectable type="default">
                  {crush.displayName}
                </ThemedText>
                <ThemedText selectable type="small" themeColor="textSecondary">
                  {crush.universityName} · {crush.status === 'matched' ? 'Matched!' : 'Saved quietly'}
                </ThemedText>
              </View>
              {crush.status === 'matched' ? (
                <Button title="Matches" size="sm" onPress={() => router.push('/matches')} />
              ) : (
                <Button
                  title="Withdraw"
                  variant="ghost"
                  size="sm"
                  loading={busyKey === `withdraw-${crush.recipientId}`}
                  disabled={busyKey !== null}
                  onPress={() => void handleWithdraw(crush)}
                />
              )}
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
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="smallBold">Find Verified Students (All Universities)</ThemedText>
        <View style={{ flexDirection: 'row', gap: Spacing.two, alignItems: 'center' }}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Name or university..."
            placeholderTextColor={theme.textSecondary}
            style={{
              flex: 1,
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
            title="Search"
            variant="secondary"
            size="sm"
            loading={busyKey === 'search'}
            disabled={busyKey !== null}
            onPress={() => void handleSearch()}
          />
        </View>

        {candidates.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            No matching verified students found.
          </ThemedText>
        ) : (
          candidates.map((candidate) => {
            const alreadySaved = existingIds.has(candidate.userId);
            return (
              <View
                key={candidate.userId}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: Spacing.two,
                  paddingTop: Spacing.two,
                  borderTopWidth: 1,
                  borderTopColor: theme.separator,
                }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <ThemedText selectable type="default">
                    {candidate.displayName}, Class of {candidate.graduationYear}
                  </ThemedText>
                  <ThemedText selectable type="small" themeColor="textSecondary">
                    {candidate.universityName} · {candidate.city}
                  </ThemedText>
                </View>
                <Button
                  title={alreadySaved ? 'Saved' : 'Add Crush'}
                  variant={alreadySaved ? 'secondary' : 'primary'}
                  size="sm"
                  loading={busyKey === `add-${candidate.userId}`}
                  disabled={alreadySaved || busyKey !== null || weeklyUsed >= weeklyLimit}
                  onPress={() => void handleAddCrush(candidate)}
                />
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}
