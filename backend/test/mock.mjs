// In-memory stand-ins for the Apps Script services Code.gs uses, so it can be run and tested in Node.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { randomUUID, createHash } from 'node:crypto';

class Range {
  constructor(sheet, r, c, nr = 1, nc = 1) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) row.push(this.sheet.cell(this.r + i, this.c + j));
      out.push(row);
    }
    return out;
  }
  getDisplayValues() {
    return this.getValues().map((row) => row.map((v) => {
      if (v instanceof Date) return v.toISOString().slice(0, 16).replace('T', ' ');
      const s = String(v ?? '');
      return s.startsWith("'") ? s.slice(1) : s;
    }));
  }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((r) => r.length !== this.nc)) throw new Error(`setValues size mismatch ${vals.length}x${vals[0]?.length} vs ${this.nr}x${this.nc}`);
    vals.forEach((row, i) => row.forEach((v, j) => this.sheet.set(this.r + i, this.c + j, v)));
    return this;
  }
  setValue(v) { this.sheet.set(this.r, this.c, v); return this; }
  clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sheet.set(this.r + i, this.c + j, ''); return this; }
  setFontWeight() { return this; }
}

class Sheet {
  // Like a real Sheet, a tab has a fixed grid (26 columns to start) and writing past it fails.
  constructor(name, id) { this.name = name; this.id = id; this.rows = []; this.maxCols = 26; }
  cell(r, c) { return (this.rows[r - 1] || [])[c - 1] ?? ''; }
  set(r, c, v) {
    if (c > this.maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    while (this.rows.length < r) this.rows.push([]); const row = this.rows[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v;
  }
  getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(after, n) { if (after !== this.maxCols) throw new Error('mock only adds columns at the end'); this.maxCols += n; }
  getName() { return this.name; }
  setName(n) { this.name = n; }
  getSheetId() { return this.id; }
  getLastRow() { for (let i = this.rows.length; i > 0; i--) if (this.rows[i - 1].some((v) => v !== '' && v != null)) return i; return 0; }
  getLastColumn() { let m = 0; this.rows.forEach((r) => { for (let j = r.length; j > m; j--) if (r[j - 1] !== '' && r[j - 1] != null) { m = j; break; } }); return m; }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr ?? 1, nc ?? 1); }
  setFrozenRows() {}
  appendRow(vals) { this.getRange(this.getLastRow() + 1, 1, 1, vals.length).setValues([vals]); }
  table() { return this.rows.slice(0, this.getLastRow()).map((r) => r.slice(0, this.getLastColumn())); }
}

export class Spreadsheet {
  constructor() { this.sheets = []; this.nextId = 1000; }
  insertSheet(name) { if (this.getSheetByName(name)) throw new Error('A sheet with the name "' + name + '" already exists.'); const s = new Sheet(name, this.nextId++); this.sheets.push(s); return s; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  getSheets() { return this.sheets.slice(); }
  getId() { return 'SHEET123'; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/SHEET123'; }
}

export function load(ss) {
  const props = {};
  const cache = {};
  const mail = [];
  const logs = [];
  // Tests set tokeninfo[idToken] = { status, body } to fake Google's tokeninfo endpoint.
  const tokeninfo = {};
  const fetches = [];
  // Gmail: sent messages (decoded) and the account's send-as addresses.
  const gmail = [];
  const sendAs = [
    { sendAsEmail: 'zach@unitegps.com', displayName: 'Zach', isPrimary: true, verificationStatus: '' },
    { sendAsEmail: 'success@unitegps.com', displayName: 'UniteGPS Customer Success', isPrimary: false, verificationStatus: 'accepted' },
    { sendAsEmail: 'pending@unitegps.com', displayName: 'Pending', isPrimary: false, verificationStatus: 'pending' },
  ];
  const gmailFail = new Set();
  const ctx = {
    console, JSON, Date, Math, String, Number, Array, Object, RegExp, Error,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss, getUi: () => { throw new Error('no ui'); } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: (k) => { delete props[k]; } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, removeAll: (ks) => ks.forEach((k) => delete cache[k]) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: () => randomUUID(), sleep() {},
      Charset: { UTF_8: 'utf8' }, DigestAlgorithm: { SHA_256: 'sha256' },
      base64Encode: (v) => Buffer.from(typeof v === 'string' ? v : Uint8Array.from(v)).toString('base64'),
      base64EncodeWebSafe: (v) => Buffer.from(v).toString('base64url'),
      computeDigest: (alg, v) => [...createHash('sha256').update(v).digest()],
    },
    Gmail: {
      Users: {
        Settings: { SendAs: { list: () => ({ sendAs }) } },
        Messages: { send: ({ raw }) => {
          const text = Buffer.from(raw, 'base64url').toString('utf8');
          const cut = text.indexOf('\r\n\r\n'), head = text.slice(0, cut), rest = text.slice(cut + 4);
          const bd = (head.match(/boundary="([^"]+)"/) || [])[1];
          const parts = bd ? rest.split('--' + bd).slice(1, -1).map((p) => p.trim().split('\r\n\r\n')) : [];
          const un64 = (x) => Buffer.from(x.replace(/\s/g, ''), 'base64').toString('utf8');
          const pick = (t) => { const p = parts.find((x) => x[0].includes(t)); return p && un64(p[1]); };
          const h = {};
          head.split('\r\n').forEach((l) => { const i = l.indexOf(': '); h[l.slice(0, i).toLowerCase()] = l.slice(i + 2); });
          const dec = (v) => v.replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
          const msg = { from: dec(h.from), to: h.to, replyTo: h['reply-to'], subject: dec(h.subject), body: bd ? pick('text/plain') : un64(rest), ...(bd ? { html: pick('text/html') } : {}), raw: text };
          if (gmailFail.has(msg.to)) throw new Error('Gmail refused');
          gmail.push(msg);
          return { id: 'm' + gmail.length };
        } },
      },
    },
    MailApp: { sendEmail: (o) => mail.push(o) },
    UrlFetchApp: { fetch: (url) => {
      fetches.push(url);
      const t = decodeURIComponent(String(url).split('id_token=')[1] || '');
      const r = tokeninfo[t] || { status: 400, body: { error: 'invalid_token' } };
      return { getResponseCode: () => r.status, getContentText: () => JSON.stringify(r.body) };
    } },
    Logger: { log: (m) => logs.push(m) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ setMimeType() { return this; }, text: t }) },
    HtmlService: { createHtmlOutput: (h) => ({ setTitle() { return this; }, html: h }) },
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('../Code.gs', import.meta.url), 'utf8'), ctx);
  const get = (params) => JSON.parse(ctx.doGet({ parameter: params }).text);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  return { ctx, props, cache, mail, logs, get, post, tokeninfo, fetches, gmail, sendAs, gmailFail };
}

/** The spreadsheet as it is today: Districts, Responses and Settings tabs with the Billings test row. */
export function legacySheet() {
  const ss = new Spreadsheet();
  const d = ss.insertSheet('Districts');
  d.appendRow(['Token', 'District', 'Contact name', 'Contact email', 'Link', 'Status', 'Submitted at']);
  d.appendRow(['b069a69e0ed64e5e', 'Billings Public Schools', 'Zach', 'zach@unitegps.com', 'https://zach04102.github.io/survey-tool/?d=b069a69e0ed64e5e', 'Submitted', new Date('2026-12-14T20:00:00Z')]);
  const r = ss.insertSheet('Responses');
  r.appendRow(['Submitted at', 'Updated at', 'Token', 'District', 'Name', 'Role', 'Email', 'Phone', 'Modules used', 'Who uses Crosswalk', 'Path', 'Month', 'Preferred weeks', 'Dates to avoid', 'Last day of school', 'Session attendees', 'Notes', 'Assigned to', 'Switch / session date']);
  r.appendRow([new Date('2026-12-14T20:00:00Z'), new Date('2026-12-14T20:00:00Z'), 'b069a69e0ed64e5e', 'Billings Public Schools', 'Zach', 'Director', 'zach@unitegps.com', '', 'Routing / Route Creator, Field trips', 'Transportation director', 'Live session', 'March', '', '', '', 'Zach', '', 'Zach', '3/10']);
  const s = ss.insertSheet('Settings');
  s.appendRow(['Key', 'Value', 'Notes']);
  [['FORM_OPEN', 'TRUE'], ['MONTHS', 'February, March, April, May, June'], ['DEADLINE', 'April 1'], ['PAGE_URL', 'https://zach04102.github.io/survey-tool/'], ['NOTIFY_EMAILS', 'zach@unitegps.com']]
    .forEach((x) => s.appendRow([x[0], x[1], '']));
  return ss;
}
