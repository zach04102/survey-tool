// Serves the built app at /survey-tool/ and the real Code.gs (in-memory sheet) at /exec, for browser tests.
// node backend/test/server.mjs <port>
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { load, legacySheet } from './mock.mjs';

const port = +(process.argv[2] || 8790);
const ss = legacySheet();
const gs = load(ss);
gs.ctx.setupSurveyTool();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/exec') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const out = req.method === 'POST'
        ? gs.ctx.doPost({ postData: { contents: body } }).text
        : gs.ctx.doGet({ parameter: Object.fromEntries(url.searchParams) }).text;
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(out);
    });
    return;
  }
  if (url.pathname === '/_state') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ key: gs.props.ADMIN_KEY, mail: gs.mail, tabs: Object.fromEntries(ss.sheets.map((s) => [s.name, s.table()])) }));
    return;
  }
  if (url.pathname.startsWith('/survey-tool/')) {
    let f = join('app/dist', url.pathname.slice('/survey-tool/'.length));
    if (!existsSync(f) || statSync(f).isDirectory()) f = 'app/dist/index.html';
    res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream' });
    res.end(readFileSync(f));
    return;
  }
  res.writeHead(404); res.end();
}).listen(port, () => console.log('listening ' + port));
