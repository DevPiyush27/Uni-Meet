import { Host, Picker } from '@expo/ui';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError } from '@/lib/monitoring';
import {
  type ActiveCollege,
  fetchActiveColleges,
  requestCollegeOtp,
  verifyCollegeOtp,
} from '@/lib/onboarding-api';

export default function CollegeEmailScreen() {
  const router = useRouter();
  const theme = useTheme();

  const [colleges, setColleges] = useState<ActiveCollege[]>([]);
  const [loadingColleges, setLoadingColleges] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedCollegeId, setSelectedCollegeId] = useState<string>('');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadColleges = useCallback(async () => {
    setLoadingColleges(true);
    setLoadError(null);
    try {
      const list = await fetchActiveColleges();
      setColleges(list);
      if (list[0]) {
        setSelectedCollegeId(list[0].id);
      }
    } catch (err) {
      void reportError(err, { screen: 'onboarding/email', step: 'fetch_colleges' });
      setLoadError(err instanceof Error ? err.message : 'Unable to load active campuses.');
    } finally {
      setLoadingColleges(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchActiveColleges()
      .then((list) => {
        if (!active) return;
        setColleges(list);
        if (list[0]) {
          setSelectedCollegeId(list[0].id);
        }
        setLoadingColleges(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'onboarding/email', step: 'fetch_colleges' });
        setLoadError(err instanceof Error ? err.message : 'Unable to load active campuses.');
        setLoadingColleges(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedCollege = colleges.find((c) => c.id === selectedCollegeId) ?? colleges[0];

  const handleRequestOtp = async () => {
    if (!selectedCollege) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await requestCollegeOtp(selectedCollege.id, email.trim());
      setOtpSent(true);
    } catch (err) {
      void reportError(err, { screen: 'onboarding/email', step: 'request_otp' });
      setErrorMessage(err instanceof Error ? err.message : 'Could not send verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!selectedCollege) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await verifyCollegeOtp(selectedCollege.id, email.trim(), otpCode.trim());
      router.push('/onboarding/dob');
    } catch (err) {
      void reportError(err, { screen: 'onboarding/email', step: 'verify_otp' });
      setErrorMessage(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingColleges) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.background,
          gap: Spacing.two,
        }}>
        <ActivityIndicator color={theme.accent} />
        <ThemedText type="small" themeColor="textSecondary">
          Loading active campuses...
        </ThemedText>
      </View>
    );
  }

  if (loadError) {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ padding: Spacing.three, gap: Spacing.three }}>
        <ThemedText selectable type="default" style={{ color: theme.danger }}>
          {loadError}
        </ThemedText>
        <Button title="Retry" onPress={() => void loadColleges()} />
      </ScrollView>
    );
  }

  if (colleges.length === 0) {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ padding: Spacing.three, gap: Spacing.three }}>
        <ThemedText type="default" themeColor="textSecondary">
          No campuses are open yet. Check back once your campus waitlist unlocks.
        </ThemedText>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ padding: Spacing.three, gap: Spacing.three }}>
      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold">Campus</ThemedText>
        <View
          style={{
            backgroundColor: theme.backgroundElement,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            paddingHorizontal: Spacing.two,
          }}>
          <Host matchContents>
            <Picker
              accessibilityLabel="Select your campus"
              selectedValue={selectedCollegeId}
              onValueChange={(value) => setSelectedCollegeId(String(value))}>
              {colleges.map((c) => (
                <Picker.Item key={c.id} label={`${c.display_name} (${c.city})`} value={c.id} />
              ))}
            </Picker>
          </Host>
        </View>
        {selectedCollege ? (
          <ThemedText type="small" themeColor="textSecondary">
            Allowed domains: {selectedCollege.allowed_email_domains.join(', ')}
          </ThemedText>
        ) : null}
      </View>

      <View style={{ gap: Spacing.two }}>
        <ThemedText type="smallBold">Official College Email</ThemedText>
        <TextInput
          accessibilityLabel="Official college email address"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          placeholder="you@college.edu.in"
          placeholderTextColor={theme.textSecondary}
          value={email}
          onChangeText={setEmail}
          editable={!otpSent && !submitting}
          style={{
            backgroundColor: theme.backgroundElement,
            color: theme.text,
            padding: Spacing.three,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            fontSize: 16,
          }}
        />
      </View>

      {otpSent ? (
        <View style={{ gap: Spacing.two }}>
          <ThemedText type="smallBold">6-Digit Code</ThemedText>
          <TextInput
            accessibilityLabel="6-digit email verification code"
            keyboardType="number-pad"
            maxLength={6}
            placeholder="123456"
            placeholderTextColor={theme.textSecondary}
            value={otpCode}
            onChangeText={setOtpCode}
            editable={!submitting}
            style={{
              backgroundColor: theme.backgroundElement,
              color: theme.text,
              padding: Spacing.three,
              borderRadius: Radius.md,
              borderCurve: 'continuous',
              fontSize: 18,
              letterSpacing: 4,
            }}
          />
          <ThemedText type="small" themeColor="textSecondary">
            Code expires in 10 minutes (max 5 attempts).
          </ThemedText>
        </View>
      ) : null}

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      {!otpSent ? (
        <Button
          title="Send 6-Digit Code"
          loading={submitting}
          disabled={!email.trim() || !selectedCollege}
          onPress={() => void handleRequestOtp()}
        />
      ) : (
        <View style={{ gap: Spacing.two }}>
          <Button
            title="Verify Code"
            loading={submitting}
            disabled={otpCode.trim().length !== 6}
            onPress={() => void handleVerifyOtp()}
          />
          <Button
            title="Use a different email"
            variant="ghost"
            disabled={submitting}
            onPress={() => {
              setOtpSent(false);
              setOtpCode('');
              setErrorMessage(null);
            }}
          />
        </View>
      )}
    </ScrollView>
  );
}
