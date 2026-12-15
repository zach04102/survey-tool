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
  assert.match(conf.subject, /^Your move to yellow\. is set for March 20\d\d$/);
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
