// Serves the built page (app/dist). Every file is read once, at start, and requests only look names up in that
// list, so no web address can reach anything else on the disk.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

/** Names in /assets/ change with their content, so browsers may keep them. The page itself is always checked again. */
function cacheFor(path) {
  if (path.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (path.startsWith('/brand/')) return 'public, max-age=86400';
  return 'no-cache';
}

const COMMON = {
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
  // Other sites never see the part of a survey link that is private. Don't make this stricter: Google sign-in needs the origin.
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "frame-ancestors 'none'",
};

export function loadSite(dir) {
  const files = new Map();
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const full = join(e.parentPath, e.name);
    const path = '/' + relative(dir, full).split(sep).join('/');
    const body = readFileSync(full);
    files.set(path, {
      body,
      headers: {
        ...COMMON,
        'Content-Type': TYPES[extname(e.name).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': cacheFor(path),
        ETag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`,
      },
    });
  }
  if (!files.has('/index.html')) throw new Error(`There is no index.html in ${dir}. Build the page first.`);
  return files;
}

/** Answers one GET or HEAD request. An unknown address gets the page, which explains itself, except under /assets/ and /brand/. */
export function serveSite(files, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain' }).end('Not allowed\n');
    return;
  }
  const path = req.url.split('?')[0];
  const file = files.get(path) ?? (/^\/(assets|brand)\//.test(path) ? undefined : files.get('/index.html'));
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('Not found\n');
    return;
  }
  const { 'Content-Length': size, ...rest } = file.headers;
  if (req.headers['if-none-match']?.replace(/^W\//, '') === file.headers.ETag) { res.writeHead(304, rest).end(); return; }
  res.writeHead(200, { ...rest, 'Content-Length': size });
  res.end(req.method === 'HEAD' ? undefined : file.body);
}
