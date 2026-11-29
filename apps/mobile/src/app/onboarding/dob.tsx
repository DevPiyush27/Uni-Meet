import { DateTimePicker, type DateTimePickerChangeEvent } from '@expo/ui/community/datetime-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError } from '@/lib/monitoring';
import { checkMinimumAge } from '@/lib/onboarding-api';
import { setTransientDob } from '@/lib/onboarding-store';
import { getSupabaseClient } from '@/lib/supabase';

function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function DobGateScreen() {
  const router = useRouter();
  const theme = useTheme();
  const isWeb = process.env.EXPO_OS === 'web';

  const defaultAdultDate = new Date(2004, 0, 15);
  const [selectedDate, setSelectedDate] = useState<Date>(defaultAdultDate);
  const [dobInput, setDobInput] = useState<string>(formatIsoDate(defaultAdultDate));
  const [showAndroidPicker, setShowAndroidPicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [blockedUnder18, setBlockedUnder18] = useState(false);

  const handleDateChange = (_event: DateTimePickerChangeEvent, nextDate: Date) => {
    if (process.env.EXPO_OS === 'android') {
      setShowAndroidPicker(false);
    }
    setSelectedDate(nextDate);
    setDobInput(formatIsoDate(nextDate));
  };

  const handleContinue = async () => {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await checkMinimumAge(dobInput.trim());
      setTransientDob(dobInput.trim());
      router.push('/onboarding/consent');
    } catch (err) {
      const code = (err as Error & { code?: string }).code;
      if (code === 'UNDERAGE_BLOCKED') {
        setBlockedUnder18(true);
        const client = getSupabaseClient();
        if (client) {
          await client.auth.signOut();
        }
      }
      void reportError(err, { screen: 'onboarding/dob', step: 'age_gate' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to verify age.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ padding: Spacing.three, gap: Spacing.three }}>
      <ThemedText type="default" themeColor="textSecondary">
        Uni-Meet is strictly for college and university students aged 18 and older. No under-18
        accounts are permitted.
      </ThemedText>

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.md,
          borderCurve: 'continuous',
          gap: Spacing.two,
        }}>
        <ThemedText type="smallBold">Date of Birth</ThemedText>
        <ThemedText selectable type="subtitle">
          {dobInput}
        </ThemedText>

        {isWeb ? (
          <TextInput
            accessibilityLabel="Date of birth YYYY-MM-DD"
            placeholder="YYYY-MM-DD"
            placeholderTextColor={theme.textSecondary}
            value={dobInput}
            onChangeText={setDobInput}
            editable={!submitting && !blockedUnder18}
            style={{
              backgroundColor: theme.background,
              color: theme.text,
              padding: Spacing.two,
              borderRadius: Radius.sm,
              borderCurve: 'continuous',
              fontSize: 16,
            }}
          />
        ) : process.env.EXPO_OS === 'android' ? (
          <>
            <Button
              title="Choose Date of Birth"
              variant="secondary"
              disabled={submitting || blockedUnder18}
              onPress={() => setShowAndroidPicker(true)}
            />
            {showAndroidPicker ? (
              <DateTimePicker
                mode="date"
                value={selectedDate}
                minimumDate={new Date(1950, 0, 1)}
                maximumDate={new Date()}
                onValueChange={handleDateChange}
                onDismiss={() => setShowAndroidPicker(false)}
              />
            ) : null}
          </>
        ) : (
          <DateTimePicker
            mode="date"
            display="spinner"
            value={selectedDate}
            minimumDate={new Date(1950, 0, 1)}
            maximumDate={new Date()}
            onValueChange={handleDateChange}
          />
        )}
      </View>

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      {blockedUnder18 ? (
        <Button title="Return Home" variant="secondary" onPress={() => router.replace('/')} />
      ) : (
        <Button
          title="Confirm 18+ Age"
          loading={submitting}
          disabled={!/^\d{4}-\d{2}-\d{2}$/.test(dobInput.trim())}
          onPress={() => void handleContinue()}
        />
      )}
    </ScrollView>
  );
}
