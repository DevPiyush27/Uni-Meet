import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Shadows, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reportError, trackAnalyticsEvent } from '@/lib/monitoring';
import {
  deleteMyAccount,
  exportMyDpdpData,
  fetchPrivacySummary,
  type PrivacySummaryResponse,
} from '@/lib/privacy-api';
import { getSupabaseClient } from '@/lib/supabase';

export default function PrivacySettingsScreen() {
  const theme = useTheme();
  const [summary, setSummary] = useState<PrivacySummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exportPreview, setExportPreview] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [busyAction, setBusyAction] = useState<'export' | 'delete' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchPrivacySummary()
      .then((res) => {
        if (!active) return;
        setSummary(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        void reportError(err, { screen: 'privacy/index', step: 'initial_load' });
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load privacy settings.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleExport() {
    setErrorMessage(null);
    setBusyAction('export');
    try {
      const res = await exportMyDpdpData();
      setExportPreview(JSON.stringify(res, null, 2));
    } catch (err) {
      void reportError(err, { screen: 'privacy/index', step: 'export_data' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to export personal data.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteAccount() {
    if (deleteConfirm.trim() !== 'DELETE') {
      setErrorMessage('Type DELETE in uppercase to confirm permanent account erasure.');
      return;
    }

    setErrorMessage(null);
    setBusyAction('delete');
    try {
      await deleteMyAccount({ reason: deleteReason });
      void trackAnalyticsEvent('account_deleted', { source: 'in_app' });
      await getSupabaseClient()?.auth.signOut().catch(() => undefined);
      router.replace('/');
    } catch (err) {
      void reportError(err, { screen: 'privacy/index', step: 'delete_account' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to delete account right now.');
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

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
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
        <ThemedText type="subtitle">Privacy &amp; Data Controls</ThemedText>
        <ThemedText selectable type="small" themeColor="textSecondary">
          Campus domain: {summary?.emailDomain ?? 'Unknown'} · Status:{' '}
          {summary?.accountStatus ?? 'unknown'}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Under India DPDP Act 2023 and store safety rules, you can inspect consents, export your
          data, or permanently erase your entire account at any time.
        </ThemedText>
      </View>

      {errorMessage ? (
        <ThemedText selectable type="small" style={{ color: theme.danger }}>
          {errorMessage}
        </ThemedText>
      ) : null}

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
        }}>
        <ThemedText type="smallBold">Recorded Consents</ThemedText>
        {!summary || summary.consents.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            No consent records found.
          </ThemedText>
        ) : (
          summary.consents.map((c, idx) => (
            <ThemedText key={`${c.consent_type}-${idx}`} selectable type="small" themeColor="textSecondary">
              • {c.consent_type} ({c.consent_version}, {c.legal_region_code}):{' '}
              {c.granted ? 'Granted' : 'Withdrawn'}
            </ThemedText>
          ))
        )}
      </View>

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
        }}>
        <ThemedText type="smallBold">DPDP Right to Access (Data Export)</ThemedText>
        <Button
          title="Export My Data (JSON)"
          variant="secondary"
          loading={busyAction === 'export'}
          disabled={busyAction !== null}
          onPress={() => void handleExport()}
        />
        {exportPreview ? (
          <ThemedText selectable type="small" themeColor="textSecondary">
            {exportPreview}
          </ThemedText>
        ) : null}
      </View>

      <View
        style={{
          backgroundColor: theme.backgroundElement,
          padding: Spacing.three,
          borderRadius: Radius.lg,
          borderCurve: 'continuous',
          gap: Spacing.two,
          borderWidth: 1,
          borderColor: theme.danger,
          boxShadow: Shadows.card,
        }}>
        <ThemedText type="subtitle" style={{ color: theme.danger }}>
          Delete Account Permanently
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          This immediately hides your profile, deletes private storage photos, removes matches,
          likes, Secret Crushes, and chat history, and removes your login identity.
        </ThemedText>
        <TextInput
          value={deleteReason}
          onChangeText={setDeleteReason}
          maxLength={300}
          placeholder="Optional feedback reason..."
          placeholderTextColor={theme.textSecondary}
          style={{
            backgroundColor: theme.background,
            color: theme.text,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: theme.separator,
            padding: Spacing.two,
          }}
        />
        <TextInput
          value={deleteConfirm}
          onChangeText={setDeleteConfirm}
          autoCapitalize="characters"
          placeholder="Type DELETE to confirm"
          placeholderTextColor={theme.textSecondary}
          style={{
            backgroundColor: theme.background,
            color: theme.text,
            borderRadius: Radius.md,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: theme.danger,
            padding: Spacing.two,
          }}
        />
        <Button
          title="Permanently Delete My Account"
          variant="destructive"
          loading={busyAction === 'delete'}
          disabled={busyAction !== null || deleteConfirm.trim() !== 'DELETE'}
          onPress={() => void handleDeleteAccount()}
        />
      </View>
    </ScrollView>
  );
}
