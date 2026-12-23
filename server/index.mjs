// The survey app on the server: the survey page and the admin side. Caddy sits in front of it and handles https.
// Answers and emails still go through the Sheet's Apps Script (see DEFAULT_API in app/src/api.ts).
// It writes no request log, because a survey link is private.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { loadSite, serveSite } from './site.mjs';

const dir = process.env.SITE_DIR || fileURLToPath(new URL('../app/dist', import.meta.url));
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8000);
const version = process.env.APP_VERSION || 'local';
const files = loadSite(dir);

const server = createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ ok: true, version }));
    return;
  }
  serveSite(files, req, res);
});
server.listen(port, host, () => console.log(`Survey app ${version} is running on ${host}:${server.address().port}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.close(() => process.exit(0)); server.closeIdleConnections(); });
