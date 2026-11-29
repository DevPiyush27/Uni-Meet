const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(?:\+?\d[\d\s\-()]{7,}\d)/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const SENSITIVE_KEY_RE =
  /(token|secret|password|authorization|cookie|email|phone|dob|birth|message|caption|selfie|id_photo)/i;

export function scrubErrorMessage(input: string): string {
  return input
    .replace(JWT_RE, '[REDACTED_JWT]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(PHONE_RE, '[REDACTED_PHONE]');
}

export function scrubContext(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[MAX_DEPTH]';
  if (typeof value === 'string') return scrubErrorMessage(value);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => scrubContext(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY_RE.test(key) ? '[REDACTED_FIELD]' : scrubContext(val, depth + 1);
  }
  return out;
}

export interface MonitoringEvent {
  readonly event_id: string;
  readonly timestamp: string;
  readonly level: 'error' | 'warning' | 'info';
  readonly environment: string;
  readonly message: string;
  readonly extra: Record<string, unknown>;
}

/**
 * Builds a PII-scrubbed Sentry-compatible event payload.
 * Never logs raw user emails, phone numbers, JWTs, or message bodies.
 */
export function buildScrubbedEvent(
  error: unknown,
  context: Record<string, unknown> = {},
  environment = process.env.EXPO_PUBLIC_ENV ?? 'dev',
  level: 'error' | 'warning' | 'info' = 'error'
): MonitoringEvent {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const scrubbedExtra = scrubContext(context);

  return {
    event_id: `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`.slice(0, 32),
    timestamp: new Date().toISOString(),
    level,
    environment,
    message: scrubErrorMessage(rawMessage),
    extra:
      scrubbedExtra !== null && typeof scrubbedExtra === 'object' && !Array.isArray(scrubbedExtra)
        ? (scrubbedExtra as Record<string, unknown>)
        : {},
  };
}

interface ParsedSentryDsn {
  readonly endpoint: string;
  readonly sentryKey: string;
}

export function parseSentryDsn(dsn: string): ParsedSentryDsn | null {
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.replace(/^\/+/, '');
    if (!url.username || !projectId) return null;
    return {
      endpoint: `${url.protocol}//${url.host}/api/${projectId}/store/`,
      sentryKey: url.username,
    };
  } catch {
    return null;
  }
}

/**
 * Reports an error with PII scrubbing.
 * In Phase 0 this stays Expo Go compatible via HTTPS Sentry Store API when DSN is set;
 * native crash symbolication (@sentry/react-native) layers on before EAS beta builds.
 */
export async function reportError(
  error: unknown,
  context: Record<string, unknown> = {}
): Promise<MonitoringEvent> {
  const event = buildScrubbedEvent(error, context);
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (!dsn) {
    return event;
  }

  const parsed = parseSentryDsn(dsn);
  if (!parsed) {
    return event;
  }

  try {
    await fetch(parsed.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.sentryKey}, sentry_client=uni-meet-phase0/0.1`,
      },
      body: JSON.stringify(event),
    });
  } catch {
    // Monitoring failures must never crash user flows or leak raw payloads.
  }

  return event;
}

export const ALLOWED_ANALYTICS_EVENTS = [
  'onboarding_step_viewed',
  'weekly_drop_viewed',
  'like_sent',
  'match_created',
  'chat_message_sent',
  'safety_report_submitted',
  'account_deleted',
] as const;

export type AllowedAnalyticsEvent = (typeof ALLOWED_ANALYTICS_EVENTS)[number];

const ALLOWED_ANALYTICS_PROPERTIES = new Set([
  'screen',
  'step',
  'source',
  'origin',
  'category',
  'university_scope',
  'city_scope',
]);

export function buildScrubbedAnalyticsPayload(
  eventName: AllowedAnalyticsEvent,
  properties: Record<string, unknown> = {},
  environment = process.env.EXPO_PUBLIC_ENV ?? 'dev'
): {
  event: AllowedAnalyticsEvent;
  properties: Record<string, unknown>;
} {
  if (!ALLOWED_ANALYTICS_EVENTS.includes(eventName)) {
    throw new Error(`Analytics event not on privacy allowlist: ${String(eventName)}`);
  }

  const filtered: Record<string, unknown> = { environment };
  for (const [k, v] of Object.entries(properties)) {
    if (ALLOWED_ANALYTICS_PROPERTIES.has(k)) {
      filtered[k] = scrubContext(v);
    }
  }

  return {
    event: eventName,
    properties: filtered,
  };
}

/**
 * Emits allowlisted, PII-scrubbed product telemetry via PostHog HTTPS capture
 * when configured; never sends emails, user names, phone numbers, or chat text.
 */
export async function trackAnalyticsEvent(
  eventName: AllowedAnalyticsEvent,
  properties: Record<string, unknown> = {}
): Promise<{ tracked: boolean }> {
  const payload = buildScrubbedAnalyticsPayload(eventName, properties);
  const apiKey = process.env.EXPO_PUBLIC_POSTHOG_KEY;
  const host = process.env.EXPO_PUBLIC_POSTHOG_HOST;
  if (!apiKey || !host) {
    return { tracked: false };
  }

  try {
    const cleanHost = host.replace(/\/+$/, '');
    await fetch(`${cleanHost}/capture/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        event: payload.event,
        distinct_id: 'anonymous-device',
        properties: payload.properties,
      }),
    });
    return { tracked: true };
  } catch {
    return { tracked: false };
  }
}
