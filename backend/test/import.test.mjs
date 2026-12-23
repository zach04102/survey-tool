// Checks pasted surveys (app/src/admin/importSurvey.ts) and the send window's fingerprint (sendSig.ts) from Node.
// It builds just those files with the app's own Vite, so the app's packages must be installed first. Run from the repo root:
//   (cd app && npm ci) && node --test backend/test/import.test.mjs
// Kept apart from backend.test.mjs on purpose: the deploy workflows run that file without installing the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../../app/', import.meta.url));
const out = mkdtempSync(join(tmpdir(), 'import-survey-'));
const build = async (name) => {
  execFileSync('npx', ['vite', 'build', '--ssr', `src/admin/${name}.ts`, '--outDir', join(out, name), '--logLevel', 'error'], { cwd: app, stdio: 'inherit' });
  return import(pathToFileURL(join(out, name, name + '.js')).href);
};
const { importSurvey, ImportError } = await build('importSurvey');
const { sendSig } = await build('sendSig');
const { copySurvey } = await build('templates');
test.after(() => rmSync(out, { recursive: true, force: true }));

const base = () => ({
  title: 'Customer check-in',
  sections: [{ title: 'Your check-in', fields: [
    { id: 'score', type: 'rating', label: 'How happy are you with UniteGPS?', short: 'Score', required: true, minLabel: 'Not happy', maxLabel: 'Very happy', lowAt: 3 },
    { id: 'why', type: 'textarea', label: 'What\'s the main reason for your score?', short: 'Why', showIf: { match: 'all', conds: [{ field: 'score', op: 'answered' }] } },
  ] }],
  emails: {
    invite: { subject: 'Checking in with {organization}', body: 'Hi {name},\n\n{link}\n\nThanks,\n{sender}' },
    reminder: { subject: 'Checking in again', body: 'Hi {name}, {link}' },
  },
});
const problems = (survey) => {
  try { importSurvey(JSON.stringify(survey), 'x', ''); return []; }
  catch (e) { assert.ok(e instanceof ImportError, String(e)); return e.problems; }
};

test('a pasted rating keeps its labels and low mark, and stores no options', () => {
  const s = importSurvey('Here you go:\n```json\n' + JSON.stringify(base()) + '\n```', 'check-in', '');
  assert.equal(s.id, 'check-in');
  assert.equal(s.status, 'draft');
  const score = s.sections[0].fields[0];
  assert.deepEqual(score, { id: 'score', type: 'rating', label: 'How happy are you with UniteGPS?', short: 'Score', required: true, minLabel: 'Not happy', maxLabel: 'Very happy', lowAt: 3 });
  assert.deepEqual(s.sections[0].fields[1].showIf, { match: 'all', conds: [{ field: 'score', op: 'answered' }] });
});

test('pasted invite and reminder emails are kept; a survey without them gets none', () => {
  const s = importSurvey(JSON.stringify(base()), 'check-in', '');
  assert.deepEqual(s.emails.invite, base().emails.invite);
  assert.deepEqual(s.emails.reminder, base().emails.reminder);
  const plain = base(); delete plain.emails;
  const p = importSurvey(JSON.stringify(plain), 'check-in', '');
  assert.equal(p.emails.invite, undefined);
  assert.equal(p.emails.reminder, undefined);
  assert.equal('invite' in p.emails, false);
});

test('a bad lowAt is a listed problem', () => {
  for (const bad of [0, 5, 2.5, 'low', '2.5', -1]) {
    const s = base(); s.sections[0].fields[0].lowAt = bad;
    const p = problems(s);
    assert.equal(p.length, 1, JSON.stringify(bad));
    assert.match(p[0], /lowAt .* whole number from 1 to 4/);
  }
  for (const good of [1, 2, 3, 4, '4']) {
    const s = base(); s.sections[0].fields[0].lowAt = good;
    assert.equal(importSurvey(JSON.stringify(s), 'x', '').sections[0].fields[0].lowAt, Number(good));
  }
  const none = base(); delete none.sections[0].fields[0].lowAt;
  assert.equal('lowAt' in importSurvey(JSON.stringify(none), 'x', '').sections[0].fields[0], false);
});

test('rules that point at a rating accept only 1 to 5, as text or numbers', () => {
  const withRule = (value, op = 'is') => { const s = base(); s.sections[0].fields[1].showIf = { match: 'all', conds: [{ field: 'score', op, value }] }; return s; };
  assert.match(problems(withRule('6'))[0], /checks for "6".*is a rating: use 1, 2, 3, 4 or 5/);
  assert.equal(problems(withRule(6)).length, 1);
  assert.equal(problems(withRule('0')).length, 1);
  assert.equal(problems(withRule('happy', 'isNot')).length, 1);
  assert.equal(problems(withRule('3.5')).length, 1);
  assert.deepEqual(problems(withRule('2')), []);
  // A number is fine and is kept as the text the page compares against.
  assert.deepEqual(importSurvey(JSON.stringify(withRule(4)), 'x', '').sections[0].fields[1].showIf.conds[0], { field: 'score', op: 'is', value: '4' });
  assert.deepEqual(problems(withRule(5, 'isNot')), []);
});

test('the low-score alert setting is kept when present, and left out when it isn\'t', () => {
  const s = base();
  s.emails.lowScore = { enabled: true, to: 'owner@unitegps.com' };
  assert.deepEqual(importSurvey(JSON.stringify(s), 'x', '').emails.lowScore, { enabled: true, to: 'owner@unitegps.com' });
  s.emails.lowScore = { enabled: false };
  assert.deepEqual(importSurvey(JSON.stringify(s), 'x', '').emails.lowScore, { enabled: false, to: '' });
  s.emails.lowScore = { to: 'owner@unitegps.com' };
  assert.equal(importSurvey(JSON.stringify(s), 'x', '').emails.lowScore.enabled, true, 'missing means on');
  assert.equal('lowScore' in importSurvey(JSON.stringify(base()), 'x', '').emails, false);
  // {owner} and {booking_link} pass through untouched, in emails and in the finish-screen button.
  const b = base();
  b.emails.invite.body += '\n{booking_link}\n{owner}';
  b.done = { link: { enabled: true, label: 'Book a call', url: '{booking_link}' } };
  const out = importSurvey(JSON.stringify(b), 'x', '');
  assert.ok(out.emails.invite.body.endsWith('{booking_link}\n{owner}'));
  assert.deepEqual(out.done.link, { enabled: true, label: 'Book a call', url: '{booking_link}' });
});

test('"Skip customers on hold" is kept only when the pasted survey says exactly true', () => {
  assert.equal('followHolds' in importSurvey(JSON.stringify(base()), 'x', ''), false);
  for (const v of [false, 'true', 1, null, 'yes']) {
    assert.equal('followHolds' in importSurvey(JSON.stringify({ ...base(), followHolds: v }), 'x', ''), false, JSON.stringify(v));
  }
  assert.equal(importSurvey(JSON.stringify({ ...base(), followHolds: true }), 'x', '').followHolds, true);
});

test('the example check-in (docs/example-check-in-survey.md) comes in whole', () => {
  const doc = readFileSync(new URL('../../docs/example-check-in-survey.md', import.meta.url), 'utf8');
  const s = importSurvey(doc, 'customer-check-in', '');
  assert.equal(s.title, 'Customer check-in');
  assert.equal(s.status, 'draft');
  assert.equal(s.followHolds, true);
  assert.equal(s.brand, 'UniteGPS');
  const [score, why, improve] = s.sections[0].fields;
  assert.deepEqual([score.type, score.required, score.minLabel, score.maxLabel, score.lowAt, 'options' in score], ['rating', true, 'Not happy', 'Very happy', 3, false]);
  assert.deepEqual(why.showIf, { match: 'all', conds: [{ field: 'score', op: 'answered' }] });
  assert.deepEqual([why.type, improve.type, improve.short], ['textarea', 'textarea', 'Do better']);
  assert.deepEqual(s.done.link, { enabled: true, label: 'Book a 15-minute call', url: '{booking_link}' });
  assert.equal(s.done.showSummary, false);
  assert.equal(s.emails.confirmation.enabled, false);
  assert.deepEqual([s.emails.notification.enabled, s.emails.notification.to, s.emails.notification.subject], [true, 'zach@unitegps.com', 'Check-in: {organization} ({score})']);
  assert.deepEqual(s.emails.lowScore, { enabled: true, to: 'zach@unitegps.com' });
  assert.equal(s.emails.invite.subject, 'Checking in with {organization}');
  for (const kind of ['invite', 'reminder']) {
    const body = s.emails[kind].body;
    assert.ok(body.includes('{link}') && body.includes('{booking_link}') && body.endsWith('Thanks,\n{owner}'), kind);
  }
});

test('the email design is kept with its labels, and an unknown one is a listed problem', () => {
  const doc = readFileSync(new URL('../../docs/example-check-in-survey.md', import.meta.url), 'utf8');
  const s = importSurvey(doc, 'x', '');
  assert.deepEqual(s.emails.design, { style: 'unitegps', bookingLabel: 'Book a 15-minute call' });
  assert.deepEqual(copySurvey(s, 'y', 'Y').emails.design, s.emails.design, 'a copy keeps it');
  assert.equal('design' in importSurvey(JSON.stringify(base()), 'x', '').emails, false);
  const both = base(); both.emails.design = { style: 'unitegps', linkLabel: ' Start ', bookingLabel: '', color: 'red' };
  assert.deepEqual(importSurvey(JSON.stringify(both), 'x', '').emails.design, { style: 'unitegps', linkLabel: 'Start' });
  for (const bad of [{ style: 'yellow' }, {}, 'unitegps', true]) {
    const b = base(); b.emails.design = bad;
    const p = problems(b);
    assert.equal(p.length, 1, JSON.stringify(bad));
    assert.match(p[0], /email design/);
  }
});

test('send window: a design change needs a new test; a plain-text survey ignores all of it', () => {
  const owners = [{ name: 'Sam Owner', email: 'owner@unitegps.com', ok: true, bookingLink: '', note: '', title: 'Customer Success' }];
  const sig = (survey, over = {}) => sendSig({ survey, kind: 'invite', from: 'owner@unitegps.com', fromName: 'Sam', replyTo: '', toOwners: false, owners, ...over });
  const make = (design) => { const s = { ...importSurvey(JSON.stringify(base()), 'x', ''), submitLabel: 'Send' }; if (design) s.emails.design = { style: 'unitegps' }; return s; };
  const changes = {
    label: (s) => { s.sections[0].fields[0].label = 'New wording?'; },
    minLabel: (s) => { s.sections[0].fields[0].minLabel = 'Bad'; },
    maxLabel: (s) => { s.sections[0].fields[0].maxLabel = 'Good'; },
    submitLabel: (s) => { s.submitLabel = 'Finish'; },
  };
  const retitled = { owners: [{ ...owners[0], title: 'Support' }] };
  const designed = sig(make(true)), plain = sig(make(false));
  assert.notEqual(designed, plain);
  for (const [name, change] of Object.entries(changes)) {
    const d = make(true); change(d); assert.notEqual(sig(d), designed, name);
    const p = make(false); change(p); assert.equal(sig(p), plain, name + ' in plain text');
  }
  for (const key of ['linkLabel', 'bookingLabel']) { const d = make(true); d.emails.design[key] = 'Go'; assert.notEqual(sig(d), designed, key); }
  assert.notEqual(sig(make(true), retitled), designed, 'title');
  assert.equal(sig(make(false), retitled), plain, 'title in plain text');
  // FYIs are never designed.
  assert.equal(sig(make(true), { kind: 'fyi' }), sig(make(false), { kind: 'fyi' }));
});
