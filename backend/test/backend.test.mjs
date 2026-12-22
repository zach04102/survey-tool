// Runs Code.gs against an in-memory copy of the spreadsheet. Run from the repo root:
//   node scripts/build-gs.mjs && node --test backend/test/
import test from 'node:test';
import assert from 'node:assert/strict';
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
