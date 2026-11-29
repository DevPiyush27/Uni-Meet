import { BottomSheet, Column, Host, RNHostView, Switch } from '@expo/ui';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { createIdempotencyKey } from '@/lib/discovery-api';
import { reportError } from '@/lib/monitoring';
import {
  blockUser,
  REPORT_CATEGORY_OPTIONS,
  type ReportCategory,
  submitSafetyReport,
} from '@/lib/phase4-api';

interface ReportBlockSheetProps {
  readonly isOpen: boolean;
  readonly targetUserId: string | null;
  readonly targetDisplayName: string;
  readonly contextType: 'drop' | 'profile' | 'match' | 'chat';
  readonly matchId?: string;
  readonly messageId?: string;
  readonly onClose: () => void;
  readonly onCompleted: (outcome: { blocked: boolean; reported: boolean }) => void;
}

export function ReportBlockSheet({
  isOpen,
  targetUserId,
  targetDisplayName,
  contextType,
  matchId,
  messageId,
  onClose,
  onCompleted,
}: ReportBlockSheetProps) {
  const theme = useTheme();
  const [category, setCategory] = useState<ReportCategory>('harassment');
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [submitting, setSubmitting] = useState<'block' | 'report' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleBlockOnly() {
    if (!targetUserId) return;
    setErrorMessage(null);
    setSubmitting('block');
    try {
      await blockUser(targetUserId, 'User blocked from safety menu');
      setDetails('');
      onCompleted({ blocked: true, reported: false });
      onClose();
    } catch (err) {
      void reportError(err, { component: 'ReportBlockSheet', action: 'block_only' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to block user.');
    } finally {
      setSubmitting(null);
    }
  }

  async function handleSubmitReport() {
    if (!targetUserId) return;
    setErrorMessage(null);
    setSubmitting('report');
    try {
      const res = await submitSafetyReport({
        reportedUserId: targetUserId,
        contextType,
        matchId,
        messageId,
        category,
        details,
        alsoBlock,
        idempotencyKey: createIdempotencyKey(`rep-${targetUserId}`),
      });
      setDetails('');
      onCompleted({ blocked: res.blocked, reported: true });
      onClose();
    } catch (err) {
      void reportError(err, { component: 'ReportBlockSheet', action: 'submit_report' });
      setErrorMessage(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <Host matchContents>
      <BottomSheet
        isPresented={isOpen}
        onDismiss={() => {
          if (submitting === null) onClose();
        }}
        showDragIndicator
        snapPoints={['full']}>
        <Column>
          <RNHostView matchContents={{ vertical: true }}>
            <View style={{ padding: Spacing.three, gap: Spacing.two }}>
              <ThemedText type="subtitle">Safety Actions · {targetDisplayName}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Reports are confidential—the other person is never told who reported or blocked
                them.
              </ThemedText>

              {errorMessage ? (
                <ThemedText selectable type="small" style={{ color: theme.danger }}>
                  {errorMessage}
                </ThemedText>
              ) : null}

              <ThemedText type="smallBold">Report Reason</ThemedText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one }}>
                {REPORT_CATEGORY_OPTIONS.map((option) => {
                  const selected = category === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      onPress={() => setCategory(option.id)}
                      style={{
                        backgroundColor: selected
                          ? theme.accent
                          : theme.backgroundSelected,
                        paddingHorizontal: Spacing.two,
                        paddingVertical: Spacing.one,
                        borderRadius: Radius.full,
                      }}>
                      <ThemedText
                        type="small"
                        style={{ color: selected ? theme.onAccent : theme.text }}>
                        {option.label}
                      </ThemedText>
                    </Pressable>
                  );
                })}
              </View>

              <TextInput
                value={details}
                onChangeText={setDetails}
                maxLength={1000}
                multiline
                placeholder="Optional context to help our safety team review faster..."
                placeholderTextColor={theme.textSecondary}
                style={{
                  minHeight: 72,
                  backgroundColor: theme.background,
                  color: theme.text,
                  borderRadius: Radius.md,
                  borderCurve: 'continuous',
                  borderWidth: 1,
                  borderColor: theme.separator,
                  padding: Spacing.two,
                  textAlignVertical: 'top',
                }}
              />
            </View>
          </RNHostView>

          <Switch
            value={alsoBlock}
            onValueChange={setAlsoBlock}
            label="Also block this user and hide all shared matches/chats"
          />

          <RNHostView matchContents={{ vertical: true }}>
            <View style={{ paddingHorizontal: Spacing.three, paddingBottom: Spacing.four, gap: Spacing.two }}>
              <Button
                title="Submit Confidential Report"
                variant="destructive"
                loading={submitting === 'report'}
                disabled={submitting !== null}
                onPress={() => void handleSubmitReport()}
              />
              <Button
                title="Block User Only (No Report)"
                variant="secondary"
                loading={submitting === 'block'}
                disabled={submitting !== null}
                onPress={() => void handleBlockOnly()}
              />
              <Button
                title="Cancel"
                variant="ghost"
                disabled={submitting !== null}
                onPress={onClose}
              />
            </View>
          </RNHostView>
        </Column>
      </BottomSheet>
    </Host>
  );
}
