import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError } from '@/lib/monitoring';
import { fetchProfileView, type ProfileViewData } from '@/lib/profile-api';

export default function ProfilePreviewScreen() {
  const theme = useTheme();
  const [profile, setProfile] = useState<ProfileViewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchProfileView()
      .then((res) => {
        if (!active) return;
        setProfile(res.profile);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'onboarding/profile-preview', step: 'load' });
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load profile preview.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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

  if (errorMessage || !profile) {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ padding: Spacing.three }}>
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage ?? 'Profile not found.'}
        </ThemedText>
      </ScrollView>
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
          gap: Spacing.one,
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="subtitle">
          {profile.displayName}, Class of {profile.graduationYear}
        </ThemedText>
        <ThemedText type="smallBold" style={{ color: theme.accent }}>
          {profile.verifiedUniversity.isVerified ? 'Verified: ' : ''}
          {profile.verifiedUniversity.name} · {profile.city}
          {profile.cityArea ? ` (${profile.cityArea})` : ''}
        </ThemedText>
        {profile.branch ? (
          <ThemedText type="small" themeColor="textSecondary">
            {profile.branch}
          </ThemedText>
        ) : null}
        <ThemedText type="small" themeColor="textSecondary">
          Intents: {profile.intents.join(', ')}
        </ThemedText>
      </View>

      <View style={{ gap: Spacing.two }}>
        {profile.photos.map((photo) =>
          photo.signedUrl ? (
            <Image
              key={photo.id}
              source={{ uri: photo.signedUrl }}
              style={{
                width: '100%',
                aspectRatio: 0.85,
                borderRadius: Radius.lg,
              }}
              contentFit="cover"
            />
          ) : null
        )}
      </View>

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.md,
          borderCurve: 'continuous',
          gap: Spacing.two,
        }}>
        <ThemedText type="smallBold">Interests</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {profile.interests.map((i) => i.label).join(' · ')}
        </ThemedText>
      </View>

      {profile.prompts.map((prompt) => (
        <View
          key={prompt.promptId}
          style={{
            backgroundColor: theme.backgroundElement,
            padding: Spacing.three,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            gap: Spacing.one,
          }}>
          <ThemedText type="smallBold">{prompt.question}</ThemedText>
          <ThemedText type="default">{prompt.answer}</ThemedText>
        </View>
      ))}
    </ScrollView>
  );
}
