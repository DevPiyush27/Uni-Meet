import { useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export default function LandingScreen() {
  const router = useRouter();
  const theme = useTheme();

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{
        padding: Spacing.three,
        gap: Spacing.four,
        flexGrow: 1,
        justifyContent: 'space-between',
      }}>
      <View style={{ gap: Spacing.three }}>
        <ThemedView
          type="backgroundElement"
          style={{
            padding: Spacing.four,
            borderRadius: Radius.lg,
            borderCurve: 'continuous',
            gap: Spacing.two,
            boxShadow: Shadows.card,
          }}>
          <ThemedText type="subtitle">Uni-Meet</ThemedText>
          <ThemedText type="default" themeColor="textSecondary">
            Verified 18+ college connections built for trust, campus privacy, and real intent.
          </ThemedText>
        </ThemedView>

        <View
          style={{
            padding: Spacing.three,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            backgroundColor: theme.backgroundElement,
            gap: Spacing.two,
          }}>
          <ThemedText type="smallBold">Before you begin</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            • Strictly 18+ college & university students only
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            • Verified via official campus email OTP + ephemeral live selfie check
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            • Selfie verification data is deleted immediately after decision
          </ThemedText>
        </View>
      </View>

      <Button
        title="Verify Your College Email"
        size="lg"
        onPress={() => router.push('/onboarding/email')}
      />
    </ScrollView>
  );
}
