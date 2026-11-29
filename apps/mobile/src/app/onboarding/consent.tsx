import { Host, Switch } from '@expo/ui';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError } from '@/lib/monitoring';
import {
  fetchActiveLegalRegion,
  type LegalRegionInfo,
  submitAgeAndConsents,
} from '@/lib/onboarding-api';
import { clearTransientOnboarding, getTransientDob } from '@/lib/onboarding-store';

export default function ConsentScreen() {
  const router = useRouter();
  const theme = useTheme();

  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [selfieAccepted, setSelfieAccepted] = useState(false);
  const [region, setRegion] = useState<LegalRegionInfo | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    void fetchActiveLegalRegion('IN').then((info) => {
      if (info) setRegion(info);
    });
  }, []);

  const allAccepted = termsAccepted && privacyAccepted && selfieAccepted;

  const handleSubmit = async () => {
    const dob = getTransientDob();
    if (!dob) {
      setErrorMessage('Please confirm your date of birth first.');
      router.replace('/onboarding/dob');
      return;
    }
    if (!allAccepted) return;

    setSubmitting(true);
    setErrorMessage(null);
    try {
      await submitAgeAndConsents(dob, {
        terms_and_guidelines: true,
        dpdp_privacy_notice: true,
        live_selfie_verification: true,
      });
      clearTransientOnboarding();
      router.replace('/onboarding/profile');
    } catch (err) {
      void reportError(err, { screen: 'onboarding/consent', step: 'submit_consents' });
      setErrorMessage(err instanceof Error ? err.message : 'Could not record consents.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ padding: Spacing.three, gap: Spacing.three }}>
      <ThemedText type="default" themeColor="textSecondary">
        Please review and enable each item separately before we save your onboarding details.
        Notice version: {region?.consent_text_version ?? 'v0.1-draft'}.
      </ThemedText>

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.md,
          borderCurve: 'continuous',
          gap: Spacing.three,
        }}>
        <Host matchContents>
          <Switch
            value={termsAccepted}
            onValueChange={setTermsAccepted}
            label="I am 18+ and agree to the Community Guidelines (no harassment, hate, or non-consensual content)."
          />
        </Host>

        <Host matchContents>
          <Switch
            value={privacyAccepted}
            onValueChange={setPrivacyAccepted}
            label="I consent to Uni-Meet processing my campus verification data in India per the DPDP Privacy Notice, and I can withdraw or delete anytime."
          />
        </Host>

        <Host matchContents>
          <Switch
            value={selfieAccepted}
            onValueChange={setSelfieAccepted}
            label="I consent to an ephemeral live selfie liveness & age check (raw media is deleted immediately; no biometric templates are saved)."
          />
        </Host>
      </View>

      {region?.grievance_contact ? (
        <View
          style={{
            backgroundColor: theme.backgroundElement,
            padding: Spacing.three,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            gap: Spacing.one,
          }}>
          <ThemedText type="smallBold">Grievance Contact</ThemedText>
          <ThemedText selectable type="small" themeColor="textSecondary">
            {region.grievance_contact.officerName ?? 'VERIFY-LEGAL'} —{' '}
            {region.grievance_contact.email ?? 'VERIFY-LEGAL'}
          </ThemedText>
        </View>
      ) : null}

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      <Button
        title="Continue to Selfie Check"
        loading={submitting}
        disabled={!allAccepted}
        onPress={() => void handleSubmit()}
      />
    </ScrollView>
  );
}
