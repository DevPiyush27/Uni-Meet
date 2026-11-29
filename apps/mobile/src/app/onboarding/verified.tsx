import { useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getSupabaseClient } from '@/lib/supabase';

export default function VerifiedScreen() {
  const router = useRouter();
  const theme = useTheme();

  const handleSignOut = async () => {
    const client = getSupabaseClient();
    if (client) {
      await client.auth.signOut();
    }
    router.replace('/');
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ padding: Spacing.three, gap: Spacing.four }}>
      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.four,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="subtitle" style={{ color: theme.success }}>
          You&apos;re verified
        </ThemedText>
        <ThemedText type="default" themeColor="textSecondary">
          Your college email, 18+ eligibility, DPDP consents, and live selfie check are complete.
          Profile builder (Phase 2) and Weekly Drop (Phase 3) unlock next.
        </ThemedText>
      </View>

      <Button title="Sign Out" variant="secondary" onPress={() => void handleSignOut()} />
    </ScrollView>
  );
}
