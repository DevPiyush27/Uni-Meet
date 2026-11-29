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
          Your college email, 18+ eligibility, DPDP consents, profile, and live selfie check are
          complete. Weekly Drop, Secret Crush, and Matches are ready.
        </ThemedText>
      </View>

      <Button title="Open Weekly Drop" onPress={() => router.push('/drop')} />
      <Button
        title="Secret Crushes"
        variant="secondary"
        onPress={() => router.push('/crushes')}
      />
      <Button title="Matches & Chat" variant="secondary" onPress={() => router.push('/matches')} />
      <Button
        title="Notifications"
        variant="secondary"
        onPress={() => router.push('/notifications')}
      />
      <Button
        title="Safety Center"
        variant="secondary"
        onPress={() => router.push('/safety')}
      />
      <Button
        title="Privacy, Export & Delete Account"
        variant="secondary"
        onPress={() => router.push('/privacy')}
      />
      <Button
        title="Preview My Profile"
        variant="secondary"
        onPress={() => router.push('/onboarding/profile-preview')}
      />
      <Button
        title="Edit Profile"
        variant="secondary"
        onPress={() => router.push('/onboarding/profile')}
      />
      <Button title="Sign Out" variant="ghost" onPress={() => void handleSignOut()} />
    </ScrollView>
  );
}
