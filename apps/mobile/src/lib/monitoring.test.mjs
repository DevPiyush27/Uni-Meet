import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildScrubbedAnalyticsPayload,
  buildScrubbedEvent,
  parseSentryDsn,
  scrubErrorMessage,
} from './monitoring.ts';

test('scrubErrorMessage strips emails, phones, and JWTs', () => {
  const syntheticJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJ1IjoxfQ', 'sig123456'].join('.');
  const cleaned = scrubErrorMessage(
    `Failed login for alice@campus.edu.in (+91 9876543210) jwt=${syntheticJwt}`
  );
  assert.equal(cleaned.includes('alice@campus.edu.in'), false);
  assert.equal(cleaned.includes('9876543210'), false);
  assert.equal(cleaned.includes('eyJhbGciOiJIUzI1NiJ9'), false);
});

test('buildScrubbedEvent redacts sensitive context keys and sets environment', () => {
  const event = buildScrubbedEvent(
    new Error('Auth failed for student@uni.edu'),
    {
      route: '/index',
      token: 'secret-token-value',
      message: 'private dm body',
      attempt: 1,
    },
    'staging'
  );

  assert.equal(event.environment, 'staging');
  assert.equal(event.message.includes('student@uni.edu'), false);
  assert.equal(event.extra.route, '/index');
  assert.equal(event.extra.token, '[REDACTED_FIELD]');
  assert.equal(event.extra.message, '[REDACTED_FIELD]');
  assert.equal(event.extra.attempt, 1);
});

test('parseSentryDsn extracts endpoint and key safely', () => {
  const parsed = parseSentryDsn('https://abc123key@o123.ingest.sentry.io/456789');
  assert.deepEqual(parsed, {
    endpoint: 'https://o123.ingest.sentry.io/api/456789/store/',
    sentryKey: 'abc123key',
  });
});

test('buildScrubbedAnalyticsPayload enforces event and property allowlists without PII', () => {
  const safe = buildScrubbedAnalyticsPayload(
    'like_sent',
    {
      screen: '/drop',
      university_scope: 'all_universities',
      email: 'alice@mituniversity.edu.in',
      rawMessage: 'secret chat text',
    },
    'staging'
  );
  assert.equal(safe.event, 'like_sent');
  assert.equal(safe.properties.environment, 'staging');
  assert.equal(safe.properties.screen, '/drop');
  assert.equal('email' in safe.properties, false);
  assert.equal('rawMessage' in safe.properties, false);

  assert.throws(
    () => buildScrubbedAnalyticsPayload('unapproved_pii_event', {}),
    /not on privacy allowlist/
  );
});
