import type { AdminPortalConfig } from './admin-client.js';

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildSecurityHeaders(supabaseUrl: string): Record<string, string> {
  let connectOrigin = "'self'";
  try {
    connectOrigin = `'self' ${new URL(supabaseUrl).origin}`;
  } catch {
    connectOrigin = "'self'";
  }
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: http://127.0.0.1:* data:; connect-src ${connectOrigin}; frame-ancestors 'none'; base-uri 'self';`,
  };
}

export function renderWebDeletionPage(config: AdminPortalConfig): string {
  const safeUrl = escapeHtml(config.supabaseUrl);
  const safeAnon = escapeHtml(config.anonKey);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Uni-Meet · Delete Account (DPDP &amp; Google Play)</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 640px; margin: 40px auto; padding: 0 20px; color: #111827; line-height: 1.5; }
    .card { border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px; margin-top: 20px; background: #fafafa; }
    input, button { width: 100%; padding: 10px 12px; margin-top: 8px; border-radius: 8px; border: 1px solid #d1d5db; font-size: 15px; box-sizing: border-box; }
    button { background: #b91c1c; color: #fff; font-weight: 600; border: none; cursor: pointer; margin-top: 12px; }
    button.secondary { background: #1d4ed8; }
    .note { font-size: 13px; color: #4b5563; }
    #status { margin-top: 14px; font-weight: 600; }
  </style>
</head>
<body>
  <h1>Uni-Meet Account Deletion Portal</h1>
  <p>Request permanent erasure of your Uni-Meet account without opening the mobile app (compliant with India DPDP Act 2023 and Google Play / Apple Store account deletion requirements).</p>
  <div class="card">
    <h2>Step 1: Verify Your College Email</h2>
    <p class="note">We immediately hide your profile and permanently erase private photos, likes, Secret Crushes, matches, and chat history upon OTP confirmation.</p>
    <input id="email" type="email" placeholder="you@mituniversity.edu.in" autocomplete="email" />
    <button class="secondary" id="reqBtn">Send 6-Digit Deletion Code</button>
  </div>
  <div class="card">
    <h2>Step 2: Confirm Permanent Deletion</h2>
    <input id="code" type="text" maxlength="6" placeholder="6-digit email OTP code" />
    <input id="reason" type="text" maxlength="300" placeholder="Optional feedback reason" />
    <button id="confirmBtn">Permanently Delete My Account</button>
    <p id="status" aria-live="polite"></p>
  </div>
  <p class="note"><a href="/moderation">Moderator &amp; Observability Console (2FA Required)</a></p>
  <script>
    const SUPABASE_URL = ${JSON.stringify(safeUrl)};
    const ANON_KEY = ${JSON.stringify(safeAnon)};
    const statusEl = document.getElementById('status');
    async function callWebDelete(body) {
      const res = await fetch(SUPABASE_URL + '/functions/v1/account-delete-web', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: 'Bearer ' + ANON_KEY },
        body: JSON.stringify(body)
      });
      return res.json();
    }
    document.getElementById('reqBtn').onclick = async () => {
      statusEl.textContent = 'Sending verification code...';
      const data = await callWebDelete({ action: 'request_web_deletion', email: document.getElementById('email').value });
      statusEl.textContent = data.message || 'Done.';
    };
    document.getElementById('confirmBtn').onclick = async () => {
      statusEl.textContent = 'Processing permanent erasure...';
      const data = await callWebDelete({
        action: 'confirm_web_deletion',
        email: document.getElementById('email').value,
        code: document.getElementById('code').value,
        reason: document.getElementById('reason').value,
        idempotencyKey: 'webdel-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)
      });
      statusEl.textContent = data.ok ? 'Account deleted permanently (' + data.deletedStorageObjects + ' photos removed).' : (data.message || 'Failed.');
    };
  </script>
</body>
</html>`;
}

export function renderModerationConsolePage(config: AdminPortalConfig): string {
  const safeUrl = escapeHtml(config.supabaseUrl);
  const safeAnon = escapeHtml(config.anonKey);
  const safeEnv = escapeHtml(config.appEnv);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Uni-Meet · Moderation &amp; Observability Console</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 960px; margin: 32px auto; padding: 0 20px; color: #111827; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin: 16px 0; }
    .metric { border: 1px solid #e5e7eb; border-radius: 10px; padding: 12px; background: #f9fafb; }
    .card { border: 1px solid #e5e7eb; border-radius: 12px; padding: 16px; margin: 16px 0; }
    .blurred-media { filter: blur(20px); max-width: 140px; border-radius: 8px; }
    input, button { padding: 8px 12px; border-radius: 8px; border: 1px solid #d1d5db; margin: 4px; }
    button { background: #1d4ed8; color: #fff; border: none; cursor: pointer; }
  </style>
</head>
<body>
  <h1>Uni-Meet Trust &amp; Safety Console (${safeEnv})</h1>
  <p>Enforces <strong>AAL2 TOTP 2FA</strong>, blurred-by-default media with audited explicit unblur, zero bulk export, and priority-ordered SLA review (P1 underage / NCII / safety threats first).</p>
  <div class="card">
    <h2>2FA Moderator Session</h2>
    <input id="jwt" type="password" placeholder="Paste moderator AAL2 access token" style="width: 65%;" />
    <button id="loadBtn">Load Observability, Queue &amp; Audit Logs</button>
    <p id="err" style="color: #b91c1c;"></p>
  </div>
  <div id="metrics" class="grid"></div>
  <div id="queue" class="card"><h2>Moderation Queue (Max 20/page · Blurred Media)</h2><p>Authenticate with AAL2 token above.</p></div>
  <div id="audits" class="card"><h2>Immutable Audit Logs</h2><p>Authenticate with AAL2 token above.</p></div>
  <script>
    const SUPABASE_URL = ${JSON.stringify(safeUrl)};
    const ANON_KEY = ${JSON.stringify(safeAnon)};
    async function callAdmin(body) {
      const token = document.getElementById('jwt').value.trim();
      const res = await fetch(SUPABASE_URL + '/functions/v1/admin-console', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: 'Bearer ' + token },
        body: JSON.stringify(body)
      });
      return res.json();
    }
    document.getElementById('loadBtn').onclick = async () => {
      document.getElementById('err').textContent = '';
      const [sum, q, aud] = await Promise.all([
        callAdmin({ action: 'summary' }),
        callAdmin({ action: 'list_queue', limit: 20 }),
        callAdmin({ action: 'list_audit_logs', limit: 20 })
      ]);
      if (!sum.ok) {
        document.getElementById('err').textContent = sum.message || '2FA / role verification failed.';
        return;
      }
      const m = sum.metrics;
      document.getElementById('metrics').textContent = '';
      for (const [k, v] of Object.entries(m)) {
        const div = document.createElement('div');
        div.className = 'metric';
        const strong = document.createElement('strong');
        strong.textContent = k + ': ';
        const span = document.createElement('span');
        span.textContent = String(v);
        div.append(strong, span);
        document.getElementById('metrics').appendChild(div);
      }
      document.getElementById('queue').textContent = 'Open Queue Items: ' + (q.queue ? q.queue.length : 0);
      document.getElementById('audits').textContent = 'Recent Audit Events: ' + (aud.logs ? aud.logs.length : 0);
    };
  </script>
</body>
</html>`;
}
