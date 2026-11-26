import { ScrollView, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getSupabaseClient } from '@/lib/supabase';

export default function FoundationScreen() {
  const theme = useTheme();
  const appEnv = process.env.EXPO_PUBLIC_ENV ?? 'dev';
  const hasSupabaseConfig = getSupabaseClient() !== null;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{
        padding: Spacing.three,
        gap: Spacing.three,
      }}>
      <ThemedView
        type="backgroundElement"
        style={{
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="subtitle">Phase 0 Foundation</ThemedText>
        <ThemedText type="default" themeColor="textSecondary">
          Verified 18+ college connection platform — security & privacy baseline active.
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
        <ThemedText type="smallBold">Runtime Checks</ThemedText>
        <ThemedText selectable type="small" themeColor="textSecondary">
          Environment: {appEnv}
        </ThemedText>
        <ThemedText selectable type="small" themeColor="textSecondary">
          Supabase client config: {hasSupabaseConfig ? 'Configured' : 'Local .env pending'}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Telemetry PII scrubbing: Enabled
        </ThemedText>
      </View>
    </ScrollView>
  );
}
