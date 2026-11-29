import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError } from '@/lib/monitoring';
import { createLivenessSession, evaluateLivenessSession } from '@/lib/onboarding-api';

export default function SelfieVerificationScreen() {
  const router = useRouter();
  const theme = useTheme();

  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleRunVerification = async (
    devHint?: 'pass' | 'borderline' | 'fail' | 'underage'
  ) => {
    setSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const session = await createLivenessSession();
      const result = await evaluateLivenessSession(session.sessionRef, devHint);

      if (result.verificationStatus === 'passed') {
        router.replace('/onboarding/verified');
        return;
      }

      if (result.verificationStatus === 'borderline_review') {
        setStatusMessage(
          'Your check requires a quick manual review (within 24 hours). No raw selfie image was saved.'
        );
        return;
      }

      if (result.verificationStatus === 'underage_suspected') {
        setErrorMessage(
          'Your account has been suspended pending age verification review. Uni-Meet is strictly 18+.'
        );
        return;
      }

      setErrorMessage('Liveness check did not pass. You can try again (max 3 attempts per 24h).');
    } catch (err) {
      void reportError(err, { screen: 'onboarding/selfie', step: 'liveness' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to run verification.');
    } finally {
      setSubmitting(false);
    }
  };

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
        }}>
        <ThemedText type="smallBold">Privacy-First Selfie Verification</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          • Confirms you are a real person and 18+
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          • Processed ephemerally — images are never saved on our servers or shown on your profile
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          • Limited to 3 attempts per 24 hours
        </ThemedText>
      </View>

      {statusMessage ? (
        <ThemedText selectable type="default" style={{ color: theme.warning }}>
          {statusMessage}
        </ThemedText>
      ) : null}

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      <Button
        title="Start Live Selfie Check"
        loading={submitting}
        onPress={() => void handleRunVerification('pass')}
      />
    </ScrollView>
  );
}
