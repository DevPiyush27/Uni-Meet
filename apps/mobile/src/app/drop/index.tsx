import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  createIdempotencyKey,
  type DropItemCard,
  fetchWeeklyDrop,
  generateWeeklyDrop,
  passDropCandidate,
  sendLike,
} from '@/lib/discovery-api';
import { reportError } from '@/lib/monitoring';

interface TargetSelection {
  type: 'photo' | 'prompt';
  photoId?: string;
  promptId?: string;
  label: string;
}

function resolveTarget(item: DropItemCard, current: TargetSelection | null): TargetSelection | null {
  if (current?.type === 'photo' && current.photoId) {
    const stillExists = item.profile.photos.some((p) => p.id === current.photoId);
    if (stillExists) return current;
  }
  if (current?.type === 'prompt' && current.promptId) {
    const stillExists = item.profile.prompts.some((p) => p.promptId === current.promptId);
    if (stillExists) return current;
  }
  const firstPhoto = item.profile.photos[0];
  if (firstPhoto) {
    return {
      type: 'photo',
      photoId: firstPhoto.id,
      label: `Photo ${firstPhoto.position + 1}`,
    };
  }
  const firstPrompt = item.profile.prompts[0];
  if (firstPrompt) {
    return {
      type: 'prompt',
      promptId: firstPrompt.promptId,
      label: firstPrompt.question,
    };
  }
  return null;
}

export default function WeeklyDropScreen() {
  const theme = useTheme();
  const [weekKey, setWeekKey] = useState<string>('');
  const [items, setItems] = useState<DropItemCard[]>([]);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'refresh' | 'pass' | 'like' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    message: string;
    isMatch: boolean;
  } | null>(null);
  const [comment, setComment] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<TargetSelection | null>(null);
  const [safetySheetOpen, setSafetySheetOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetchWeeklyDrop()
      .then((res) => {
        if (!active) return;
        setWeekKey(res.weekKey);
        setItems(res.items);
        setEmptyMessage(res.emptyMessage);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'drop/index', step: 'initial_load' });
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load Weekly Drop.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function reloadDrop(withGenerate: boolean) {
    setErrorMessage(null);
    setBusyAction('refresh');
    try {
      if (withGenerate) {
        await generateWeeklyDrop();
      }
      const res = await fetchWeeklyDrop();
      setWeekKey(res.weekKey);
      setItems(res.items);
      setEmptyMessage(res.emptyMessage);
      setSelectedTarget(null);
      setComment('');
    } catch (err) {
      void reportError(err, { screen: 'drop/index', step: 'reload' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to refresh Weekly Drop.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePass(candidateId: string) {
    setErrorMessage(null);
    setStatusBanner(null);
    setBusyAction('pass');
    try {
      await passDropCandidate(candidateId);
      setItems((prev) => prev.filter((item) => item.profile.userId !== candidateId));
      setSelectedTarget(null);
      setComment('');
    } catch (err) {
      void reportError(err, { screen: 'drop/index', step: 'pass' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to pass right now.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendLike(item: DropItemCard) {
    const target = resolveTarget(item, selectedTarget);
    if (!target) {
      setErrorMessage('Select a photo or prompt to like.');
      return;
    }

    setErrorMessage(null);
    setStatusBanner(null);
    setBusyAction('like');
    try {
      const res = await sendLike({
        recipientId: item.profile.userId,
        targetType: target.type,
        targetPhotoId: target.photoId,
        targetPromptId: target.promptId,
        comment,
        idempotencyKey: createIdempotencyKey(`like-${item.dropItemId}`),
      });

      setItems((prev) => prev.filter((entry) => entry.profile.userId !== item.profile.userId));
      setSelectedTarget(null);
      setComment('');

      if (res.isMatch) {
        setStatusBanner({
          message: `It's a match with ${item.profile.displayName}!`,
          isMatch: true,
        });
      } else {
        setStatusBanner({
          message: `Like sent to ${item.profile.displayName}. If they like you back, you'll match.`,
          isMatch: false,
        });
      }
    } catch (err) {
      void reportError(err, { screen: 'drop/index', step: 'send_like' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to send like right now.');
    } finally {
      setBusyAction(null);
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

  const currentItem = items[0] ?? null;
  const activeTarget = currentItem ? resolveTarget(currentItem, selectedTarget) : null;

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
            <ThemedText type="subtitle">Weekly Drop</ThemedText>
            <ThemedText selectable type="small" themeColor="textSecondary">
              {weekKey ? `Cycle ${weekKey}` : 'Current cycle'} · {items.length} remaining
            </ThemedText>
          </View>
          <Button
            title="Refresh"
            variant="ghost"
            size="sm"
            loading={busyAction === 'refresh'}
            disabled={busyAction !== null}
            onPress={() => void reloadDrop(true)}
          />
        </View>
        <View style={{ flexDirection: 'row', gap: Spacing.two }}>
          <Button
            title="Secret Crushes"
            variant="secondary"
            size="sm"
            style={{ flex: 1 }}
            onPress={() => router.push('/crushes')}
          />
          <Button
            title="Matches"
            variant="secondary"
            size="sm"
            style={{ flex: 1 }}
            onPress={() => router.push('/matches')}
          />
        </View>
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
            <Button
              title="Open Matches"
              size="sm"
              onPress={() => router.push('/matches')}
            />
          ) : null}
        </View>
      ) : null}

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      {!currentItem ? (
        <View
          style={{
            backgroundColor: theme.backgroundElement,
            padding: Spacing.four,
            borderRadius: Radius.lg,
            borderCurve: 'continuous',
            gap: Spacing.two,
            boxShadow: Shadows.card,
          }}>
          <ThemedText type="subtitle">No Drop cards waiting</ThemedText>
          <ThemedText selectable type="small" themeColor="textSecondary">
            {emptyMessage ??
              'No new compatible profiles in your Weekly Drop right now. Check back on Sunday evening IST.'}
          </ThemedText>
          <Button
            title="Check for New Matches"
            variant="secondary"
            loading={busyAction === 'refresh'}
            disabled={busyAction !== null}
            onPress={() => void reloadDrop(true)}
          />
        </View>
      ) : (
        <View style={{ gap: Spacing.three }}>
          <View
            style={{
              backgroundColor: theme.backgroundElement,
              padding: Spacing.three,
              borderRadius: Radius.lg,
              borderCurve: 'continuous',
              gap: Spacing.one,
              boxShadow: Shadows.card,
            }}>
            <ThemedText selectable type="subtitle">
              {currentItem.profile.displayName}, Class of {currentItem.profile.graduationYear}
            </ThemedText>
            <ThemedText selectable type="smallBold" style={{ color: theme.accent }}>
              {currentItem.profile.verifiedUniversity.isVerified ? 'Verified: ' : ''}
              {currentItem.profile.verifiedUniversity.name} ·{' '}
              {currentItem.profile.verifiedUniversity.proximityLabel}
            </ThemedText>
            <ThemedText selectable type="small" themeColor="textSecondary">
              {currentItem.profile.city}
              {currentItem.profile.cityArea ? ` (${currentItem.profile.cityArea})` : ''}
              {currentItem.profile.branch ? ` · ${currentItem.profile.branch}` : ''}
            </ThemedText>
            {currentItem.profile.intents.length > 0 ? (
              <ThemedText selectable type="small" themeColor="textSecondary">
                Looking for: {currentItem.profile.intents.join(', ')}
              </ThemedText>
            ) : null}
            {currentItem.profile.languages.length > 0 ? (
              <ThemedText selectable type="small" themeColor="textSecondary">
                Languages: {currentItem.profile.languages.join(', ')}
              </ThemedText>
            ) : null}
            {(currentItem.matchReasons.sharedInterestCount ?? 0) > 0 ||
            (currentItem.matchReasons.sharedIntents?.length ?? 0) > 0 ? (
              <View
                style={{
                  marginTop: Spacing.one,
                  paddingTop: Spacing.two,
                  borderTopWidth: 1,
                  borderTopColor: theme.separator,
                }}>
                <ThemedText selectable type="smallBold" style={{ color: theme.success }}>
                  Why this Drop:{' '}
                  {[
                    currentItem.matchReasons.sharedInterestCount
                      ? `${currentItem.matchReasons.sharedInterestCount} shared interests`
                      : null,
                    currentItem.matchReasons.sharedIntents?.length
                      ? `shared intent (${currentItem.matchReasons.sharedIntents.join(', ')})`
                      : null,
                    currentItem.matchReasons.sharedLanguages?.length
                      ? `speaks ${currentItem.matchReasons.sharedLanguages.join(', ')}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </ThemedText>
              </View>
            ) : null}
          </View>

          {currentItem.profile.photos.map((photo) => {
            const isSelected = activeTarget?.type === 'photo' && activeTarget.photoId === photo.id;
            return (
              <Pressable
                key={photo.id}
                onPress={() =>
                  setSelectedTarget({
                    type: 'photo',
                    photoId: photo.id,
                    label: `Photo ${photo.position + 1}`,
                  })
                }
                style={{
                  backgroundColor: theme.backgroundElement,
                  borderRadius: Radius.lg,
                  borderCurve: 'continuous',
                  padding: Spacing.two,
                  gap: Spacing.one,
                  borderWidth: 2,
                  borderColor: isSelected ? theme.accent : 'transparent',
                  boxShadow: Shadows.card,
                }}>
                {photo.signedUrl ? (
                  <Image
                    source={{ uri: photo.signedUrl }}
                    style={{
                      width: '100%',
                      aspectRatio: 4 / 5,
                      borderRadius: Radius.md,
                    }}
                    contentFit="cover"
                  />
                ) : null}
                <ThemedText
                  type="smallBold"
                  style={{ color: isSelected ? theme.accent : theme.textSecondary }}>
                  {isSelected
                    ? `Selected to Like: Photo ${photo.position + 1}`
                    : `Tap to select Photo ${photo.position + 1}`}
                </ThemedText>
              </Pressable>
            );
          })}

          {currentItem.profile.interests.length > 0 ? (
            <View
              style={{
                backgroundColor: theme.backgroundElement,
                padding: Spacing.three,
                borderRadius: Radius.lg,
                borderCurve: 'continuous',
                gap: Spacing.two,
              }}>
              <ThemedText type="smallBold">Interests</ThemedText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one }}>
                {currentItem.profile.interests.map((interest) => (
                  <View
                    key={interest.id}
                    style={{
                      backgroundColor: theme.backgroundSelected,
                      paddingHorizontal: Spacing.two,
                      paddingVertical: Spacing.one,
                      borderRadius: Radius.full,
                    }}>
                    <ThemedText type="small">{interest.label}</ThemedText>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {currentItem.profile.prompts.map((prompt) => {
            const isSelected =
              activeTarget?.type === 'prompt' && activeTarget.promptId === prompt.promptId;
            return (
              <Pressable
                key={`${prompt.position}-${prompt.promptId}`}
                onPress={() =>
                  setSelectedTarget({
                    type: 'prompt',
                    promptId: prompt.promptId,
                    label: prompt.question,
                  })
                }
                style={{
                  backgroundColor: theme.backgroundElement,
                  padding: Spacing.three,
                  borderRadius: Radius.lg,
                  borderCurve: 'continuous',
                  gap: Spacing.one,
                  borderWidth: 2,
                  borderColor: isSelected ? theme.accent : 'transparent',
                }}>
                <ThemedText type="smallBold" style={{ color: theme.accent }}>
                  {prompt.question}
                </ThemedText>
                <ThemedText selectable type="default">
                  {prompt.answer}
                </ThemedText>
                <ThemedText
                  type="small"
                  style={{ color: isSelected ? theme.accent : theme.textSecondary }}>
                  {isSelected ? 'Selected to Like' : 'Tap to like this prompt'}
                </ThemedText>
              </Pressable>
            );
          })}

          <View
            style={{
              backgroundColor: theme.backgroundElement,
              padding: Spacing.three,
              borderRadius: Radius.lg,
              borderCurve: 'continuous',
              gap: Spacing.two,
              boxShadow: Shadows.card,
            }}>
            <ThemedText type="smallBold">
              Send a Like {activeTarget ? `on "${activeTarget.label}"` : ''}
            </ThemedText>
            <TextInput
              value={comment}
              onChangeText={setComment}
              maxLength={300}
              multiline
              placeholder="Add an optional respectful comment (max 300 chars)..."
              placeholderTextColor={theme.textSecondary}
              style={{
                minHeight: 80,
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
            <ThemedText type="small" themeColor="textSecondary">
              {comment.length} / 300 characters · No external links or contact handles
            </ThemedText>
            <View style={{ flexDirection: 'row', gap: Spacing.two }}>
              <Button
                title="Pass"
                variant="ghost"
                style={{ flex: 1 }}
                loading={busyAction === 'pass'}
                disabled={busyAction !== null}
                onPress={() => void handlePass(currentItem.profile.userId)}
              />
              <Button
                title="Send Like"
                variant="primary"
                style={{ flex: 2 }}
                loading={busyAction === 'like'}
                disabled={busyAction !== null}
                onPress={() => void handleSendLike(currentItem)}
              />
            </View>
            <Button
              title="Report or Block User"
              variant="secondary"
              size="sm"
              disabled={busyAction !== null}
              onPress={() => setSafetySheetOpen(true)}
            />
          </View>
        </View>
      )}

      <ReportBlockSheet
        isOpen={safetySheetOpen && currentItem !== null}
        targetUserId={currentItem?.profile.userId ?? null}
        targetDisplayName={currentItem?.profile.displayName ?? 'Profile'}
        contextType="drop"
        onClose={() => setSafetySheetOpen(false)}
        onCompleted={({ blocked, reported }) => {
          if ((blocked || reported) && currentItem) {
            setItems((prev) =>
              prev.filter((entry) => entry.profile.userId !== currentItem.profile.userId)
            );
            setSelectedTarget(null);
            setComment('');
            setStatusBanner({
              message: blocked
                ? 'User blocked and removed from your Weekly Drop.'
                : 'Report submitted confidentially to our safety team.',
              isMatch: false,
            });
          }
        }}
      />
    </ScrollView>
  );
}
