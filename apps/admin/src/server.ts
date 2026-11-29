import http from 'node:http';
import { validateAdminPortalConfig } from './admin-client.js';
import {
  buildSecurityHeaders,
  renderModerationConsolePage,
  renderWebDeletionPage,
} from './portal-html.js';

export function startAdminPortalServer(port = Number(process.env.ADMIN_PORT ?? 4100)) {
  const config = validateAdminPortalConfig(process.env);
  const headers = buildSecurityHeaders(config.supabaseUrl);

  const server = http.createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, service: 'uni-meet-admin', env: config.appEnv }));
      return;
    }

    if (path === '/moderation') {
      res.writeHead(200, headers);
      res.end(renderModerationConsolePage(config));
      return;
    }

    res.writeHead(200, headers);
    res.end(renderWebDeletionPage(config));
  });

  server.listen(port, '127.0.0.1');
  return server;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  const port = Number(process.env.ADMIN_PORT ?? 4100);
  startAdminPortalServer(port);
  console.log(`Uni-Meet Admin & Web Deletion Portal listening on http://127.0.0.1:${port}`);
}
