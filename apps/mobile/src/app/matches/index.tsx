import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';

import { Button } from '@/components/button';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { fetchMatches, type MatchCard, unmatchUser } from '@/lib/discovery-api';
import { reportError } from '@/lib/monitoring';

export default function MatchesScreen() {
  const theme = useTheme();
  const [matches, setMatches] = useState<MatchCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [safetyTarget, setSafetyTarget] = useState<MatchCard | null>(null);

  useEffect(() => {
    let active = true;
    fetchMatches()
      .then((res) => {
        if (!active) return;
        setMatches(res.matches);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'matches/index', step: 'initial_load' });
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load matches.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleRefresh() {
    setErrorMessage(null);
    setBusyId('refresh');
    try {
      const res = await fetchMatches();
      setMatches(res.matches);
    } catch (err) {
      void reportError(err, { screen: 'matches/index', step: 'refresh' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to refresh matches.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnmatch(matchId: string) {
    setErrorMessage(null);
    setBusyId(matchId);
    try {
      await unmatchUser(matchId);
      setMatches((prev) => prev.filter((item) => item.matchId !== matchId));
    } catch (err) {
      void reportError(err, { screen: 'matches/index', step: 'unmatch' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to unmatch right now.');
    } finally {
      setBusyId(null);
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
          <View style={{ gap: 2 }}>
            <ThemedText type="subtitle">Your Matches</ThemedText>
            <ThemedText selectable type="small" themeColor="textSecondary">
              {matches.length} active {matches.length === 1 ? 'connection' : 'connections'}
            </ThemedText>
          </View>
          <Button
            title="Refresh"
            variant="ghost"
            size="sm"
            loading={busyId === 'refresh'}
            disabled={busyId !== null}
            onPress={() => void handleRefresh()}
          />
        </View>
        <View style={{ flexDirection: 'row', gap: Spacing.two }}>
          <Button
            title="Weekly Drop"
            variant="secondary"
            size="sm"
            style={{ flex: 1 }}
            onPress={() => router.push('/drop')}
          />
          <Button
            title="Secret Crushes"
            variant="secondary"
            size="sm"
            style={{ flex: 1 }}
            onPress={() => router.push('/crushes')}
          />
        </View>
      </View>

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      {matches.length === 0 ? (
        <View
          style={{
            backgroundColor: theme.backgroundElement,
            padding: Spacing.four,
            borderRadius: Radius.lg,
            borderCurve: 'continuous',
            gap: Spacing.two,
            boxShadow: Shadows.card,
          }}>
          <ThemedText type="subtitle">No matches yet</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Mutual Likes from Weekly Drop and mutual Secret Crushes appear here automatically.
          </ThemedText>
          <Button title="Explore Weekly Drop" onPress={() => router.push('/drop')} />
        </View>
      ) : (
        matches.map((match) => {
          const primaryPhoto = match.profile.photos[0]?.signedUrl ?? null;
          return (
            <View
              key={match.matchId}
              style={{
                backgroundColor: theme.backgroundElement,
                padding: Spacing.three,
                borderRadius: Radius.lg,
                borderCurve: 'continuous',
                gap: Spacing.two,
                boxShadow: Shadows.card,
              }}>
              <View style={{ flexDirection: 'row', gap: Spacing.three, alignItems: 'center' }}>
                {primaryPhoto ? (
                  <Image
                    source={{ uri: primaryPhoto }}
                    style={{
                      width: 72,
                      height: 88,
                      borderRadius: Radius.md,
                    }}
                    contentFit="cover"
                  />
                ) : null}
                <View style={{ flex: 1, gap: 2 }}>
                  <ThemedText selectable type="subtitle">
                    {match.profile.displayName}
                  </ThemedText>
                  <ThemedText selectable type="smallBold" style={{ color: theme.accent }}>
                    {match.profile.verifiedUniversity.name} ·{' '}
                    {match.profile.verifiedUniversity.proximityLabel}
                  </ThemedText>
                  <ThemedText selectable type="small" themeColor="textSecondary">
                    Class of {match.profile.graduationYear} · {match.profile.city}
                  </ThemedText>
                  <ThemedText selectable type="small" style={{ color: theme.success }}>
                    {match.origin === 'secret_crush'
                      ? 'Matched via Secret Crush'
                      : 'Matched via Weekly Drop'}
                  </ThemedText>
                </View>
              </View>

              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: Spacing.two,
                  paddingTop: Spacing.two,
                  borderTopWidth: 1,
                  borderTopColor: theme.separator,
                }}>
                <Button
                  title="Open Chat"
                  size="sm"
                  style={{ flex: 2 }}
                  onPress={() =>
                    router.push({
                      pathname: '/chat/[matchId]',
                      params: { matchId: match.matchId },
                    })
                  }
                />
                <Button
                  title="Report / Block"
                  variant="secondary"
                  size="sm"
                  style={{ flex: 2 }}
                  disabled={busyId !== null}
                  onPress={() => setSafetyTarget(match)}
                />
                <Button
                  title="Unmatch"
                  variant="ghost"
                  size="sm"
                  loading={busyId === match.matchId}
                  disabled={busyId !== null}
                  onPress={() => void handleUnmatch(match.matchId)}
                />
              </View>
            </View>
          );
        })
      )}

      <ReportBlockSheet
        isOpen={safetyTarget !== null}
        targetUserId={safetyTarget?.profile.userId ?? null}
        targetDisplayName={safetyTarget?.profile.displayName ?? 'Match'}
        contextType="match"
        matchId={safetyTarget?.matchId}
        onClose={() => setSafetyTarget(null)}
        onCompleted={({ blocked }) => {
          if (blocked && safetyTarget) {
            setMatches((prev) => prev.filter((item) => item.matchId !== safetyTarget.matchId));
          }
        }}
      />
    </ScrollView>
  );
}
