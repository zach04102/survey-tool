// Runs Code.gs against an in-memory copy of the spreadsheet. Run from the repo root:
//   node scripts/build-gs.mjs && node --test backend/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { load, legacySheet } from './mock.mjs';

const TOKEN = 'b069a69e0ed64e5e';

function setup() {
  const ss = legacySheet();
  const gs = load(ss);
  gs.ctx.setupSurveyTool();
  const key = gs.props.ADMIN_KEY;
  const admin = (op, extra = {}) => gs.post({ action: 'admin', key, op, ...extra });
  return { ss, gs, key, admin };
}

const goodAnswers = {
  name: 'Zach', role: 'Director of Customer Success', email: 'zach@unitegps.com', phone: '207-555-0100',
  uses: ['Routing / Route Creator', 'Driver tablets (navigation, Stop Check)'], users: ['Transportation director'],
  path: 'session', month: 'March', weeks: ['2nd week'], avoid: 'should be cleared', lastDay: '',
  attendees: 'Zach, Alex', notes: '=SUM(1,2)',
};

test('setup moves the yellow. sign-up in, keeping tabs and tokens', () => {
  const { ss, gs } = setup();
  const surveys = ss.getSheetByName('Surveys').table();
  assert.equal(surveys.length, 2);
  assert.equal(surveys[1][0], 'yellow-signup');
  assert.equal(surveys[1][3], ss.getSheetByName('Districts').getSheetId());
  assert.equal(surveys[1][4], ss.getSheetByName('Responses').getSheetId());
  assert.match(gs.props.ADMIN_KEY, /^[a-f0-9]{40}$/);
  // Running it again changes nothing
  gs.ctx.setupSurveyTool();
  assert.equal(ss.getSheetByName('Surveys').table().length, 2);
});

test('load returns the survey without email settings, plus recipient and saved answers', () => {
  const { gs } = setup();
  const b = gs.get({ api: 'load', d: TOKEN });
  assert.equal(b.view, 'form');
  assert.equal(b.survey.id, 'yellow-signup');
  assert.equal(b.survey.emails, undefined);
  assert.deepEqual(b.recipient, { name: 'Zach', email: 'zach@unitegps.com', organization: 'Billings Public Schools' });
  assert.equal(b.existing.role, 'Director');
  assert.deepEqual(b.existing.uses, ['Routing / Route Creator', 'Field trips']);
  assert.equal(b.existing.month, 'March');
});

test('bad and unknown tokens are invalid', () => {
  const { gs } = setup();
  assert.equal(gs.get({ api: 'load', d: 'nope' }).view, 'invalid');
  assert.equal(gs.get({ api: 'load', d: 'abcdef1234567890' }).view, 'invalid');
  assert.equal(gs.get({ api: 'load', d: '' }).view, 'invalid');
});

test('submit updates the row in place, keeps extra columns, clears hidden answers, sends emails', () => {
  const { ss, gs } = setup();
  const res = gs.post({ action: 'submit', token: TOKEN, data: goodAnswers });
  assert.deepEqual(res, { ok: true });
  const t = ss.getSheetByName('Responses').table();
  const h = t[0];
  assert.equal(t.length, 2, 'still one response row');
  const row = Object.fromEntries(h.map((k, i) => [k, t[1][i]]));
  assert.equal(row['Path'], 'A live session with our team');
  assert.equal(row['Month'], 'March');
  assert.equal(row['Dates to avoid'], '', 'self-serve-only answer cleared for a session');
  assert.equal(row['Preferred weeks'], '');
  assert.equal(row['Notes'], "'=SUM(1,2)", 'formula neutralized');
  assert.equal(row['Phone'], "'207-555-0100");
  assert.equal(row['Assigned to'], 'Zach', 'extra column untouched');
  assert.equal(row['Switch / session date'], '3/10');
  assert.equal(String(new Date(row['Submitted at']).toISOString()), '2026-12-14T20:00:00.000Z', 'first submit time kept');
  // emails
  assert.equal(gs.mail.length, 2);
  const [conf, note] = gs.mail;
  assert.equal(conf.to, 'zach@unitegps.com');
  assert.match(conf.subject, /^Your migration to yellow\. is set for March 20\d\d$/);
  assert.match(conf.body, /^Hi Zach,/);
  assert.match(conf.body, /live session in March 20\d\d/);
  assert.equal(conf.replyTo, 'support@unitegps.com');
  assert.equal(note.to, 'zach@unitegps.com');
  assert.match(note.subject, /Sign-up: Billings Public Schools \(March 20\d\d, A live session with our team\)/);
  assert.match(note.body, /Path: A live session with our team/);
  // reload reads the answers back as values
  const b = gs.get({ api: 'load', d: TOKEN });
  assert.equal(b.existing.path, 'session');
  assert.deepEqual(b.existing.uses, goodAnswers.uses);
  assert.equal(b.existing.notes, '=SUM(1,2)');
  assert.equal(b.existing.phone, '207-555-0100');
});

test('self-serve answers and June last day round-trip; weeks list with commas in options', () => {
  const { gs } = setup();
  const a = { ...goodAnswers, path: 'self', month: 'June', weeks: ['1st week', 'No preference'], avoid: 'Testing', lastDay: '2027-06-04', attendees: 'x' };
  assert.deepEqual(gs.post({ action: 'submit', token: TOKEN, data: a }), { ok: true });
  const b = gs.get({ api: 'load', d: TOKEN });
  assert.equal(b.existing.path, 'self');
  assert.deepEqual(b.existing.weeks, ['1st week', 'No preference']);
  assert.equal(b.existing.lastDay, '2027-06-04');
  assert.equal(b.existing.attendees, '', 'session-only answer cleared');
  assert.match(gs.mail[0].body, /end of your chosen week/);
});

test('submit rejects missing required answers and junk choices', () => {
  const { gs } = setup();
  const r = gs.post({ action: 'submit', token: TOKEN, data: { ...goodAnswers, role: ' ', month: 'Smarch' } });
  assert.equal(r.ok, false);
  assert.match(r.error, /Please add your role\./);
  assert.match(r.error, /Please pick a month\./);
  assert.equal(gs.mail.length, 0);
});

test('old-style post without an action still submits', () => {
  const { gs } = setup();
  assert.deepEqual(gs.post({ token: TOKEN, data: goodAnswers }), { ok: true });
});

test('closed survey: load shows closed, submit refused', () => {
  const { gs, admin } = setup();
  const s = admin('get', { id: 'yellow-signup' }).survey;
  s.status = 'closed';
  assert.equal(admin('save', { survey: s }).ok, true);
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'closed');
  assert.equal(gs.post({ action: 'submit', token: TOKEN, data: goodAnswers }).ok, false);
});

test('admin needs the key', () => {
  const { gs } = setup();
  assert.deepEqual(gs.post({ action: 'admin', key: 'wrong', op: 'list' }), { ok: false, error: 'auth' });
  assert.deepEqual(gs.post({ action: 'admin', op: 'list' }), { ok: false, error: 'auth' });
});

function setSetting(ss, k, v) {
  const sh = ss.getSheetByName('Settings');
  sh.appendRow([k, v, '']);
}

const CLIENT = '123-abc.apps.googleusercontent.com';
const claims = (over = {}) => ({
  aud: CLIENT, iss: 'https://accounts.google.com', exp: String(Math.floor(Date.now() / 1000) + 3600),
  email: 'zach@unitegps.com', email_verified: 'true', hd: 'unitegps.com', ...over,
});

test('admin config is public and has no secrets', () => {
  const { ss, gs } = setup();
  let cfg = gs.get({ api: 'adminConfig' });
  assert.deepEqual(cfg, { clientId: '', domain: 'unitegps.com', allowKey: true });
  setSetting(ss, 'GOOGLE_CLIENT_ID', CLIENT);
  cfg = gs.get({ api: 'adminConfig' });
  assert.equal(cfg.clientId, CLIENT);
  assert.equal(JSON.stringify(cfg).includes(gs.props.ADMIN_KEY), false);
});

test('Google sign-in: only a listed unitegps.com account with a valid token gets in', () => {
  const { ss, gs } = setup();
  const ask = (idToken) => gs.post({ action: 'admin', idToken, op: 'ping' });
  gs.tokeninfo.good = { status: 200, body: claims() };
  // Sign-in is off until a client ID is set.
  assert.equal(ask('good').ok, false);
  setSetting(ss, 'GOOGLE_CLIENT_ID', CLIENT);
  assert.deepEqual(ask('good'), { ok: true, who: 'zach@unitegps.com' });

  gs.tokeninfo.otherApp = { status: 200, body: claims({ aud: 'someone-else' }) };
  gs.tokeninfo.expired = { status: 200, body: claims({ exp: String(Math.floor(Date.now() / 1000) - 10) }) };
  gs.tokeninfo.gmail = { status: 200, body: claims({ email: 'zach@gmail.com', hd: undefined }) };
  gs.tokeninfo.colleague = { status: 200, body: claims({ email: 'alex@unitegps.com' }) };
  gs.tokeninfo.unverified = { status: 200, body: claims({ email_verified: 'false' }) };
  for (const t of ['otherApp', 'expired', 'gmail', 'colleague', 'unverified', 'forged']) {
    assert.deepEqual(ask(t), { ok: false, error: 'auth' }, t);
  }

  // Adding someone to ADMIN_EMAILS lets them in.
  setSetting(ss, 'ADMIN_EMAILS', 'zach@unitegps.com, Alex@unitegps.com');
  assert.equal(ask('colleague').ok, true);
});

test('Google sign-in: a good token is checked with Google once, then cached', () => {
  const { ss, gs } = setup();
  setSetting(ss, 'GOOGLE_CLIENT_ID', CLIENT);
  gs.tokeninfo.good = { status: 200, body: claims() };
  gs.post({ action: 'admin', idToken: 'good', op: 'ping' });
  gs.post({ action: 'admin', idToken: 'good', op: 'list' });
  assert.equal(gs.fetches.length, 1);
});

test('the admin key can be turned off', () => {
  const { ss, gs, key } = setup();
  assert.equal(gs.post({ action: 'admin', key, op: 'ping' }).ok, true);
  setSetting(ss, 'ALLOW_ADMIN_KEY', 'FALSE');
  assert.deepEqual(gs.post({ action: 'admin', key, op: 'ping' }), { ok: false, error: 'auth' });
  assert.equal(gs.get({ api: 'adminConfig' }).allowKey, false);
});

test('admin: create a survey, add recipients, answer it, read responses', () => {
  const { ss, gs, admin } = setup();
  const survey = {
    id: 'parent-app-feedback', title: 'Parent app feedback', status: 'open', brand: 'yellow.', heading: 'Tell us about the parent app',
    intro: 'Hi {name} at **{organization}**', orgLabel: 'District', deadline: '', countdown: false, countdownText: '', submitLabel: 'Send',
    resubmitNotice: 'Thanks again', sections: [{ id: 's1', title: 'Feedback', fields: [
      { id: 'rating', type: 'radio', label: 'How is it going?', short: 'Rating', required: true, options: [{ value: 'Great', label: 'Great' }, { value: 'Okay', label: 'Okay' }] },
      { id: 'why', type: 'textarea', label: 'Why?', showIf: { match: 'all', conds: [{ field: 'rating', op: 'is', value: 'Okay' }] } },
      { id: 'contact', type: 'email', label: 'Your email', prefill: 'email', required: true },
    ] }],
    done: { heading: 'Thanks', text: { default: 'Got it, {name}.', variants: [] }, showSummary: true, summaryFields: [], link: { enabled: false, label: '', url: '' }, footer: '' },
    emails: { confirmation: { enabled: true, toField: 'contact', subject: 'Thanks from {organization}', body: { default: 'You said {rating}.', variants: [] }, includeSummary: true, fromName: 'UniteGPS', replyTo: '' },
      notification: { enabled: false, to: '', subject: '' } },
    messages: { closed: { heading: 'Closed', text: '' }, invalid: { heading: 'Bad link', text: '' } },
  };
  assert.equal(admin('save', { survey }).ok, true);
  assert.ok(ss.getSheetByName('Parent app feedback · Recipients'));
  assert.deepEqual(ss.getSheetByName('Parent app feedback · Responses').table()[0], ['Submitted at', 'Updated at', 'Token', 'District', 'Rating', 'Why?', 'Your email']);

  const list = admin('list');
  assert.equal(list.surveys.length, 2);
  assert.equal(list.surveys[1].recipients, 0);

  let rows = admin('saveRecipients', { id: survey.id, rows: [
    { organization: 'Troup ISD', name: 'David', email: 'david@example.org' },
    { organization: 'Union Hill ISD', name: 'Adam', email: 'adam@example.org' },
    { organization: '', name: '', email: '' },
  ] }).rows;
  assert.equal(rows.length, 2);
  assert.match(rows[0].token, /^[a-f0-9]{16}$/);
  assert.equal(rows[0].link, 'https://zach04102.github.io/survey-tool/?d=' + rows[0].token);

  // Editing keeps tokens; removing a row disables its link
  const keep = rows[0].token, gone = rows[1].token;
  rows = admin('saveRecipients', { id: survey.id, rows: [{ ...rows[0], name: 'David L.' }] }).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token, keep);
  assert.equal(rows[0].name, 'David L.');
  assert.equal(gs.get({ api: 'load', d: gone }).view, 'invalid');

  const b = gs.get({ api: 'load', d: keep });
  assert.equal(b.survey.id, survey.id);
  assert.equal(b.recipient.organization, 'Troup ISD');
  assert.equal(b.existing, null);

  assert.equal(gs.post({ action: 'submit', token: keep, data: { rating: 'Great', why: 'hidden', contact: 'd@example.org' } }).ok, true);
  const mail = gs.mail.at(-1);
  assert.equal(mail.to, 'd@example.org');
  assert.equal(mail.subject, 'Thanks from Troup ISD');
  assert.match(mail.body, /^You said Great\.\n\nYour answers:\nDistrict: Troup ISD\nRating: Great\nYour email: d@example.org$/);

  const table = admin('responses', { id: survey.id }).table;
  assert.equal(table.rows.length, 1);
  assert.equal(table.rows[0][table.headers.indexOf('Why?')], '', 'hidden answer not stored');
  assert.equal(admin('recipients', { id: survey.id }).rows[0].status, 'Submitted');

  // The yellow. token still points to the yellow. survey
  assert.equal(gs.get({ api: 'load', d: TOKEN }).survey.id, 'yellow-signup');
});

test('adding a question later adds its column at the end; duplicate column names refused', () => {
  const { ss, admin } = setup();
  const s = admin('get', { id: 'yellow-signup' }).survey;
  s.sections[4].fields.push({ id: 'tablets', type: 'text', label: 'How many tablets?', short: 'Tablets' });
  assert.equal(admin('save', { survey: s }).ok, true);
  const h = ss.getSheetByName('Responses').table()[0];
  assert.equal(h.at(-1), 'Tablets');
  assert.ok(h.indexOf('Assigned to') < h.indexOf('Tablets'));
  s.sections[4].fields.push({ id: 'tablets2', type: 'text', label: 'Other', short: 'Tablets' });
  const r = admin('save', { survey: s });
  assert.equal(r.ok, false);
  assert.match(r.error, /share the Sheet column "Tablets"/);
});

test('bad survey ids are refused', () => {
  const { admin } = setup();
  const r = admin('save', { survey: { id: 'Bad Id!', sections: [] } });
  assert.equal(r.ok, false);
});

/* ---------- Sending invites and reminders ---------- */

function sendSetup({ enabled = true } = {}) {
  const t = setup();
  const { ss, gs, admin } = t;
  setSetting(ss, 'GOOGLE_CLIENT_ID', CLIENT);
  if (enabled) setSetting(ss, 'SENDING_ENABLED', 'TRUE');
  gs.tokeninfo.zach = { status: 200, body: claims({ name: 'Zach Smith' }) };
  const s = admin('get', { id: 'yellow-signup' }).survey;
  s.emails.invite = { subject: 'Form for {organization}', body: 'Hi {name},\n\n{link}\n\nThanks,\n{sender}' };
  s.emails.reminder = { subject: 'Reminder: {organization}', body: 'Hi {name}, {link}' };
  assert.equal(admin('save', { survey: s }).ok, true);
  const rows = admin('recipients', { id: 'yellow-signup' }).rows;
  admin('saveRecipients', { id: 'yellow-signup', rows: [...rows,
    { organization: 'Fort Cherry', name: 'Lindsey', email: 'lindsey@fortcherry.org' },
    { organization: 'Weld', name: 'Fred', email: 'fred@weld.org' },
    { organization: 'No Email District', name: 'Pat', email: '' }] });
  const g = (op, extra = {}) => gs.post({ action: 'admin', idToken: 'zach', op, ...extra });
  const sender = { from: 'zach@unitegps.com', fromName: 'Zach Smith', replyTo: 'zach@unitegps.com' };
  const tokensFor = (orgs) => admin('recipients', { id: 'yellow-signup' }).rows.filter((r) => orgs.includes(r.organization)).map((r) => r.token);
  return { ...t, g, sender, tokensFor };
}

test('senders lists the account and verified aliases, and whether sending is on', () => {
  const { g } = sendSetup({ enabled: false });
  const r = g('senders');
  assert.deepEqual(r.accounts.map((a) => a.email), ['zach@unitegps.com', 'success@unitegps.com']);
  assert.equal(r.me.email, 'zach@unitegps.com');
  assert.equal(r.me.name, 'Zach Smith');
  assert.equal(r.sendingEnabled, false);
});

test('sending: off switch, test first, exact count, no double sends', () => {
  const { gs, ss, g, sender, tokensFor } = sendSetup({ enabled: false });
  const both = tokensFor(['Fort Cherry', 'Weld']);
  const send = (extra = {}) => g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: both, confirm: 2, ...extra });

  // 1. Master switch off.
  assert.match(send().error, /SENDING_ENABLED/);
  setSetting(ss, 'SENDING_ENABLED', 'TRUE');

  // 2. No test yet.
  assert.equal(send().error, 'test');

  // 3. Test goes only to the signed-in admin.
  assert.equal(g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender }).ok, true);
  assert.equal(gs.gmail.length, 1);
  assert.equal(gs.gmail[0].to, 'zach@unitegps.com');
  assert.match(gs.gmail[0].subject, /^\[Test\] Form for Fort Cherry/);

  // 4. Changing the sender after the test needs a new test.
  assert.equal(send({ fromName: 'Someone else' }).error, 'test');

  // 5. Wrong count or list is refused.
  assert.equal(send({ confirm: 3 }).error, 'changed');
  assert.equal(send({ tokens: both.slice(0, 1), confirm: 1 }).error, 'changed');
  assert.equal(gs.gmail.length, 1);

  // 6. The real send: only the two with emails who haven't answered (Billings answered, one has no email).
  const r = send();
  assert.equal(r.ok, true);
  assert.equal(r.sent, 2);
  const real = gs.gmail.slice(1);
  assert.deepEqual(real.map((m) => m.to).sort(), ['fred@weld.org', 'lindsey@fortcherry.org']);
  const fc = real.find((m) => m.to === 'lindsey@fortcherry.org');
  assert.equal(fc.subject, 'Form for Fort Cherry');
  assert.match(fc.from, /^Zach Smith <zach@unitegps.com>$/);
  assert.equal(fc.replyTo, 'zach@unitegps.com');
  const link = r.rows.find((x) => x.organization === 'Fort Cherry').link;
  assert.ok(fc.body.includes(link) && fc.body.includes('Hi Lindsey') && fc.body.endsWith('Zach Smith'));
  assert.ok(r.rows.find((x) => x.organization === 'Weld').invited);

  // 7. Clicking Send again sends nothing: everyone's invited now.
  assert.equal(send().error, 'changed');
  assert.equal(gs.gmail.length, 3);

  // 8. Logged.
  const sl = ss.getSheetByName('Send log');
  const log = sl.getRange(1, 1, sl.getLastRow(), 8).getValues();
  assert.equal(log.length, 1 + 3);
  assert.deepEqual(log.slice(1).map((l) => l[2]), ['invite test', 'invite', 'invite']);
});

test('reminders go only to invited people who haven\'t answered, at most every few days', () => {
  const { gs, g, sender, tokensFor, admin } = sendSetup();
  const inv = tokensFor(['Fort Cherry', 'Weld']);
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  assert.equal(g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: inv, confirm: 2 }).sent, 2);

  // Weld answers.
  const weld = admin('recipients', { id: 'yellow-signup' }).rows.find((r) => r.organization === 'Weld');
  assert.equal(gs.post({ action: 'submit', token: weld.token, data: goodAnswers }).ok, true);

  const fc = tokensFor(['Fort Cherry']);
  const remind = () => g('send', { id: 'yellow-signup', kind: 'reminder', ...sender, tokens: fc, confirm: 1 });
  assert.equal(remind().error, 'test'); // reminders need their own test
  g('sendTest', { id: 'yellow-signup', kind: 'reminder', ...sender });
  assert.equal(remind().sent, 1);
  assert.equal(gs.gmail.at(-1).to, 'lindsey@fortcherry.org');
  assert.equal(gs.gmail.at(-1).subject, 'Reminder: Fort Cherry');
  // Not again right away.
  assert.equal(remind().error, 'changed');
});

test('sending needs Google sign-in, an open survey, an allowed From and {link}', () => {
  const { gs, g, sender, tokensFor, admin, key } = sendSetup();
  const both = tokensFor(['Fort Cherry', 'Weld']);
  assert.match(gs.post({ action: 'admin', key, op: 'sendTest', id: 'yellow-signup', kind: 'invite', ...sender }).error, /Sign in with Google/);
  assert.match(g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender, from: 'pending@unitegps.com' }).error, /can't send as/);
  assert.match(g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender, from: 'chris@unitegps.com' }).error, /can't send as/);
  // An alias works.
  assert.equal(g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender, from: 'success@unitegps.com', fromName: 'UniteGPS Customer Success' }).ok, true);
  assert.match(gs.gmail.at(-1).from, /<success@unitegps.com>$/);

  const s = admin('get', { id: 'yellow-signup' }).survey;
  s.emails.invite.body = 'Hi {name}, no link here';
  admin('save', { survey: s });
  assert.match(g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender }).error, /\{link\}/);

  s.emails.invite.body = 'Hi {name}, {link}';
  s.status = 'draft';
  admin('save', { survey: s });
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  assert.match(g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: both, confirm: 2 }).error, /Open the survey/);
});

test('a failed email is reported and that person stays un-invited', () => {
  const { gs, g, sender, tokensFor } = sendSetup();
  const both = tokensFor(['Fort Cherry', 'Weld']);
  gs.gmailFail.add('fred@weld.org');
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  const r = g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: both, confirm: 2 });
  assert.equal(r.sent, 1);
  assert.equal(r.failed.length, 1);
  assert.equal(r.rows.find((x) => x.organization === 'Weld').invited, '');
});

test('MAX_PER_SEND caps one send', () => {
  const { ss, g, sender, tokensFor } = sendSetup();
  setSetting(ss, 'MAX_PER_SEND', '1');
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  assert.match(g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: tokensFor(['Fort Cherry', 'Weld']), confirm: 2 }).error, /limited to 1/);
});

test('CCs: saved cleanly, bad ones refused, shown on the list', () => {
  const { admin } = sendSetup();
  const rows = admin('recipients', { id: 'yellow-signup' }).rows;
  const fc = rows.find((r) => r.organization === 'Fort Cherry');
  fc.cc = 'Renee Miller (Business Manager) <renee@fortcherry.org>;  tom@fortcherry.org';
  const saved = admin('saveRecipients', { id: 'yellow-signup', rows });
  assert.equal(saved.rows.find((r) => r.organization === 'Fort Cherry').cc, 'Renee Miller <renee@fortcherry.org>; tom@fortcherry.org');
  fc.cc = 'Renee Miller <not-an-email>';
  assert.match(admin('saveRecipients', { id: 'yellow-signup', rows }).error, /Check the CC for Fort Cherry/);
});

function withCcs(t) {
  const { admin } = t;
  const s = admin('get', { id: 'yellow-signup' }).survey;
  s.emails.invite = { subject: 'Form for {organization}', body: 'Hi {name},\n\n{link}\n\n{cc_line}\n\nThanks,\n{sender}' };
  s.emails.fyi = { subject: 'Heads up: {organization}', body: 'Hi {cc_name},\n\n{name} is handling the form for {organization}.\n\nThanks,\n{sender}' };
  admin('save', { survey: s });
  const rows = admin('recipients', { id: 'yellow-signup' }).rows;
  rows.find((r) => r.organization === 'Fort Cherry').cc = 'Renee Miller <renee@fortcherry.org>; Tom Samosky <tom@fortcherry.org>';
  admin('saveRecipients', { id: 'yellow-signup', rows });
  return t;
}

test('invites: each CC gets their own FYI with no link, and the invite names them', () => {
  const { gs, g, sender, tokensFor, ss } = withCcs(sendSetup());
  const both = tokensFor(['Fort Cherry', 'Weld']);
  const test = g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  assert.equal(test.fyi, true);
  assert.deepEqual(gs.gmail.map((m) => m.subject), ['[Test] Form for Fort Cherry', '[Test FYI] Heads up: Fort Cherry']);
  assert.ok(gs.gmail.every((m) => m.to === 'zach@unitegps.com'));

  const r = g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: both, confirm: 2 });
  assert.equal(r.sent, 2);
  assert.equal(r.fyiSent, 2);
  const real = gs.gmail.slice(2);
  assert.deepEqual(real.map((m) => m.to).sort(), ['fred@weld.org', 'lindsey@fortcherry.org', 'renee@fortcherry.org', 'tom@fortcherry.org']);
  const inv = real.find((m) => m.to === 'lindsey@fortcherry.org');
  assert.match(inv.body, /I've also let Renee Miller and Tom Samosky know this is coming\./);
  const weld = real.find((m) => m.to === 'fred@weld.org');
  assert.ok(!/also let/.test(weld.body) && !/\n\n\n/.test(weld.body), 'no CC line and no gap when a district has no CCs');
  const renee = real.find((m) => m.to === 'renee@fortcherry.org');
  assert.equal(renee.subject, 'Heads up: Fort Cherry');
  assert.match(renee.body, /^Hi Renee,\n\nLindsey is handling/);
  const link = r.rows.find((x) => x.organization === 'Fort Cherry').link;
  assert.ok(!real.filter((m) => /fortcherry/.test(m.to) && m.to !== 'lindsey@fortcherry.org').some((m) => m.body.includes(link) || m.body.includes('?d=')));
  assert.ok(r.rows.find((x) => x.organization === 'Fort Cherry').fyi);
  assert.equal(r.rows.find((x) => x.organization === 'Weld').fyi, '');
  const sl = ss.getSheetByName('Send log');
  assert.deepEqual(sl.getRange(2, 3, sl.getLastRow() - 1, 1).getValues().map((x) => x[0]).sort(),
    ['fyi', 'fyi', 'fyi test', 'invite', 'invite', 'invite test']);
});

test('invites with CCs need an FYI email without {link}; changing it needs a new test', () => {
  const t = withCcs(sendSetup());
  const { g, sender, tokensFor, admin } = t;
  const both = tokensFor(['Fort Cherry', 'Weld']);
  const s = admin('get', { id: 'yellow-signup' }).survey;
  s.emails.fyi.body = 'Hi {cc_name}, here: {link}';
  admin('save', { survey: s });
  assert.match(g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender }).error, /Take \{link\} out/);
  delete s.emails.fyi;
  admin('save', { survey: s });
  assert.match(g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender }).error, /Write the FYI email/);
  s.emails.fyi = { subject: 'Heads up', body: 'Hi {cc_name}' };
  admin('save', { survey: s });
  assert.equal(g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender }).ok, true);
  s.emails.fyi.body = 'Hello {cc_name}';
  admin('save', { survey: s });
  assert.equal(g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: both, confirm: 2 }).error, 'test');
});

test('a failed FYI is reported, the invite still counts, and the catch-up send gets it out', () => {
  const { gs, g, sender, tokensFor, admin } = withCcs(sendSetup());
  gs.gmailFail.add('tom@fortcherry.org');
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  const r = g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: tokensFor(['Fort Cherry', 'Weld']), confirm: 2 });
  assert.equal(r.sent, 2);
  assert.equal(r.fyiSent, 1);
  assert.deepEqual(r.failed.map((f) => [f.email, f.fyi]), [['tom@fortcherry.org', true]]);
  const fc = r.rows.find((x) => x.organization === 'Fort Cherry');
  assert.ok(fc.invited);
  assert.equal(fc.fyi, '');

  // Catch-up: FYIs for invited districts whose FYIs didn't all go out (or whose CCs were added later).
  gs.gmailFail.clear();
  const fyiSend = () => g('send', { id: 'yellow-signup', kind: 'fyi', ...sender, tokens: [fc.token], confirm: 1 });
  assert.equal(fyiSend().error, 'test');
  g('sendTest', { id: 'yellow-signup', kind: 'fyi', ...sender });
  assert.match(gs.gmail.at(-1).subject, /^\[Test FYI\]/);
  const before = gs.gmail.length;
  const again = fyiSend();
  assert.equal(again.fyiSent, 2);
  assert.ok(again.rows.find((x) => x.organization === 'Fort Cherry').fyi);
  assert.equal(gs.gmail.length, before + 2);
  assert.equal(fyiSend().error, 'changed'); // nothing left to send
  admin('recipients', { id: 'yellow-signup' });
});

test('MAX_PER_SEND counts the FYIs too', () => {
  const { ss, g, sender, tokensFor } = withCcs(sendSetup());
  setSetting(ss, 'MAX_PER_SEND', '3');
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  assert.match(g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: tokensFor(['Fort Cherry', 'Weld']), confirm: 2 }).error, /4 emails counting the FYIs/);
});

test('changing PAGE_URL moves every link, shown and emailed, with no re-save', () => {
  const { ss, admin, g, gs, sender, tokensFor } = sendSetup();
  setSetting(ss, 'PAGE_URL', 'https://signup.example.org/');
  const rows = admin('recipients', { id: 'yellow-signup' }).rows;
  assert.ok(rows.filter((r) => r.token).every((r) => r.link === 'https://signup.example.org/?d=' + r.token));
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  const r = g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: tokensFor(['Fort Cherry', 'Weld']), confirm: 2 });
  assert.equal(r.sent, 2);
  assert.ok(gs.gmail.slice(-2).every((m) => m.body.includes('https://signup.example.org/?d=') && !m.body.includes('github.io')));
});

test('one call loads a whole admin screen, and saves show up right away despite the cache', () => {
  const { admin } = setup();
  const p = admin('page', { id: 'yellow-signup', parts: ['survey', 'recipients', 'list'] });
  assert.equal(p.ok, true);
  assert.equal(p.survey.id, 'yellow-signup');
  assert.equal(p.rows[0].organization, 'Billings Public Schools');
  assert.ok(p.surveys.length >= 1 && p.sheetUrl && p.pageUrl);
  assert.equal(p.table, undefined);

  const s = p.survey; s.title = 'Renamed';
  const saved = admin('save', { survey: s });
  assert.equal(saved.surveys.find((x) => x.id === 'yellow-signup').title, 'Renamed');
  assert.equal(admin('page', { id: 'yellow-signup', parts: ['survey'] }).survey.title, 'Renamed');
  const r = admin('saveRecipients', { id: 'yellow-signup', rows: [...p.rows, { organization: 'Weld', name: 'Fred', email: 'fred@weld.org' }] });
  assert.equal(r.surveys.find((x) => x.id === 'yellow-signup').recipients, 2);
});

/* ---------- Link-open tracking ---------- */

const TRACK = ['First opened at', 'Last opened at', 'Visits', 'Started at'];
/** The Billings row of the Districts tab, by header. */
function billings(ss) {
  const t = ss.getSheetByName('Districts').table();
  return Object.fromEntries(t[0].map((k, i) => [k, t[1][i] ?? '']));
}
function setCell(ss, header, value, row = 2) {
  const sh = ss.getSheetByName('Districts');
  sh.set(row, sh.table()[0].indexOf(header) + 1, value);
}
const minutesAgo = (m) => new Date(Date.now() - m * 60000);

test('setup adds the tracking columns to existing lists, and new surveys get them', () => {
  const { ss, admin } = setup();
  const head = ss.getSheetByName('Districts').table()[0];
  assert.deepEqual(head.slice(-4), TRACK);
  assert.deepEqual(billings(ss)['Visits'], '');
  assert.equal(admin('save', { survey: { id: 'new-one', title: 'New one', status: 'open', sections: [] } }).ok, true);
  assert.deepEqual(ss.getSheetByName('New one · Recipients').table()[0].slice(-4), TRACK);
});

test('load records first opened, last opened and visits; a new visit only after 30 minutes', () => {
  const { ss, gs } = setup();
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'form');
  let b = billings(ss);
  assert.ok(b['First opened at'] instanceof Date && b['Last opened at'] instanceof Date);
  assert.ok(Date.now() - b['First opened at'].getTime() < 5000);
  assert.equal(b['Visits'], 1);
  assert.equal(b['Started at'], '');

  // Reloading 10 minutes later is the same visit: nothing changes.
  const first = minutesAgo(10);
  setCell(ss, 'First opened at', first); setCell(ss, 'Last opened at', first);
  gs.get({ api: 'load', d: TOKEN });
  b = billings(ss);
  assert.equal(b['Visits'], 1);
  assert.equal(b['Last opened at'].getTime(), first.getTime());

  // 31 minutes after the last one, it's a new visit. First opened never moves.
  const earlier = minutesAgo(31);
  setCell(ss, 'First opened at', earlier); setCell(ss, 'Last opened at', earlier);
  gs.get({ api: 'load', d: TOKEN });
  b = billings(ss);
  assert.equal(b['Visits'], 2);
  assert.equal(b['First opened at'].getTime(), earlier.getTime());
  assert.ok(Date.now() - b['Last opened at'].getTime() < 5000);

  // The times are compared as real dates: text in the cell counts as "never opened" instead of breaking.
  setCell(ss, 'Last opened at', 'yesterday-ish');
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'form');
  assert.equal(billings(ss)['Visits'], 3);
});

test('a preview, a closed survey and an invalid token record nothing', () => {
  const { ss, gs, admin } = setup();
  const before = JSON.stringify(ss.getSheetByName('Districts').table());
  assert.equal(gs.get({ api: 'load', d: TOKEN, preview: '1' }).view, 'form');
  assert.equal(gs.get({ api: 'load', d: 'abcdef1234567890' }).view, 'invalid');
  const s = admin('get', { id: 'yellow-signup' }).survey;
  s.status = 'closed';
  admin('save', { survey: s });
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'closed');
  assert.deepEqual(gs.post({ action: 'started', token: TOKEN }), { ok: true });
  assert.equal(JSON.stringify(ss.getSheetByName('Districts').table()), before);
});

test('missing tracking columns never break the load', () => {
  const { ss, gs } = setup();
  setCell(ss, 'Visits', '', 1); // one header gone: skip quietly
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'form');
  assert.equal(billings(ss)['First opened at'], '');
  TRACK.filter((h) => h !== 'Visits').forEach((h) => setCell(ss, h, '', 1)); // all gone
  const b = gs.get({ api: 'load', d: TOKEN });
  assert.equal(b.view, 'form');
  assert.equal(b.existing.role, 'Director');
  assert.deepEqual(gs.post({ action: 'started', token: TOKEN }), { ok: true });
  assert.equal(ss.getSheetByName('Districts').table()[0].length, 7);
});

test('a failure while recording the open still loads the form', () => {
  const { ss, gs } = setup();
  ss.getSheetByName('Districts').maxCols = 8; // the write to Last opened at / Visits now fails
  const b = gs.get({ api: 'load', d: TOKEN });
  assert.equal(b.view, 'form');
  assert.equal(b.recipient.organization, 'Billings Public Schools');
});

test('tracking writes only its own cells, even with another column in between', () => {
  const { ss, gs } = setup();
  const sh = ss.getSheetByName('Districts');
  const at = sh.table()[0].indexOf('Visits') + 1;
  // Someone drags their own column between Last opened at and Visits.
  sh.set(1, at, 'My notes'); sh.set(2, at, 'keep me');
  sh.set(1, at + 1, 'Visits'); sh.set(1, at + 2, 'Started at');
  gs.get({ api: 'load', d: TOKEN });
  gs.post({ action: 'started', token: TOKEN });
  const b = billings(ss);
  assert.equal(b['My notes'], 'keep me');
  assert.equal(b['Visits'], 1);
  assert.ok(b['First opened at'] instanceof Date && b['Last opened at'] instanceof Date && b['Started at'] instanceof Date);
});

test('started is set once, ignores previews and never submits', () => {
  const { ss, gs } = setup();
  const responses = JSON.stringify(ss.getSheetByName('Responses').table());
  assert.deepEqual(gs.post({ action: 'started', token: TOKEN, preview: true }), { ok: true });
  assert.deepEqual(gs.post({ action: 'started', token: TOKEN, preview: '1' }), { ok: true });
  assert.equal(billings(ss)['Started at'], '');

  // Extra fields (even answers) are ignored: this never saves a response or sends email.
  assert.deepEqual(gs.post({ action: 'started', token: TOKEN, preview: false, data: goodAnswers }), { ok: true });
  assert.ok(billings(ss)['Started at'] instanceof Date);
  const when = minutesAgo(90);
  setCell(ss, 'Started at', when);
  assert.deepEqual(gs.post({ action: 'started', token: TOKEN }), { ok: true });
  assert.equal(billings(ss)['Started at'].getTime(), when.getTime(), 'set once');

  assert.deepEqual(gs.post({ action: 'started', token: 'nope' }), { ok: true });
  assert.deepEqual(gs.post({ action: 'started' }), { ok: true });
  assert.equal(JSON.stringify(ss.getSheetByName('Responses').table()), responses);
  assert.equal(gs.mail.length, 0);
  assert.equal(billings(ss)['Visits'], '', 'started alone never counts a visit');
});

test('recipients: the four tracking values are returned, and saving the list keeps them', () => {
  const { ss, gs, admin } = setup();
  gs.get({ api: 'load', d: TOKEN });
  gs.post({ action: 'started', token: TOKEN });
  const rows = admin('recipients', { id: 'yellow-signup' }).rows;
  const r = rows[0];
  assert.match(r.firstOpened, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(r.lastOpened, r.firstOpened);
  assert.equal(r.visits, '1');
  assert.match(r.started, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  const before = billings(ss);
  // The page only sends these fields back; the tracking columns must survive.
  const saved = admin('saveRecipients', { id: 'yellow-signup', rows: [
    { token: r.token, organization: r.organization, name: 'Zach S.', email: r.email, cc: '' },
    { organization: 'Weld', name: 'Fred', email: 'fred@weld.org' }] }).rows;
  assert.equal(saved[0].name, 'Zach S.');
  assert.deepEqual([saved[0].firstOpened, saved[0].lastOpened, saved[0].visits, saved[0].started], [r.firstOpened, r.lastOpened, '1', r.started]);
  assert.deepEqual([saved[1].firstOpened, saved[1].lastOpened, saved[1].visits, saved[1].started], ['', '', '', '']);
  const after = billings(ss);
  TRACK.forEach((h) => assert.deepEqual(after[h], before[h], h));
  assert.ok(after['First opened at'] instanceof Date, 'still a real date, not text');
});

test('columns are added even when the tab\'s grid is full', () => {
  const ss = legacySheet();
  const d = ss.getSheetByName('Districts');
  d.maxCols = 7;
  const gs = load(ss);
  gs.ctx.setupSurveyTool();
  assert.deepEqual(d.table()[0].slice(-4), TRACK);
  assert.equal(d.getMaxColumns(), 11);
  // A list that never had setup run still gets every column when it's saved.
  TRACK.forEach((h) => d.set(1, d.table()[0].indexOf(h) + 1, ''));
  d.maxCols = 7;
  const key = gs.props.ADMIN_KEY;
  const rows = gs.post({ action: 'admin', key, op: 'recipients', id: 'yellow-signup' }).rows;
  const r = gs.post({ action: 'admin', key, op: 'saveRecipients', id: 'yellow-signup', rows });
  assert.equal(r.ok, true);
  assert.deepEqual(d.table()[0].slice(-4), TRACK);
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'form');
  assert.equal(billings(ss)['Visits'], 1);
});

test('test emails carry the preview flag; real invites and reminders don\'t', () => {
  const { gs, g, sender, tokensFor, admin } = withCcs(sendSetup());
  const rows = admin('recipients', { id: 'yellow-signup' }).rows;
  const fcLink = rows.find((r) => r.organization === 'Fort Cherry').link;
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  const [test, testFyi] = gs.gmail;
  assert.ok(test.body.includes(fcLink + '&preview=1'), 'the test uses a real link, marked as a preview');
  assert.ok(!testFyi.body.includes('?d=') && !testFyi.body.includes('preview'), 'FYIs have no link');

  const both = tokensFor(['Fort Cherry', 'Weld']);
  assert.equal(g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: both, confirm: 2 }).sent, 2);
  const real = gs.gmail.slice(2);
  assert.equal(real.length, 4);
  assert.ok(real.every((m) => !m.body.includes('preview')));
  assert.ok(real.find((m) => m.to === 'lindsey@fortcherry.org').body.includes(fcLink + '\n'));

  g('sendTest', { id: 'yellow-signup', kind: 'reminder', ...sender });
  assert.match(gs.gmail.at(-1).body, /\?d=[a-f0-9]{16}&preview=1/);
  assert.equal(g('send', { id: 'yellow-signup', kind: 'reminder', ...sender, tokens: both, confirm: 2 }).sent, 2);
  assert.ok(gs.gmail.slice(-2).every((m) => m.body.includes('?d=') && !m.body.includes('preview')));
});

/* ---------- Rating question (1 to 5) ---------- */

/** Values made inside Code.gs belong to its own sandbox; this copies them so deepEqual can compare them. */
const plain = (v) => JSON.parse(JSON.stringify(v));

/** A small check-in survey: a required rating, a "why?" shown once it's answered, and a rating behind a rule. */
function checkIn(over = {}) {
  return {
    id: 'check-in', title: 'Check-in', status: 'open', brand: 'UniteGPS', heading: 'How are we doing?', intro: 'Hi {name}', orgLabel: 'District',
    deadline: '', countdown: false, countdownText: '', submitLabel: 'Send', resubmitNotice: '',
    sections: [{ id: 's1', title: 'Your check-in', fields: [
      { id: 'score', type: 'rating', label: 'How happy are you?', short: 'Score', required: true, minLabel: 'Not happy', maxLabel: 'Very happy', lowAt: 3 },
      { id: 'why', type: 'textarea', label: 'Why?', short: 'Why', showIf: { match: 'all', conds: [{ field: 'score', op: 'answered' }] } },
      { id: 'support', type: 'rating', label: 'And our support?', short: 'Support', showIf: { match: 'all', conds: [{ field: 'score', op: 'is', value: '5' }] } },
    ] }],
    done: { heading: 'Thanks', text: { default: 'You said {score}.', variants: [] }, showSummary: true, summaryFields: [], link: { enabled: false, label: '', url: '' }, footer: '' },
    emails: { confirmation: { enabled: false, toField: '', subject: '', body: { default: '', variants: [] }, includeSummary: true, fromName: '', replyTo: '' },
      notification: { enabled: true, to: 'team@unitegps.com', subject: 'Check-in: {organization} ({score})' } },
    messages: { closed: { heading: 'Closed', text: '' }, invalid: { heading: 'Bad link', text: '' } },
    ...over,
  };
}

/** Saves the check-in survey with one recipient per organization name; returns their rows. */
function checkInSetup(t, orgs = ['Sample District'], over = {}) {
  const survey = checkIn(over);
  assert.equal(t.admin('save', { survey }).ok, true);
  const saved = t.admin('saveRecipients', { id: survey.id, rows: orgs.map((o, i) => ({ organization: o, name: 'Person ' + (i + 1), email: `person${i + 1}@example.org` })) });
  assert.equal(saved.ok, true, saved.error);
  return { survey, rows: saved.rows, tab: (kind) => t.ss.getSheetByName('Check-in · ' + kind) };
}

test('rating: saved as a real number, read back as "1" to "5", and shown as "4 out of 5"', () => {
  const t = setup();
  const { gs, admin } = t;
  const { rows, tab } = checkInSetup(t);
  const token = rows[0].token;
  assert.deepEqual(gs.post({ action: 'submit', token, data: { score: '4', why: 'Good support' } }), { ok: true });
  const table = tab('Responses').table();
  const cell = table[1][table[0].indexOf('Score')];
  assert.equal(cell, 4);
  assert.equal(typeof cell, 'number', 'a number, not the text \'4');
  assert.equal(gs.get({ api: 'load', d: token }).existing.score, '4');
  // The team email's subject and list of answers both read "4 out of 5".
  const note = gs.mail.at(-1);
  assert.equal(note.subject, 'Check-in: Sample District (4 out of 5)');
  assert.match(note.body, /Score: 4 out of 5/);
  assert.equal(admin('responses', { id: 'check-in' }).table.rows[0][table[0].indexOf('Score')], '4');
  // A number sent by an older page is accepted too, and answering again replaces the score.
  assert.deepEqual(gs.post({ action: 'submit', token, data: { score: 2 } }), { ok: true });
  assert.equal(tab('Responses').table()[1][table[0].indexOf('Score')], 2);
  assert.equal(gs.get({ api: 'load', d: token }).existing.score, '2');
});

test('rating: 0, 6, 3.5 and "abc" are refused when required', () => {
  const t = setup();
  const { rows, tab } = checkInSetup(t);
  for (const bad of [0, 6, 3.5, 'abc', '0', '6', '3.5', '', ['4'], null]) {
    const r = t.gs.post({ action: 'submit', token: rows[0].token, data: { score: bad } });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.error, /Please pick a score\./);
  }
  assert.equal(tab('Responses').table().length, 1, 'nothing was saved');
  assert.equal(t.gs.mail.length, 0);
});

test('rating: low scores, and a rating hidden by a rule is never low or saved', () => {
  const t = setup();
  const { survey, rows, tab } = checkInSetup(t);
  const c = t.gs.ctx;
  const [score, , support] = survey.sections[0].fields;
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => c.isLowScore(score, String(n))), [true, true, true, false, false]);
  assert.equal(c.isLowScore({ ...score, lowAt: 1 }, '2'), false);
  assert.equal(c.isLowScore({ ...score, lowAt: 4 }, '4'), true);
  assert.equal(c.isLowScore({ ...score, lowAt: 9 }, '3'), true, 'a bad lowAt falls back to 3');
  assert.equal(c.isLowScore(score, ''), false);
  assert.equal(c.isLowScore({ ...score, type: 'radio' }, '1'), false);
  // "support" only shows after a 5. With a 2 it is hidden, so its 1 doesn't count and isn't saved.
  assert.deepEqual(plain(c.lowScores(survey, { score: '2', support: '1' })).map((x) => x.field.id), ['score']);
  assert.deepEqual(plain(c.lowScores(survey, { score: '5', support: '1' })).map((x) => [x.field.id, x.value]), [['support', '1']]);
  assert.deepEqual(plain(c.lowScores(survey, { score: '5', support: '5' })), []);
  assert.equal(support.type, 'rating');
  t.gs.post({ action: 'submit', token: rows[0].token, data: { score: '2', support: '1' } });
  const table = tab('Responses').table();
  assert.equal(table[1][table[0].indexOf('Support')], '');
  // The choices helper gives a rating its 1 to 5 with nothing stored on the field.
  assert.deepEqual(plain(c.fieldChoices(score)).map((o) => o.value), ['1', '2', '3', '4', '5']);
  assert.equal(score.options, undefined);
  assert.deepEqual(plain(c.fieldChoices({ type: 'radio', options: [{ value: 'A', label: 'A' }] })).map((o) => o.value), ['A']);
});

test('rating: average and low count for a few scores, none, and blanks', () => {
  const { gs } = setup();
  const f = { id: 'score', type: 'rating', label: 'Score', lowAt: 3 };
  const stats = (v) => { const s = gs.ctx.ratingStats(f, v); return [s.count, s.low, s.average, s.text]; };
  assert.deepEqual(stats(['5', '4', '4', '2', '5']), [5, 1, 4, '4.0']);
  assert.deepEqual(stats(['5', '4', '4']), [3, 0, 4.3, '4.3']);
  assert.deepEqual(stats(['2']), [1, 1, 2, '2.0']);
  assert.deepEqual(stats([]), [0, 0, null, ''], 'no scores: no average, never 0 or NaN');
  assert.deepEqual(stats(['', ' ', null, undefined, 'abc', '0', '6']), [0, 0, null, '']);
  assert.deepEqual(stats(['', '3', '', '5', 4]), [3, 1, 4, '4.0'], 'blanks are left out of the average');
  assert.deepEqual(stats(['1', '2', '3', '4']).slice(0, 2), [4, 3]);
  const low1 = gs.ctx.ratingStats({ ...f, lowAt: 1 }, ['1', '2', '3']);
  assert.equal(low1.low, 1);
});

/* ---------- Customer owners ---------- */

const SAM = ['Sam Owner', 'owner@unitegps.com', 'https://example.org/book'];
const PAT = ['Pat Second', 'second@unitegps.com', 'https://example.org/pat'];
function addOwners(ss, ...people) {
  people.forEach((p) => ss.getSheetByName('Owners').appendRow(p));
}
/** The Customers tab as { customer name: { header: value } }. */
function customers(ss) {
  const t = ss.getSheetByName('Customers').table();
  return Object.fromEntries(t.slice(1).map((r) => [r[0], Object.fromEntries(t[0].map((h, i) => [h, r[i] ?? '']))]));
}
const INVITE = { subject: 'Checking in with {organization}', body: 'Hi {name},\n\n{link}\n\nBook a call: {booking_link}\n\nThanks,\n{owner}' };
const REMINDER = { subject: 'Following up with {organization}', body: 'Hi {name}, {link}\n\nThanks,\n{owner}' };
/** The check-in survey with owner emails, four customers, and Sam and Pat in the Owners tab. */
function ownerSetup(over = {}) {
  const t = sendSetup();
  addOwners(t.ss, SAM, PAT);
  const base = checkIn();
  const c = checkInSetup(t, ['Sample District', 'Second District', 'Third District', 'Fourth District'],
    { emails: { ...base.emails, invite: INVITE, reminder: REMINDER }, ...over });
  const save = (rows) => t.admin('saveRecipients', { id: 'check-in', rows });
  const row = (org, rows) => (rows || t.admin('recipients', { id: 'check-in' }).rows).find((r) => r.organization === org);
  return { ...t, ...c, save, row };
}

test('setup makes the Owners and Customers tabs', () => {
  const { ss, gs } = setup();
  assert.deepEqual(ss.getSheetByName('Owners').table(), [['Name', 'Email', 'Booking link']]);
  assert.deepEqual(ss.getSheetByName('Customers').table(), [['Customer', 'Owner', 'On hold', 'Hold reason', 'Held by', 'Held at']]);
  addOwners(ss, SAM);
  gs.ctx.setupSurveyTool();
  assert.equal(ss.getSheetByName('Owners').table().length, 2, 'running it again keeps what was typed in');
});

test('owners: picking one updates Customers, applies in every survey, and ignores capitals and spacing', () => {
  const t = ownerSetup();
  const { ss, admin, rows, save, row } = t;
  rows[0].owner = 'Sam Owner';
  const saved = save(rows);
  assert.equal(saved.ok, true, saved.error);
  const r = row('Sample District', saved.rows);
  assert.deepEqual([r.owner, r.ownerOk, r.ownerEmail, r.bookingLink, r.ownerNote], ['Sam Owner', true, 'owner@unitegps.com', 'https://example.org/book', '']);
  assert.deepEqual([row('Second District', saved.rows).owner, row('Second District', saved.rows).ownerOk], ['', false]);
  assert.equal(customers(ss)['Sample District'].Owner, 'Sam Owner');
  assert.equal(Object.keys(customers(ss)).length, 1, 'only the customer whose owner changed is written');

  // The same customer in another survey, typed with different capitals and extra spaces, has the same owner.
  const yellow = admin('recipients', { id: 'yellow-signup' }).rows;
  const more = admin('saveRecipients', { id: 'yellow-signup', rows: [...yellow, { organization: '  sample   DISTRICT ', name: 'Other', email: 'other@example.org' }] });
  assert.equal(more.rows.at(-1).owner, 'Sam Owner');
  assert.equal(Object.keys(customers(ss)).length, 1, 'saving a list that sends no owner change writes nothing');

  // The page data lists the team and each customer's owner for the dropdown.
  const page = admin('page', { id: 'check-in', parts: ['recipients'] });
  assert.deepEqual(page.owners.map((o) => [o.name, o.ok, o.note]), [['Sam Owner', true, ''], ['Pat Second', true, '']]);
  assert.deepEqual(page.customerOwners, { 'sample district': 'Sam Owner' });

  // "No owner" clears it; saving again without a change leaves the tab alone.
  const again = admin('recipients', { id: 'check-in' }).rows;
  again[0].owner = '';
  assert.equal(row('Sample District', save(again).rows).owner, '');
  assert.equal(customers(ss)['Sample District'].Owner, '');
  const before = JSON.stringify(ss.getSheetByName('Customers').table());
  save(admin('recipients', { id: 'check-in' }).rows);
  assert.equal(JSON.stringify(ss.getSheetByName('Customers').table()), before);
});

test('owners: a name that isn\'t in Owners, two owners for one customer, and an owner with no organization are refused', () => {
  const { ss, rows, save, tab } = ownerSetup();
  const list = JSON.stringify(tab('Recipients').table());
  rows[0].owner = 'Nobody Here';
  assert.match(save(rows).error, /"Nobody Here" isn't in the Owners tab/);
  rows[0].owner = 'Sam Owner';
  const twice = [...rows, { organization: 'sample district', name: 'Second contact', email: 'two@example.org', owner: 'Pat Second' }];
  assert.match(save(twice).error, /"sample district" is on the list with two different owners/);
  assert.match(save([...rows, { organization: '', name: 'Loose', email: 'loose@example.org', owner: 'Sam Owner' }]).error, /Add an organization name for Loose/);
  assert.equal(JSON.stringify(tab('Recipients').table()), list, 'a refused save changes nothing');
  assert.equal(ss.getSheetByName('Customers').table().length, 1);
  // Two rows for one customer with the same owner are fine, and the tab's own spelling of the name is saved.
  twice.at(-1).owner = ' sam  owner ';
  assert.equal(save(twice).ok, true);
  assert.equal(customers(ss)['Sample District'].Owner, 'Sam Owner');
});

test('owners: an email outside ADMIN_DOMAIN and a booking link that isn\'t https are ignored', () => {
  const t = ownerSetup();
  const { ss, rows, save, row, gs } = t;
  addOwners(ss, ['Out Sider', 'outsider@example.org', 'https://example.org/out'], ['No Link', 'nolink@unitegps.com', 'http://example.org/plain'], ['No Mail', '', 'https://example.org/x']);
  rows[0].owner = 'Out Sider'; rows[1].owner = 'No Link'; rows[2].owner = 'No Mail';
  const saved = save(rows).rows;
  const a = row('Sample District', saved), b = row('Second District', saved), c = row('Third District', saved);
  assert.deepEqual([a.owner, a.ownerOk, a.ownerEmail, a.bookingLink], ['Out Sider', false, '', '']);
  assert.match(a.ownerNote, /must end in @unitegps\.com/);
  assert.deepEqual([b.owner, b.ownerOk, b.ownerEmail, b.bookingLink, b.ownerNote], ['No Link', true, 'nolink@unitegps.com', '', 'No booking link']);
  assert.equal(c.ownerOk, false);
  // A name typed straight into the Customers tab that isn't in Owners shows why it can't be used.
  ss.getSheetByName('Customers').appendRow(['Fourth District', 'Typed By Hand']);
  const d = row('Fourth District');
  assert.deepEqual([d.owner, d.ownerOk, d.ownerNote], ['Typed By Hand', false, 'Not in the Owners tab']);
  // None of them can fill in the invite, so all four are skipped, each with the reason.
  const plan = plain(gs.ctx.sendPlan_(gs.ctx.requireSurvey_('check-in'), 'invite'));
  assert.deepEqual(plan.go, []);
  assert.deepEqual(Object.fromEntries(plan.skip.map((r) => [r.organization, r.why])), {
    'Sample District': 'No owner yet', 'Second District': 'No booking link for No Link', 'Third District': 'No owner yet', 'Fourth District': 'No owner yet' });
  // The reminder only uses {owner}, so a missing booking link doesn't matter there (the row just isn't invited yet).
  assert.equal(plain(gs.ctx.sendPlan_(gs.ctx.requireSurvey_('check-in'), 'reminder')).skip.find((r) => r.organization === 'Second District').why, 'Not invited yet');
});

test('owners: {owner} and {booking_link} are filled per row in one send, and replies go to each row\'s owner', () => {
  const t = ownerSetup();
  const { ss, gs, g, sender, rows, save } = t;
  addOwners(ss, ['No Link', 'nolink@unitegps.com', '']);
  rows[0].owner = 'Sam Owner'; rows[1].owner = 'Pat Second'; rows[3].owner = 'No Link';
  const saved = save(rows).rows;
  const tokens = saved.slice(0, 2).map((r) => r.token);
  const body = { id: 'check-in', kind: 'invite', ...sender, replyOwners: true };
  // The test email uses the sample row's owner: sign-off, booking link and reply-to.
  assert.equal(g('sendTest', body).ok, true);
  const testMail = gs.gmail.at(-1);
  assert.equal(testMail.to, 'zach@unitegps.com');
  assert.equal(testMail.replyTo, 'owner@unitegps.com');
  assert.ok(testMail.body.includes('Book a call: https://example.org/book') && testMail.body.endsWith('Thanks,\nSam Owner'));
  // Third District has no owner and Fourth's owner has no booking link, so only two go out.
  assert.equal(g('send', { ...body, tokens: saved.map((r) => r.token), confirm: 4 }).error, 'changed');
  const r = g('send', { ...body, tokens, confirm: 2 });
  assert.equal(r.ok, true, r.message || r.error);
  assert.equal(r.sent, 2);
  const [one, two] = gs.gmail.slice(-2);
  assert.deepEqual([one.to, one.replyTo, two.to, two.replyTo], ['person1@example.org', 'owner@unitegps.com', 'person2@example.org', 'second@unitegps.com']);
  assert.ok(one.body.includes('https://example.org/book') && one.body.endsWith('Thanks,\nSam Owner'));
  assert.ok(two.body.includes('https://example.org/pat') && two.body.endsWith('Thanks,\nPat Second'));
  assert.match(one.from, /^Zach Smith <zach@unitegps.com>$/, 'the From address and name stay as they are');
  const plan = plain(gs.ctx.sendPlan_(gs.ctx.requireSurvey_('check-in'), 'invite'));
  assert.deepEqual(Object.fromEntries(plan.skip.map((x) => [x.organization, x.why])), {
    'Sample District': 'Already invited', 'Second District': 'Already invited', 'Third District': 'No owner yet', 'Fourth District': 'No booking link for No Link' });
});

test('owners: replies fall back to the reply-to address for rows with no owner, and FYIs follow the same rule', () => {
  const t = ownerSetup({ emails: { ...checkIn().emails, invite: { subject: 'Hello {organization}', body: 'Hi {name}, {link}' }, fyi: { subject: 'FYI {organization}', body: 'Hi {cc_name}, from {owner}' } } });
  const { gs, g, sender, rows, save } = t;
  rows[0].owner = 'Sam Owner'; rows[0].cc = 'Casey <casey@example.org>';
  rows[1].cc = 'Robin <robin@example.org>';
  const saved = save(rows).rows;
  const body = { id: 'check-in', kind: 'invite', ...sender, replyTo: 'success@unitegps.com', replyOwners: true };
  assert.equal(g('sendTest', body).ok, true);
  // Second District has CCs but no owner, and the FYI uses {owner}: it is skipped. Third and Fourth have no CCs.
  const plan = plain(gs.ctx.sendPlan_(gs.ctx.requireSurvey_('check-in'), 'invite'));
  assert.deepEqual(plan.skip.map((x) => [x.organization, x.why]), [['Second District', 'No owner yet']]);
  const tokens = saved.filter((x) => x.organization !== 'Second District').map((x) => x.token);
  const r = g('send', { ...body, tokens, confirm: 3 });
  assert.equal(r.ok, true, r.message || r.error);
  const sent = Object.fromEntries(gs.gmail.slice(-4).map((m) => [m.to, m]));
  assert.equal(sent['person1@example.org'].replyTo, 'owner@unitegps.com');
  assert.equal(sent['casey@example.org'].replyTo, 'owner@unitegps.com');
  assert.equal(sent['casey@example.org'].body, 'Hi Casey, from Sam Owner');
  assert.equal(sent['person3@example.org'].replyTo, 'success@unitegps.com');
  assert.equal(sent['person4@example.org'].replyTo, 'success@unitegps.com');
});

test('owners: changing the Owners tab after a test needs a new test', () => {
  const { ss, g, sender, rows, save } = ownerSetup();
  rows[0].owner = 'Sam Owner';
  const tokens = [save(rows).rows[0].token];
  // Even with replies not going to owners, this email uses {owner}, so the tab is part of the fingerprint.
  for (const replyOwners of [true, false]) {
    const body = { id: 'check-in', kind: 'invite', ...sender, ...(replyOwners ? { replyOwners } : {}) };
    assert.equal(g('sendTest', body).ok, true);
    ss.getSheetByName('Owners').set(2, 3, 'https://example.org/book-' + replyOwners);
    assert.equal(g('send', { ...body, tokens, confirm: 1 }).error, 'test');
    assert.equal(g('sendTest', body).ok, true);
    // Turning the replies setting on or off after the test also needs a new one.
    assert.equal(g('send', { ...body, replyOwners: !replyOwners, tokens, confirm: 1 }).error, 'test');
  }
  const ok = g('send', { id: 'check-in', kind: 'invite', ...sender, tokens, confirm: 1 });
  assert.equal(ok.sent, 1);
});

test('owners: a plain send with no owner features behaves as before', () => {
  const { ss, gs, g, sender, tokensFor, admin } = sendSetup();
  addOwners(ss, SAM);
  const rows = admin('recipients', { id: 'yellow-signup' }).rows;
  rows.find((r) => r.organization === 'Fort Cherry').owner = 'Sam Owner';
  assert.equal(admin('saveRecipients', { id: 'yellow-signup', rows }).ok, true);
  const both = tokensFor(['Fort Cherry', 'Weld']);
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  // The email doesn't use the owner and replies aren't going to owners: an Owners change needs no new test.
  addOwners(ss, PAT);
  ss.getSheetByName('Owners').set(2, 3, 'https://example.org/changed');
  const r = g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: both, confirm: 2 });
  assert.equal(r.sent, 2);
  assert.ok(gs.gmail.slice(-2).every((m) => m.replyTo === 'zach@unitegps.com'), 'replies go where they always did, owner or not');
  // The fingerprint is exactly what it was before owners existed.
  const sig = gs.ctx.sendSig_({ subject: 's', body: 'b {link}' }, { from: 'f', name: 'n', replyTo: 'r', replyOwners: false }, null);
  const old = Buffer.from(createHash('sha256').update(JSON.stringify(['s', 'b {link}', 'f', 'n', 'r'])).digest()).toString('base64');
  assert.equal(sig, old);
});

test('owners: the page gets the owner\'s name and booking link only when the survey uses them, never the email', () => {
  const base = checkIn();
  const t = ownerSetup({ done: { ...base.done, text: { default: 'Thanks. {owner} will follow up.', variants: [] }, link: { enabled: true, label: 'Book a call', url: '{booking_link}' } } });
  const { ss, gs, rows, save, admin } = t;
  rows[0].owner = 'Sam Owner';
  const saved = save(rows).rows;
  const b = gs.get({ api: 'load', d: saved[0].token });
  assert.deepEqual(b.recipient, { name: 'Person 1', email: 'person1@example.org', organization: 'Sample District', owner: 'Sam Owner', bookingLink: 'https://example.org/book' });
  assert.equal(JSON.stringify(b).includes('owner@unitegps.com'), false, 'the owner\'s email never reaches the page');
  assert.equal(b.survey.emails, undefined);
  // A customer with no owner gets nothing extra.
  assert.deepEqual(gs.get({ api: 'load', d: saved[1].token }).recipient, { name: 'Person 2', email: 'person2@example.org', organization: 'Second District' });
  // A survey that doesn't use them gets nothing extra either, even when the customer has an owner.
  const yellow = admin('recipients', { id: 'yellow-signup' }).rows;
  yellow[0].owner = 'Sam Owner';
  assert.equal(admin('saveRecipients', { id: 'yellow-signup', rows: yellow }).ok, true);
  assert.deepEqual(gs.get({ api: 'load', d: TOKEN }).recipient, { name: 'Zach', email: 'zach@unitegps.com', organization: 'Billings Public Schools' });
  // A broken Owners tab never breaks the page load.
  ss.getSheetByName('Owners').getLastColumn = () => { throw new Error('tab trouble'); };
  const broken = gs.get({ api: 'load', d: saved[0].token });
  assert.equal(broken.view, 'form');
  assert.deepEqual(broken.recipient, { name: 'Person 1', email: 'person1@example.org', organization: 'Sample District' });
  // The finish-screen button's address fills in from the owner, and is empty (so hidden) without one.
  const c = gs.ctx;
  assert.equal(c.fillUrl('{booking_link}', b.survey, {}, c.templateVars(b.survey, b.recipient)), 'https://example.org/book');
  assert.equal(c.fillUrl('{booking_link}', b.survey, {}, c.templateVars(b.survey, { organization: 'x' })), '');
  assert.equal(c.fillUrl('https://example.org/fixed', b.survey, {}, {}), 'https://example.org/fixed');
  assert.equal(c.fillUrl('{why}', b.survey, { why: 'javascript:alert(1)' }, {}), '', 'only web and mail addresses come out of a placeholder');
});

test('owners: renaming a customer in a saved row copies its owner and hold to the new name', () => {
  const { ss, rows, save, row } = ownerSetup();
  rows[0].owner = 'Sam Owner';
  let saved = save(rows).rows;
  ss.getSheetByName('Customers').set(2, 3, 'Yes');
  ss.getSheetByName('Customers').set(2, 4, 'Contract talks');
  // The page sends a renamed row without an owner change.
  saved = save(saved.map((r) => { const { owner, ...rest } = r; return r.organization === 'Sample District' ? { ...rest, organization: 'Sample Unified District' } : rest; })).rows;
  assert.equal(row('Sample Unified District', saved).owner, 'Sam Owner');
  const c = customers(ss);
  assert.deepEqual([c['Sample Unified District'].Owner, c['Sample Unified District']['On hold'], c['Sample Unified District']['Hold reason']], ['Sam Owner', 'Yes', 'Contract talks']);
  assert.equal(c['Sample District'].Owner, 'Sam Owner', 'the old name keeps its entry for other surveys');
  // Renaming onto a customer that already has an owner keeps that owner, but still carries the hold over.
  ss.getSheetByName('Customers').appendRow(['Second District', 'Pat Second']);
  saved = save(saved.map((r) => { const { owner, ...rest } = r; return r.organization === 'Sample Unified District' ? { ...rest, organization: 'second district' } : rest; })).rows;
  const d = customers(ss)['Second District'];
  assert.deepEqual([d.Owner, d['On hold'], d['Hold reason']], ['Pat Second', 'Yes', 'Contract talks']);
});

test('owners: with no Owners or Customers tab, everything works as if nobody had an owner', () => {
  const ss = legacySheet();
  const gs = load(ss);
  gs.ctx.setupSurveyTool();
  ss.sheets = ss.sheets.filter((s) => s.name !== 'Owners' && s.name !== 'Customers');
  const key = gs.props.ADMIN_KEY;
  const admin = (op, extra = {}) => gs.post({ action: 'admin', key, op, ...extra });
  const t = { ss, gs, admin };
  const { rows } = checkInSetup(t);
  assert.deepEqual([rows[0].owner, rows[0].ownerOk, rows[0].bookingLink], ['', false, '']);
  const page = admin('page', { id: 'check-in', parts: ['recipients'] });
  assert.deepEqual([page.owners, page.customerOwners], [[], {}]);
  assert.equal(admin('saveRecipients', { id: 'check-in', rows: page.rows }).ok, true);
  assert.equal(ss.getSheetByName('Customers'), null, 'nothing to save, so no tab is made');
  assert.match(admin('saveRecipients', { id: 'check-in', rows: [{ ...page.rows[0], owner: 'Sam Owner' }] }).error, /isn't in the Owners tab/);
  assert.equal(gs.get({ api: 'load', d: rows[0].token }).view, 'form');
  assert.deepEqual(gs.post({ action: 'submit', token: rows[0].token, data: { score: '2' } }), { ok: true });
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'form');
});

/* ---------- Low-score alert ---------- */

const alerts = (gs) => gs.mail.filter((m) => /^Low score:/.test(m.subject));

test('low-score alert: goes to the owner, with every answer and no reply-to', () => {
  const { gs, rows, save } = ownerSetup();
  rows[0].owner = 'Sam Owner';
  const token = save(rows).rows[0].token;
  assert.deepEqual(gs.post({ action: 'submit', token, data: { score: '2', why: 'Slow support' } }), { ok: true });
  assert.equal(alerts(gs).length, 1);
  const a = alerts(gs)[0];
  assert.equal(a.to, 'owner@unitegps.com');
  assert.equal(a.subject, 'Low score: Sample District, 2 out of 5');
  assert.equal(a.replyTo, undefined);
  assert.match(a.body, /Who answered: Person 1 <person1@example\.org>/);
  assert.match(a.body, /Owner: Sam Owner/);
  assert.match(a.body, /Score: 2 out of 5\nWhy: Slow support/);
  assert.ok(a.body.includes('https://docs.google.com/spreadsheets/d/SHEET123'));
  assert.equal(/On hold/.test(a.body), false);
  // The "To your team" email on every answer stays as it is.
  const team = gs.mail.filter((m) => m.to === 'team@unitegps.com');
  assert.equal(team.length, 1);
  assert.equal(team[0].subject, 'Check-in: Sample District (2 out of 5)');
});

test('low-score alert: none at 4 or 5, none for the same score again, sent again for a different low score', () => {
  const { gs, rows, save } = ownerSetup();
  rows[0].owner = 'Sam Owner';
  const token = save(rows).rows[0].token;
  const answer = (score) => assert.deepEqual(gs.post({ action: 'submit', token, data: { score } }), { ok: true });
  answer('4'); answer('5');
  assert.equal(alerts(gs).length, 0);
  answer('3');
  assert.equal(alerts(gs).length, 1);
  answer('3');
  assert.equal(alerts(gs).length, 1, 'the same score again sends no second alert');
  answer('1');
  assert.equal(alerts(gs).length, 2);
  assert.equal(alerts(gs)[1].subject, 'Low score: Sample District, 1 out of 5');
  answer('5'); answer('1');
  assert.equal(alerts(gs).length, 3, 'low again after a good score is news');
  assert.equal(gs.mail.filter((m) => m.to === 'team@unitegps.com').length, 7, 'the team email goes out on every answer');
});

test('low-score alert: one per submission even with two low ratings, and a hidden rating never alerts', () => {
  const base = checkIn();
  base.sections[0].fields[2].showIf = { match: 'all', conds: [{ field: 'score', op: 'isNot', value: '5' }] };
  const { gs, rows, save } = ownerSetup({ sections: base.sections });
  rows[0].owner = 'Sam Owner';
  const token = save(rows).rows[0].token;
  gs.post({ action: 'submit', token, data: { score: '2', support: '1' } });
  assert.equal(alerts(gs).length, 1);
  assert.equal(alerts(gs)[0].subject, 'Low score: Sample District, 2 out of 5');
  assert.match(alerts(gs)[0].body, /Support: 1 out of 5/);
  // A 5 hides the support question, so its old 1 can't count.
  gs.post({ action: 'submit', token, data: { score: '5', support: '1' } });
  assert.equal(alerts(gs).length, 1);
});

test('low-score alert: falls back to the survey\'s address, then the team address; can be turned off', () => {
  const base = checkIn();
  const { ss, gs, admin, rows, save, survey } = ownerSetup({ emails: { ...base.emails, lowScore: { enabled: true, to: 'fallback@unitegps.com' } } });
  addOwners(ss, ['Out Sider', 'outsider@example.org', '']);
  rows[1].owner = 'Out Sider';
  const saved = save(rows).rows;
  ss.getSheetByName('Customers').appendRow(['Third District', '', 'yes', 'Renewal call first']);
  const low = (i) => assert.deepEqual(gs.post({ action: 'submit', token: saved[i].token, data: { score: '1' } }), { ok: true });
  low(0);
  assert.equal(alerts(gs).at(-1).to, 'fallback@unitegps.com');
  assert.match(alerts(gs).at(-1).body, /Owner: No owner yet/);
  low(1); // an owner who can't be used counts as no owner
  assert.equal(alerts(gs).at(-1).to, 'fallback@unitegps.com');
  low(2); // on hold: the reason is in the alert
  assert.match(alerts(gs).at(-1).body, /On hold: Renewal call first/);
  // No fallback set: the "To your team" address.
  survey.emails.lowScore = { enabled: true, to: '' };
  admin('save', { survey });
  low(3);
  assert.equal(alerts(gs).at(-1).to, 'team@unitegps.com');
  // The setting missing altogether means on.
  delete survey.emails.lowScore;
  admin('save', { survey });
  gs.post({ action: 'submit', token: saved[3].token, data: { score: '2' } });
  assert.equal(alerts(gs).length, 5);
  // Turned off: nothing.
  survey.emails.lowScore = { enabled: false, to: 'fallback@unitegps.com' };
  admin('save', { survey });
  gs.post({ action: 'submit', token: saved[3].token, data: { score: '3' } });
  assert.equal(alerts(gs).length, 5);
});

test('low-score alert: a failed alert still saves the answer and sends the other emails', () => {
  const { gs, rows, save, tab } = ownerSetup();
  rows[0].owner = 'Sam Owner';
  const token = save(rows).rows[0].token;
  const real = gs.ctx.MailApp.sendEmail;
  gs.ctx.MailApp.sendEmail = (o) => { if (/^Low score:/.test(o.subject)) throw new Error('Mail refused'); real(o); };
  assert.deepEqual(gs.post({ action: 'submit', token, data: { score: '1', why: 'Not working' } }), { ok: true });
  const table = tab('Responses').table();
  assert.equal(table[1][table[0].indexOf('Score')], 1);
  assert.equal(alerts(gs).length, 0);
  assert.equal(gs.mail.filter((m) => m.to === 'team@unitegps.com').length, 1);
  assert.equal(gs.get({ api: 'load', d: token }).existing.score, '1');
});

/* ---------- Hold list ---------- */

const HOLD_LINK = 'ON HOLD - do not send';
const OWNER_COPY = 'Owner (from Customers tab)';
const HOLD_COPY = 'On hold (from Customers tab)';
/** One column of a tab, found by its header, without the header row. '' cells included; null if there's no such column. */
function colVals(sh, header) {
  const t = sh.table();
  const i = t[0].indexOf(header);
  return i < 0 ? null : t.slice(1).map((r) => r[i] ?? '');
}
/** Every tab as { name: rows }, to compare before and after. */
const snapshot = (ss) => Object.fromEntries(ss.getSheets().map((s) => [s.getName(), plain(s.table())]));
/** Fails if any cell differs between two snapshots, other than the columns allowed per tab ({ tab: [headers] }, '*' = whole tab). */
function assertOnlyChanged(before, after, allowed) {
  assert.deepEqual(Object.keys(after), Object.keys(before), 'no tab added or removed');
  for (const name of Object.keys(before)) {
    const ok = allowed[name] || [];
    if (ok === '*') continue;
    const a = before[name], b = after[name];
    assert.equal(b.length, a.length, name + ': same number of rows');
    assert.deepEqual(b[0], a[0], name + ': same headers');
    a.forEach((row, r) => a[0].forEach((h, c) => {
      if (ok.includes(h)) return;
      assert.deepEqual(b[r][c] ?? '', row[c] ?? '', `${name}: cell ${r + 1},${c + 1} (${h}) was changed`);
    }));
  }
}
const PLAIN_INVITE = { subject: 'Checking in with {organization}', body: 'Hi {name},\n\n{link}' };
const PLAIN_REMINDER = { subject: 'Following up with {organization}', body: 'Hi {name}, {link}' };
const PLAIN_FYI = { subject: 'FYI {organization}', body: 'Hi {cc_name}, {name} has the check-in.' };
/** The check-in survey with "Skip customers on hold" on, four customers, and plain invite, reminder and FYI emails. */
function holdSetup(over = {}) {
  const t = ownerSetup({ followHolds: true, emails: { ...checkIn().emails, invite: PLAIN_INVITE, reminder: PLAIN_REMINDER, fyi: PLAIN_FYI }, ...over });
  const hold = (org, on = true, reason = '') => t.g('hold', { id: 'check-in', token: t.row(org).token, hold: on, reason });
  // Each real request starts with an empty cache; do the same when calling sendPlan_ directly.
  const plan = (kind, id = 'check-in') => { t.gs.ctx.REQ_ = {}; return plain(t.gs.ctx.sendPlan_(t.gs.ctx.requireSurvey_(id), kind)); };
  const why = (kind, id) => Object.fromEntries(plan(kind, id).skip.map((x) => [x.organization, x.why]));
  return { ...t, hold, plan, why };
}

test('holds: the setting is saved, kept out of the public page, and off unless a survey says true', () => {
  const { gs, admin, rows } = holdSetup();
  assert.equal(admin('get', { id: 'check-in' }).survey.followHolds, true);
  assert.equal('followHolds' in gs.get({ api: 'load', d: rows[0].token }).survey, false);
  assert.equal('followHolds' in admin('get', { id: 'yellow-signup' }).survey, false, 'the sign-up has no such setting');
  const h = gs.ctx.holdCounts;
  assert.deepEqual([h({ followHolds: true }, true), h({ followHolds: true }, false), h({}, true), h({ followHolds: false }, true), h({ followHolds: 'true' }, true), h(null, true)],
    [true, false, false, false, false, false]);
});

test('holds: putting a customer on hold records who and when, and taking it off clears it', () => {
  const { ss, admin, hold, row } = holdSetup();
  const r = hold('Sample District', true, '  Contract   talks  ');
  assert.equal(r.ok, true, r.error);
  const held = row('Sample District', r.rows);
  assert.deepEqual([held.onHold, held.holdReason, held.heldBy], [true, 'Contract talks', 'zach@unitegps.com']);
  assert.ok(held.heldAt);
  assert.equal(row('Second District', r.rows).onHold, false);
  const c = customers(ss)['Sample District'];
  assert.deepEqual([c['On hold'], c['Hold reason'], c['Held by']], ['Yes', 'Contract talks', 'zach@unitegps.com']);
  assert.ok(c['Held at'] instanceof Date);
  // With the admin key there's no account to name.
  admin('hold', { id: 'check-in', token: row('Second District').token, hold: true });
  assert.equal(customers(ss)['Second District']['Held by'], 'admin key');
  // Off again.
  const off = hold('Sample District', false);
  assert.deepEqual([row('Sample District', off.rows).onHold, row('Sample District', off.rows).holdReason, row('Sample District', off.rows).heldBy, row('Sample District', off.rows).heldAt], [false, '', '', '']);
  const c2 = customers(ss)['Sample District'];
  assert.deepEqual([c2['On hold'], c2['Hold reason'], c2['Held by'], c2['Held at']], ['', '', '', '']);
  // Refused: a survey that ignores holds, a token that isn't on the list, and a row with no organization.
  assert.match(admin('hold', { id: 'yellow-signup', token: TOKEN, hold: true }).error, /doesn't follow the hold list/);
  assert.match(hold('Sample District') && admin('hold', { id: 'check-in', token: 'nope', hold: true }).error, /isn't on the saved list/);
  const more = admin('saveRecipients', { id: 'check-in', rows: [...admin('recipients', { id: 'check-in' }).rows, { organization: '', name: 'Nobody', email: 'nobody@example.org' }] });
  assert.match(admin('hold', { id: 'check-in', token: more.rows.at(-1).token, hold: true }).error, /organization name first/);
});

test('holds: a held customer is skipped for invites, reminders and FYIs, and a hold added after review gives "changed"', () => {
  const { gs, g, sender, rows, save, hold, why, plan } = holdSetup();
  rows[1].cc = 'Casey <casey@example.org>';
  rows[2].cc = 'Robin <robin@example.org>';
  const saved = save(rows).rows;
  const all = saved.map((r) => r.token);
  const body = { id: 'check-in', kind: 'invite', ...sender };
  assert.equal(g('sendTest', body).ok, true);
  assert.equal(plan('invite').go.length, 4);

  // Reviewed with four on the list, then someone puts one on hold: the send is refused, nothing goes out.
  const before = gs.gmail.length;
  assert.equal(hold('Sample District', true, 'Renewal').ok, true);
  assert.equal(g('send', { ...body, tokens: all, confirm: 4 }).error, 'changed');
  assert.equal(gs.gmail.length, before);
  assert.deepEqual(why('invite'), { 'Sample District': 'On hold' });
  assert.equal(plan('invite').skip[0].onHold, true);

  // Hold Second too (it has a CC): neither it nor its CC gets anything.
  hold('Second District');
  const r = g('send', { ...body, tokens: all.slice(2), confirm: 2 });
  assert.equal(r.ok, true, r.message || r.error);
  assert.deepEqual([r.sent, r.fyiSent], [2, 1]);
  assert.deepEqual(gs.gmail.slice(before).map((m) => m.to).sort(), ['person3@example.org', 'person4@example.org', 'robin@example.org']);

  // Reminders: "On hold" comes before every other reason, and a held, invited customer gets none.
  hold('Third District');
  assert.deepEqual(why('reminder'), { 'Sample District': 'On hold', 'Second District': 'On hold', 'Third District': 'On hold' });
  const rem = { id: 'check-in', kind: 'reminder', ...sender };
  g('sendTest', rem);
  const n = gs.gmail.length;
  assert.equal(g('send', { ...rem, tokens: all.slice(2), confirm: 2 }).error, 'changed');
  assert.equal(g('send', { ...rem, tokens: all.slice(3), confirm: 1 }).sent, 1);
  assert.deepEqual(gs.gmail.slice(n).map((m) => m.to), ['person4@example.org']);

  // FYIs: Fourth gets a CC after its invite, so a catch-up FYI is due. On hold, it's skipped; off hold, it goes.
  const list = g('recipients', { id: 'check-in' }).rows;
  list.find((x) => x.organization === 'Fourth District').cc = 'Drew <drew@example.org>';
  save(list.map(({ owner, ...rest }) => rest));
  assert.equal(plan('fyi').go.length, 1);
  hold('Fourth District');
  assert.equal(why('fyi')['Fourth District'], 'On hold');
  assert.equal(plan('fyi').go.length, 0);
  const fyi = { id: 'check-in', kind: 'fyi', ...sender };
  g('sendTest', fyi);
  const m = gs.gmail.length;
  assert.equal(g('send', { ...fyi, tokens: [all[3]], confirm: 1 }).error, 'changed');
  assert.equal(gs.gmail.length, m);
  hold('Fourth District', false);
  assert.equal(g('send', { ...fyi, tokens: [all[3]], confirm: 1 }).fyiSent, 1);
  assert.equal(gs.gmail.at(-1).to, 'drew@example.org');
});

test('holds: one hold applies in every survey that follows the hold list, despite capitals and spacing; the Link cell is replaced, then restored to the same link', () => {
  const { ss, admin, hold, why, tab } = holdSetup();
  const two = checkIn({ id: 'check-in-two', title: 'Second round', followHolds: true, emails: { ...checkIn().emails, invite: PLAIN_INVITE } });
  assert.equal(admin('save', { survey: two }).ok, true);
  const list2 = admin('saveRecipients', { id: 'check-in-two', rows: [
    { organization: '  sample   DISTRICT ', name: 'Other', email: 'other@example.org' },
    { organization: 'Fifth District', name: 'Five', email: 'five@example.org' }] }).rows;
  const tab2 = ss.getSheetByName('Second round · Recipients');
  const links1 = colVals(tab('Recipients'), 'Link'), links2 = colVals(tab2, 'Link');
  assert.ok(links1.every((l) => /\?d=/.test(l)) && links2.every((l) => /\?d=/.test(l)));

  hold('Sample District', true, 'Renewal');
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), [HOLD_LINK, ...links1.slice(1)]);
  assert.deepEqual(colVals(tab2, 'Link'), [HOLD_LINK, links2[1]]);
  assert.deepEqual(colVals(tab('Recipients'), HOLD_COPY), ['Yes', '', '', '']);
  assert.deepEqual(colVals(tab2, HOLD_COPY), ['Yes', '']);
  assert.deepEqual(why('invite', 'check-in-two'), { 'sample   DISTRICT': 'On hold' });
  const r2 = admin('recipients', { id: 'check-in-two' }).rows;
  assert.deepEqual([r2[0].onHold, r2[0].holdReason, r2[1].onHold], [true, 'Renewal', false]);
  assert.equal(r2[0].link, list2[0].link, 'the app still knows the real link, for "Open their link"');
  assert.equal(r2[0].token, list2[0].token);

  // Saving a list while the hold is on keeps the text; the token is untouched, so the link never changes.
  admin('saveRecipients', { id: 'check-in-two', rows: r2 });
  assert.deepEqual(colVals(tab2, 'Link'), [HOLD_LINK, links2[1]]);
  assert.deepEqual(colVals(tab2, 'Token'), list2.map((r) => r.token));

  hold('Sample District', false);
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), links1);
  assert.deepEqual(colVals(tab2, 'Link'), links2);
  assert.deepEqual(colVals(tab2, HOLD_COPY), ['', '']);
  assert.deepEqual(why('invite', 'check-in-two'), {});
});

test('holds: a hold typed into the Customers tab counts at once ("yes", not "no" or "false"), one of two listings is enough, and the Link cells catch up at the next save', () => {
  const { ss, admin, why, tab, row, save } = holdSetup();
  const cust = ss.getSheetByName('Customers');
  const links = colVals(tab('Recipients'), 'Link');
  cust.appendRow(['Sample District', '', 'yes']);
  cust.appendRow(['second district', '', 'No']);
  cust.appendRow(['Third District', '', 'false']);
  cust.appendRow(['Fourth District', '', '']);
  cust.appendRow(['  fourth   district', '', 'paused until fall']);
  assert.deepEqual(why('invite'), { 'Sample District': 'On hold', 'Fourth District': 'On hold' });
  assert.deepEqual(admin('recipients', { id: 'check-in' }).rows.map((r) => r.onHold), [true, false, false, true]);
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), links, 'a hand edit runs no code, so the tab still shows the links');
  save(admin('recipients', { id: 'check-in' }).rows.map(({ owner, ...rest }) => rest));
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), [HOLD_LINK, links[1], links[2], HOLD_LINK]);
  // "Set up / update tabs" catches up too.
  cust.set(2, 3, '');
  assert.equal(row('Sample District').onHold, false);
  admin('get', { id: 'check-in' });
  assert.equal(colVals(tab('Recipients'), 'Link')[0], HOLD_LINK);
});

test('holds: "Set up / update tabs" brings the Link cells up to date', () => {
  const { ss, gs, tab } = holdSetup();
  const links = colVals(tab('Recipients'), 'Link');
  ss.getSheetByName('Customers').appendRow(['Sample District', '', 'Yes']);
  gs.ctx.setupSurveyTool();
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), [HOLD_LINK, ...links.slice(1)]);
  ss.getSheetByName('Customers').set(2, 3, '');
  gs.ctx.setupSurveyTool();
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), links);
});

test('holds: a rename keeps the hold, and a held customer can still open the survey and answer', () => {
  const { gs, hold, row, save, why, admin } = holdSetup();
  hold('Sample District', true, 'Renewal');
  const token = row('Sample District').token;
  const saved = save(admin('recipients', { id: 'check-in' }).rows.map(({ owner, ...rest }) => (rest.organization === 'Sample District' ? { ...rest, organization: 'Sample Unified District' } : rest))).rows;
  const renamed = row('Sample Unified District', saved);
  assert.deepEqual([renamed.onHold, renamed.holdReason, renamed.token], [true, 'Renewal', token]);
  assert.equal(why('invite')['Sample Unified District'], 'On hold');
  // The hold doesn't close anything.
  const page = gs.get({ api: 'load', d: token });
  assert.equal(page.view, 'form');
  assert.deepEqual(gs.post({ action: 'submit', token, data: { score: '4', why: 'All good' } }), { ok: true });
  assert.equal(row('Sample Unified District').status, 'Submitted');
  assert.equal(admin('responses', { id: 'check-in' }).table.rows.length, 1);
});

test('holds: a hold writes only the Customers tab and the copy and Link columns of surveys that follow the hold list', () => {
  const t = holdSetup();
  const { ss, admin, hold, rows, save, gs } = t;
  rows[0].owner = 'Sam Owner';
  save(rows);
  admin('save', { survey: checkIn({ id: 'plain-survey', title: 'Plain survey' }) });
  admin('saveRecipients', { id: 'plain-survey', rows: [{ organization: 'Sample District', name: 'Plain', email: 'plain@example.org' }] });
  gs.post({ action: 'submit', token: rows[1].token, data: { score: '5' } });
  const before = snapshot(ss);
  assert.ok(before['Check-in · Recipients'][0].includes(HOLD_COPY) && before['Plain survey · Recipients'][0].includes(OWNER_COPY));
  hold('Sample District', true, 'Renewal');
  const during = snapshot(ss);
  assertOnlyChanged(before, during, { Customers: '*', 'Check-in · Recipients': [HOLD_COPY, 'Link'] });
  assert.notDeepEqual(during['Check-in · Recipients'], before['Check-in · Recipients']);
  hold('Sample District', false);
  assertOnlyChanged(before, snapshot(ss), { Customers: '*' });
  // The copies are for reading: a list save rebuilds them and never takes them as input.
  assert.deepEqual(colVals(ss.getSheetByName('Plain survey · Recipients'), OWNER_COPY), ['Sam Owner']);
  assert.equal(colVals(ss.getSheetByName('Plain survey · Recipients'), HOLD_COPY), null);
});

test('holds: with no Owners or Customers tab, nothing breaks and nobody is on hold', () => {
  const ss = legacySheet();
  const gs = load(ss);
  gs.ctx.setupSurveyTool();
  ss.sheets = ss.sheets.filter((s) => s.name !== 'Owners' && s.name !== 'Customers');
  const key = gs.props.ADMIN_KEY;
  const admin = (op, extra = {}) => gs.post({ action: 'admin', key, op, ...extra });
  const { rows, tab } = checkInSetup({ ss, gs, admin }, ['Sample District', 'Second District'], { followHolds: true, emails: { ...checkIn().emails, invite: PLAIN_INVITE } });
  assert.deepEqual(rows.map((r) => [r.onHold, r.holdReason]), [[false, ''], [false, '']]);
  assert.equal(plain(gs.ctx.sendPlan_(gs.ctx.requireSurvey_('check-in'), 'invite')).go.length, 2);
  assert.equal(colVals(tab('Recipients'), HOLD_COPY), null, 'no copy columns until there is a customer');
  assert.ok(colVals(tab('Recipients'), 'Link').every((l) => /\?d=/.test(l)));
  gs.ctx.setupSurveyTool();
  assert.equal(gs.get({ api: 'load', d: rows[0].token }).view, 'form');
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'form');
  // The first hold makes the tab.
  ss.sheets = ss.sheets.filter((s) => s.name !== 'Owners' && s.name !== 'Customers');
  const r = admin('hold', { id: 'check-in', token: rows[0].token, hold: true });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.rows[0].onHold, true);
  assert.deepEqual(colVals(tab('Recipients'), 'Link').map((l) => l === HOLD_LINK), [true, false]);
});

/* ---------- Holds and the sign-up ---------- */

test('holds and the sign-up: a held customer still gets its invite, reminder and FYI; its tab and page load don\'t change', () => {
  const t = withCcs(sendSetup());
  const { ss, gs, g, admin, sender, tokensFor } = t;
  const districts = billings(ss).sheet || ss.getSheetByName('Districts');
  // A check-in that follows the hold list, with two of the sign-up's districts on it.
  checkInSetup(t, ['Fort Cherry', 'Billings Public Schools'], { followHolds: true, emails: { ...checkIn().emails, invite: PLAIN_INVITE } });
  const signupSurvey = plain(admin('get', { id: 'yellow-signup' }).survey);
  const fcToken = tokensFor(['Fort Cherry'])[0];
  const load = () => { const p = plain(gs.get({ api: 'load', d: fcToken, preview: '1' })); return p; };
  const pageBefore = load();
  const linksBefore = colVals(districts, 'Link');
  const tokensBefore = colVals(districts, 'Token');

  const checkRows = admin('recipients', { id: 'check-in' }).rows;
  assert.equal(g('hold', { id: 'check-in', token: checkRows[0].token, hold: true, reason: 'Renewal' }).ok, true);
  assert.equal(g('hold', { id: 'check-in', token: checkRows[1].token, hold: true }).ok, true);

  // The sign-up's own tab: no On hold column, every Link and Token cell as it was, and the survey itself unchanged.
  assert.equal(colVals(districts, HOLD_COPY), null);
  assert.deepEqual(colVals(districts, 'Link'), linksBefore);
  assert.deepEqual(colVals(districts, 'Token'), tokensBefore);
  assert.ok(linksBefore.every((l) => l !== HOLD_LINK));
  assert.deepEqual(plain(admin('get', { id: 'yellow-signup' }).survey), signupSurvey);
  assert.deepEqual(load(), pageBefore);
  assert.equal(gs.get({ api: 'load', d: TOKEN }).view, 'form');
  // ...while the check-in's tab shows the hold.
  assert.deepEqual(colVals(ss.getSheetByName('Check-in · Recipients'), 'Link').map((l) => l === HOLD_LINK), [true, true]);

  // Invite and FYI go out as before.
  const plan = plain(gs.ctx.sendPlan_(gs.ctx.requireSurvey_('yellow-signup'), 'invite'));
  assert.ok(!plan.skip.some((x) => x.why === 'On hold'));
  assert.deepEqual(plan.go.map((x) => x.organization).sort(), ['Fort Cherry', 'Weld']);
  g('sendTest', { id: 'yellow-signup', kind: 'invite', ...sender });
  const n = gs.gmail.length;
  const r = g('send', { id: 'yellow-signup', kind: 'invite', ...sender, tokens: tokensFor(['Fort Cherry', 'Weld']), confirm: 2 });
  assert.deepEqual([r.sent, r.fyiSent], [2, 2]);
  assert.deepEqual(gs.gmail.slice(n).map((m) => m.to).sort(), ['fred@weld.org', 'lindsey@fortcherry.org', 'renee@fortcherry.org', 'tom@fortcherry.org']);
  assert.ok(gs.gmail.slice(n).find((m) => m.to === 'lindsey@fortcherry.org').body.includes(linksBefore[tokensBefore.indexOf(fcToken)]));
  // And the reminder.
  g('sendTest', { id: 'yellow-signup', kind: 'reminder', ...sender });
  assert.equal(g('send', { id: 'yellow-signup', kind: 'reminder', ...sender, tokens: tokensFor(['Fort Cherry', 'Weld']), confirm: 2 }).sent, 2);
  assert.ok(gs.gmail.slice(-2).some((m) => m.to === 'lindsey@fortcherry.org'));
  // A catch-up FYI for a held district, in the sign-up, is still planned like anyone else's.
  const list = admin('recipients', { id: 'yellow-signup' }).rows;
  list.find((x) => x.organization === 'Weld').cc = 'Dana <dana@weld.org>';
  admin('saveRecipients', { id: 'yellow-signup', rows: list.map(({ owner, ...rest }) => rest) });
  g('hold', { id: 'check-in', token: admin('saveRecipients', { id: 'check-in', rows: [...admin('recipients', { id: 'check-in' }).rows.map(({ owner, ...rest }) => rest), { organization: 'Weld', name: 'Fred', email: 'fred@weld.org' }] }).rows.at(-1).token, hold: true });
  const fyi = plain(gs.ctx.sendPlan_(gs.ctx.requireSurvey_('yellow-signup'), 'fyi'));
  assert.deepEqual(fyi.go.map((x) => x.organization), ['Weld']);
  assert.equal(colVals(districts, HOLD_COPY), null);
  assert.deepEqual(colVals(districts, 'Link'), linksBefore);
});

test('holds: turning "Skip customers on hold" on and then off hides and then restores the link', () => {
  const { ss, admin, tab, why } = holdSetup({ followHolds: undefined });
  const get = () => admin('get', { id: 'check-in' }).survey;
  assert.equal('followHolds' in get(), false);
  ss.getSheetByName('Customers').appendRow(['Sample District', '', 'Yes', 'Renewal']);
  admin('saveRecipients', { id: 'check-in', rows: admin('recipients', { id: 'check-in' }).rows.map(({ owner, ...rest }) => rest) });
  const links = colVals(tab('Recipients'), 'Link');
  assert.ok(links.every((l) => /\?d=/.test(l)), 'a survey that ignores holds shows every link');
  assert.equal(colVals(tab('Recipients'), HOLD_COPY), null);
  assert.deepEqual(why('invite'), {});

  assert.equal(admin('save', { survey: { ...get(), followHolds: true } }).ok, true);
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), [HOLD_LINK, ...links.slice(1)]);
  assert.deepEqual(colVals(tab('Recipients'), HOLD_COPY), ['Yes', '', '', '']);
  assert.deepEqual(why('invite'), { 'Sample District': 'On hold' });

  const off = get();
  delete off.followHolds;
  assert.equal(admin('save', { survey: off }).ok, true);
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), links);
  assert.deepEqual(colVals(tab('Recipients'), HOLD_COPY), ['', '', '', '']);
  assert.deepEqual(why('invite'), {});
  // false and other values are the same as leaving it out.
  assert.equal(admin('save', { survey: { ...get(), followHolds: 'true' } }).ok, true);
  assert.deepEqual(colVals(tab('Recipients'), 'Link'), links);
  assert.deepEqual(why('invite'), {});
});

test('holds: a copied survey keeps the setting', () => {
  const { admin } = holdSetup();
  const copy = { ...admin('get', { id: 'check-in' }).survey, id: 'check-in-round-2', title: 'Check-in round 2' };
  assert.equal(admin('save', { survey: copy }).ok, true);
  assert.equal(admin('get', { id: 'check-in-round-2' }).survey.followHolds, true);
});

/* ---------- Designed emails ---------- */

test('design: sent as plain text plus HTML, with each row\'s own link, and everything escaped', () => {
  const t = ownerSetup({ emails: { ...checkIn().emails, invite: INVITE, reminder: REMINDER, design: { style: 'unitegps', bookingLabel: 'Book it' } } });
  const { ss, gs, g, sender, rows, save } = t;
  ss.getSheetByName('Owners').set(1, 4, 'Title');
  ss.getSheetByName('Owners').set(2, 4, 'Customer Success');
  rows.forEach((r) => { r.owner = 'Sam Owner'; });
  rows[0].name = ''; rows[1].name = '<b>Bo</b> & "Co"';
  const saved = save(rows).rows;
  const body = { id: 'check-in', kind: 'invite', ...sender, replyOwners: true };
  assert.equal(g('sendTest', body).ok, true);
  const testMail = gs.gmail.at(-1);
  assert.match(testMail.body, /^\(Test: /);
  assert.match(testMail.html, /Test: this is what/);
  assert.equal((testMail.html.match(/preview=1&amp;score=[1-5]"/g) || []).length, 5, 'the test email\'s buttons are previews');
  const r = g('send', { ...body, tokens: saved.map((x) => x.token), confirm: 4 });
  assert.equal(r.sent, 4, r.message);
  const mails = gs.gmail.slice(-4);
  mails.forEach((m, i) => {
    for (const n of [1, 2, 3, 4, 5]) assert.ok(m.html.includes(`?d=${saved[i].token}&amp;score=${n}"`));
    assert.ok(m.body.includes(saved[i].link), 'the plain version keeps the full link');
    assert.ok(!m.html.includes('preview=1') && !/\{link\}|\{booking_link\}|\uE000|\uE001|undefined|null/.test(m.html));
    assert.ok(m.raw.split('\r\n').every((l) => l.length <= 998));
  });
  const [one, two] = mails;
  assert.ok(one.body.startsWith('Hi there,\n') && one.html.includes('>Hi there,<'));
  assert.ok(two.html.includes('Hi &lt;b&gt;Bo&lt;/b&gt; &amp; &quot;Co&quot;,') && !two.html.includes('<b>Bo'));
  assert.ok(one.html.includes('>Sam Owner</span>') && one.html.includes('Customer Success, UniteGPS') && one.html.includes('>Book it<'));
  assert.ok(one.html.includes('src="https://zach04102.github.io/survey-tool/brand/unitegps-email.png"'), 'the logo follows PAGE_URL');
  assert.match(one.raw, /multipart\/alternative/);
  assert.ok(one.raw.indexOf('text/plain') < one.raw.indexOf('text/html'), 'plain text comes first');
});

test('design: a survey without it sends plain text only, with the same fingerprint as before', () => {
  const t = ownerSetup({ emails: { ...checkIn().emails, invite: INVITE, design: { style: 'unitegps' } } });
  const def = JSON.parse(JSON.stringify(t.gs.ctx.requireSurvey_('check-in').def));
  const sig = (d) => t.gs.ctx.designSig_(d, 'invite');
  const first = sig(def);
  def.emails.design.linkLabel = 'Go'; assert.notEqual(sig(def), first);
  assert.equal(t.gs.ctx.designSig_(def, 'fyi'), '');
  delete def.emails.design; assert.equal(sig(def), '');
  const p = ownerSetup({ emails: { ...checkIn().emails, invite: INVITE } });
  p.rows[0].owner = 'Sam Owner'; p.save(p.rows);
  assert.equal(p.g('sendTest', { id: 'check-in', kind: 'invite', ...p.sender }).ok, true);
  assert.equal(p.gs.gmail.at(-1).html, undefined);
  assert.match(p.gs.gmail.at(-1).raw, /Content-Type: text\/plain; charset=UTF-8/);
  assert.doesNotMatch(p.gs.gmail.at(-1).raw, /multipart/);
});

test('design: the renderer by itself', () => {
  const { gs } = setup();
  const { emailHtml, emailRating, greetTemplate, scoreLink } = gs.ctx;
  const sv = (fields, over = {}) => ({ title: 'T', submitLabel: 'Send', sections: [{ fields }], emails: { design: { style: 'unitegps' } }, ...over });
  const vars = { name: 'Jo', organization: 'Sample District', link: 'https://example.org/?d=abc', booking_link: 'https://example.org/book', owner: 'Sam Owner', sender: 'Zach' };
  const rating = { id: 'score', type: 'rating', label: 'How happy?' };
  // No rating anyone can see right away: one button. A second {link}, or one inside a sentence: a text link.
  const plainSurvey = emailHtml(sv([{ id: 'a', type: 'text', label: 'A' }]), 'Hi {name},\n\n{link}\n\nOr use {link}.', vars, { base: 'https://example.org/app' });
  assert.equal((plainSurvey.match(/Open the survey/g) || []).length, 2);
  assert.ok(!plainSurvey.includes('score='));
  assert.ok(plainSurvey.includes('src="https://example.org/app/brand/unitegps-email.png"'), 'adds the missing slash');
  assert.equal(emailRating(sv([{ ...rating, showIf: { match: 'all', conds: [{ field: 'a', op: 'answered' }] } }])), null);
  // The sign-off block needs {owner} or {sender} alone on the last line.
  assert.ok(emailHtml(sv([rating]), '{link}\n\nThanks,\n{sender}', vars).includes('>Zach</span>'));
  assert.ok(!emailHtml(sv([rating]), '{link}\n\nThanks, {owner}', vars).includes('>Sam Owner</span>'));
  assert.equal(emailHtml({ ...sv([rating]), emails: {} }, '{link}', vars), '');
  assert.equal(scoreLink('https://example.org/', '4'), 'https://example.org/?score=4');
  assert.equal(greetTemplate('Hi {name},\nI told {name}', ''), 'Hi there,\nI told {name}', 'only the greeting changes');
  assert.equal(greetTemplate('Hi {name},', 'Jo'), 'Hi {name},');
});

test('plain text: the raw message is byte for byte what it was before designed emails', () => {
  const { gs } = setup();
  // How gmailSend_ put a message together before the design was added, kept here as the reference.
  const before = (m) => {
    const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
    const enc = (t) => '=?UTF-8?B?' + b64(t) + '?=';
    const head = ['From: ' + (m.name ? enc(m.name) + ' <' + m.from + '>' : m.from), 'To: ' + m.to];
    if (m.replyTo) head.push('Reply-To: ' + m.replyTo);
    head.push('Subject: ' + enc(String(m.subject).replace(/[\r\n]+/g, ' ')), 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64');
    return head.join('\r\n') + '\r\n\r\n' + b64(m.body).replace(/(.{76})/g, '$1\r\n');
  };
  const m = { from: 'owner@unitegps.com', name: 'Sam Owner', replyTo: 'owner@unitegps.com', to: 'jo@example.org', subject: 'Checking in: café\nround 2', body: 'Hi Jo,\n\nHow’s it going?\n\nThanks,\nSam' };
  // 57 characters fill exactly one line of base64.
  for (const x of [m, { ...m, name: '', replyTo: '' }, { ...m, body: 'x'.repeat(57) }, { ...m, body: 'long ✓ '.repeat(80) }, { ...m, html: '' }, { ...m, html: undefined }]) {
    gs.ctx.gmailSend_(x);
    assert.equal(gs.gmail.at(-1).raw, before(x));
  }
});
