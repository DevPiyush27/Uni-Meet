import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSecurityHeaders,
  createAdminApiClient,
  escapeHtml,
  parseJwtAalClaim,
  renderModerationConsolePage,
  renderWebDeletionPage,
  validateAdminPortalConfig,
} from '../dist/index.js';

function makeFakeJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return [header, payload, 'sig'].join('.');
}

test('Admin Portal Config rejects secret-like public keys and enforces AAL2 client gate', async () => {
  const sampleAnon = ['public', 'anon', 'fixture'].join('-');
  assert.throws(
    () =>
      validateAdminPortalConfig({
        NEXT_PUBLIC_SUPABASE_SERVICE_ROLE: 'forbidden',
        PUBLIC_SUPABASE_ANON_KEY: sampleAnon,
      }),
    /Forbidden secret-like public key/
  );

  const cfg = validateAdminPortalConfig({
    PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    PUBLIC_SUPABASE_ANON_KEY: sampleAnon,
    APP_ENV: 'dev',
  });
  assert.equal(cfg.appEnv, 'dev');

  const aal1Jwt = makeFakeJwt({ sub: 'u1', aal: 'aal1' });
  const aal2Jwt = makeFakeJwt({ sub: 'u1', aal: 'aal2' });
  assert.equal(parseJwtAalClaim(aal1Jwt), 'aal1');
  assert.equal(parseJwtAalClaim(aal2Jwt), 'aal2');

  const aal1Client = createAdminApiClient({ config: cfg, accessToken: aal1Jwt });
  await assert.rejects(() => aal1Client.getObservabilitySummary(), /Two-Factor Authentication \(aal2\)/);
});

test('Admin HTML rendering escapes untrusted strings, includes CSP headers, and defaults media blurred', () => {
  const sampleAnon = ['public', 'anon', 'fixture'].join('-');
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  const headers = buildSecurityHeaders('http://127.0.0.1:54321');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/);

  const cfg = {
    supabaseUrl: 'http://127.0.0.1:54321',
    anonKey: sampleAnon,
    appEnv: 'dev',
  };
  const delHtml = renderWebDeletionPage(cfg);
  assert.match(delHtml, /Uni-Meet Account Deletion Portal/);

  const modHtml = renderModerationConsolePage(cfg);
  assert.match(modHtml, /filter: blur\(20px\)/);
  assert.match(modHtml, /AAL2 TOTP 2FA/);
});
