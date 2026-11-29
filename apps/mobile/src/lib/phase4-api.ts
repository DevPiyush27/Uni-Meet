import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { createIdempotencyKey } from './discovery-api';
import { callEdgeFunction, getAccessTokenOrThrow } from './edge-client';
import type { ProfileViewData } from './profile-api';

export type ReportCategory =
  | 'fake_profile'
  | 'underage'
  | 'harassment'
  | 'nudity'
  | 'ncii'
  | 'scam'
  | 'hate'
  | 'safety_threat'
  | 'other';

export const REPORT_CATEGORY_OPTIONS: {
  readonly id: ReportCategory;
  readonly label: string;
  readonly urgencyNote?: string;
}[] = [
  { id: 'harassment', label: 'Harassment or Bullying' },
  { id: 'scam', label: 'Scam, Money, or External Link Spam' },
  { id: 'fake_profile', label: 'Fake or Impersonated Profile' },
  {
    id: 'underage',
    label: 'Underage (<18) Concern',
    urgencyNote: 'Priority 1 safety review',
  },
  {
    id: 'ncii',
    label: 'Non-Consensual Intimate Imagery',
    urgencyNote: 'Priority 1 rapid removal',
  },
  {
    id: 'safety_threat',
    label: 'Physical Threat or Extortion',
    urgencyNote: 'Priority 1 urgent escalation',
  },
  { id: 'nudity', label: 'Explicit Nudity' },
  { id: 'hate', label: 'Hate Speech or Discrimination' },
  { id: 'other', label: 'Other Guideline Issue' },
];

export interface ChatMessage {
  readonly id: string;
  readonly matchId: string;
  readonly senderId: string;
  readonly recipientId: string;
  readonly body: string;
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface ChatThreadSummary {
  readonly matchId: string;
  readonly origin: 'like' | 'secret_crush';
  readonly createdAt: string;
  readonly unreadCount: number;
  readonly lastMessage: {
    readonly id: string;
    readonly senderId: string;
    readonly body: string;
    readonly createdAt: string;
  } | null;
  readonly profile: ProfileViewData;
}

export interface ChatConversationData {
  readonly ok: true;
  readonly match: {
    readonly matchId: string;
    readonly origin: 'like' | 'secret_crush';
    readonly createdAt: string;
    readonly partner: ProfileViewData | null;
  };
  readonly messages: ChatMessage[];
}

export interface BlockedUserItem {
  readonly userId: string;
  readonly displayName: string;
  readonly universityName: string;
  readonly blockedAt: string;
}

export interface SafetyStrikeItem {
  readonly id: string;
  readonly action: 'warning' | 'temp_suspension' | 'permanent_ban';
  readonly reasonCode: string;
  readonly expiresAt: string | null;
  readonly appealStatus: 'none' | 'submitted' | 'upheld' | 'overturned';
  readonly appealedAt: string | null;
  readonly createdAt: string;
}

export interface SubmittedReportItem {
  readonly id: string;
  readonly category: ReportCategory;
  readonly contextType: 'drop' | 'profile' | 'match' | 'chat';
  readonly status: 'open' | 'in_review' | 'actioned' | 'dismissed';
  readonly priority: number;
  readonly createdAt: string;
}

export interface SafetySummaryResponse {
  readonly ok: true;
  readonly accountStatus: string;
  readonly isVerified: boolean;
  readonly strikes: SafetyStrikeItem[];
  readonly submittedReports: SubmittedReportItem[];
  readonly blockedUsers: BlockedUserItem[];
}

export interface NotificationPreferences {
  readonly matchAlerts: boolean;
  readonly messageAlerts: boolean;
  readonly dropAlerts: boolean;
  readonly safetyAlerts: boolean;
}

export interface NotificationItem {
  readonly id: string;
  readonly kind: 'new_match' | 'new_message' | 'weekly_drop' | 'safety_update';
  readonly matchId: string | null;
  readonly title: string;
  readonly body: string;
  readonly isRead: boolean;
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface NotificationsResponse {
  readonly ok: true;
  readonly preferences: NotificationPreferences;
  readonly notifications: NotificationItem[];
  readonly unreadCount: number;
}

export async function fetchChatInbox(): Promise<ChatThreadSummary[]> {
  const accessToken = await getAccessTokenOrThrow();
  const res = await callEdgeFunction<{ ok: true; threads: ChatThreadSummary[] }>(
    'chat-list',
    { action: 'inbox' },
    accessToken
  );
  return res.threads;
}

export async function fetchChatMessages(
  matchId: string,
  limit = 60,
  markRead = true
): Promise<ChatConversationData> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<ChatConversationData>(
    'chat-list',
    { action: 'get_messages', matchId, limit, markRead },
    accessToken
  );
}

export async function sendChatMessage(
  matchId: string,
  body: string,
  idempotencyKey?: string
): Promise<{ ok: true; deduplicated: boolean; message: ChatMessage }> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; deduplicated: boolean; message: ChatMessage }>(
    'chat-send',
    {
      matchId,
      body,
      idempotencyKey: idempotencyKey ?? createIdempotencyKey('chat'),
    },
    accessToken
  );
}

export async function markChatRead(matchId: string): Promise<void> {
  const accessToken = await getAccessTokenOrThrow();
  await callEdgeFunction('chat-list', { action: 'mark_read', matchId }, accessToken);
}

export async function blockUser(
  targetUserId: string,
  reason?: string
): Promise<{ ok: true; status: 'blocked' }> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; status: 'blocked' }>(
    'safety-block',
    { action: 'block', targetUserId, reason },
    accessToken
  );
}

export async function unblockUser(targetUserId: string): Promise<{ ok: true; status: 'unblocked' }> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; status: 'unblocked' }>(
    'safety-block',
    { action: 'unblock', targetUserId },
    accessToken
  );
}

export async function submitSafetyReport(params: {
  reportedUserId: string;
  contextType: 'drop' | 'profile' | 'match' | 'chat';
  matchId?: string;
  messageId?: string;
  category: ReportCategory;
  details?: string;
  alsoBlock?: boolean;
  idempotencyKey?: string;
}): Promise<{
  ok: true;
  reportId: string;
  priority: number;
  status: string;
  autoEscalated: boolean;
  blocked: boolean;
}> {
  const accessToken = await getAccessTokenOrThrow();
  const trimmedDetails = params.details?.trim() ?? '';
  return callEdgeFunction(
    'safety-report',
    {
      reportedUserId: params.reportedUserId,
      contextType: params.contextType,
      matchId: params.matchId,
      messageId: params.messageId,
      category: params.category,
      details: trimmedDetails.length > 0 ? trimmedDetails : null,
      alsoBlock: params.alsoBlock ?? true,
      idempotencyKey: params.idempotencyKey ?? createIdempotencyKey('report'),
    },
    accessToken
  );
}

export async function fetchSafetySummary(): Promise<SafetySummaryResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<SafetySummaryResponse>('safety-status', { action: 'summary' }, accessToken);
}

export async function submitStrikeAppeal(
  strikeId: string,
  appealReason: string
): Promise<{ ok: true; strikeId: string; appealStatus: 'submitted' }> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction(
    'safety-status',
    { action: 'submit_appeal', strikeId, appealReason },
    accessToken
  );
}

export async function fetchNotifications(): Promise<NotificationsResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<NotificationsResponse>(
    'notifications-manage',
    { action: 'list' },
    accessToken
  );
}

export async function updateNotificationPreferences(
  prefs: NotificationPreferences
): Promise<{ ok: true; preferences: NotificationPreferences }> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction(
    'notifications-manage',
    { action: 'update_preferences', ...prefs },
    accessToken
  );
}

export async function markNotificationRead(notificationId?: string): Promise<void> {
  const accessToken = await getAccessTokenOrThrow();
  await callEdgeFunction(
    'notifications-manage',
    notificationId ? { action: 'mark_read', notificationId } : { action: 'mark_read' },
    accessToken
  );
}

export async function syncDevicePushRegistration(): Promise<{
  status: 'registered' | 'permission_denied' | 'unsupported_runtime';
  message: string;
}> {
  if (process.env.EXPO_OS === 'web') {
    return {
      status: 'unsupported_runtime',
      message: 'Web uses live in-app Realtime notifications; native OS push works on iOS/Android builds.',
    };
  }

  const existing = await Notifications.getPermissionsAsync();
  let finalStatus = existing.status;
  if (existing.status !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    finalStatus = requested.status;
  }
  if (finalStatus !== 'granted') {
    return {
      status: 'permission_denied',
      message: 'OS notification permission was declined. Enable notifications in device settings.',
    };
  }

  if (!Device.isDevice) {
    return {
      status: 'unsupported_runtime',
      message: 'Simulator supports local in-app alerts; physical device is required for remote push tokens.',
    };
  }

  const projectId =
    Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
  if (typeof projectId !== 'string' || !projectId) {
    return {
      status: 'unsupported_runtime',
      message: 'EAS projectId unavailable for remote push token lookup.',
    };
  }

  try {
    const tokenResult = await Notifications.getExpoPushTokenAsync({ projectId });
    const accessToken = await getAccessTokenOrThrow();
    const deviceId = `${Device.osName ?? process.env.EXPO_OS ?? 'mobile'}-${Device.modelName ?? 'device'}`
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 64);

    await callEdgeFunction(
      'notifications-manage',
      {
        action: 'register_push_token',
        deviceId: deviceId.length >= 4 ? deviceId : 'mobile-device',
        token: tokenResult.data,
        platform: process.env.EXPO_OS === 'ios' ? 'ios' : 'android',
      },
      accessToken
    );

    return {
      status: 'registered',
      message: 'Device registered for privacy-safe push notifications.',
    };
  } catch {
    return {
      status: 'unsupported_runtime',
      message:
        'Remote push tokens require an EAS development/release build (local alerts remain active).',
    };
  }
}
