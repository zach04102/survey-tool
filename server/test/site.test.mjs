import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { loadSite, serveSite } from '../site.mjs';

let root, server, port;
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'site-'));
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  mkdirSync(join(dist, 'brand'));
  writeFileSync(join(root, 'secret.txt'), 'secret');
  writeFileSync(join(dist, 'index.html'), '<!doctype html>page');
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'run()');
  writeFileSync(join(dist, 'brand', 'logo.png'), 'png');
  const files = loadSite(dist);
  server = createServer((req, res) => serveSite(files, req, res));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
});
after(() => { server.close(); rmSync(root, { recursive: true }); });

// Sends the path exactly as written; fetch() would tidy up "..".
const get = (path, { method = 'GET', headers = {} } = {}) => new Promise((ok, fail) => {
  request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; }).on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', fail).end();
});

test('a survey link gets the page, always checked again and kept out of search engines', async () => {
  const r = await get('/?d=abc12345&score=4&preview=1');
  assert.equal(r.status, 200);
  assert.equal(r.body, '<!doctype html>page');
  assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(r.headers['cache-control'], 'no-cache');
  assert.equal(r.headers['x-robots-tag'], 'noindex');
  assert.equal(r.headers['referrer-policy'], 'strict-origin-when-cross-origin');
});

test('scripts are kept by the browser, and the email logo is a real image', async () => {
  const js = await get('/assets/app-abc123.js');
  assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.match(js.headers['cache-control'], /immutable/);
  const logo = await get('/brand/logo.png');
  assert.equal(logo.status, 200);
  assert.equal(logo.headers['content-type'], 'image/png');
});

test('a missing script or picture is a 404, not the page; any other address is the page', async () => {
  assert.equal((await get('/assets/old-999.js')).status, 404);
  assert.equal((await get('/brand/none.png')).status, 404);
  assert.equal((await get('/something')).body, '<!doctype html>page');
});

test('nothing outside the built page can be read', async () => {
  for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/../../secret.txt', '//etc/passwd', '/brand/..%2f..%2fsecret.txt']) {
    assert.ok(!(await get(p)).body.includes('secret'), p);
  }
});

test('an unchanged page answers 304, HEAD has no body, and other methods are refused', async () => {
  const etag = (await get('/')).headers.etag;
  assert.equal((await get('/', { headers: { 'if-none-match': etag } })).status, 304);
  const head = await get('/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.equal((await get('/', { method: 'POST' })).status, 405);
});

test('it refuses to start without a built page', () => {
  assert.throws(() => loadSite(join(root, 'dist', 'brand')), /Build the page first/);
});
