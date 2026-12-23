/**
 * Survey tool — Apps Script backend
 *
 * DO NOT EDIT Code.gs DIRECTLY. It is built from backend/Code.src.gs by `node scripts/build-gs.mjs`,
 * which inlines the shared survey logic (app/src/survey/core.js) and the starter survey.
 * Edit the source files, rebuild, and commit Code.gs: pushing to main deploys it (.github/workflows/apps-script.yml).
 * Edits made in the Apps Script editor are overwritten by the next deploy.
 *
 * Bound to the hub spreadsheet. Tabs:
 *   Surveys    — one row per survey: id, title, status, the tabs it uses, and its full definition (JSON)
 *   Settings   — Key / Value pairs shared by all surveys (PAGE_URL, ...)
 *   <survey> Recipients — Token | Organization | Name | Email | Link | Status | Submitted at | Invited at | Reminded at | CC | FYI sent at
 *                         | First opened at | Last opened at | Visits | Started at
 *   <survey> Responses  — Submitted at | Updated at | Token | <org label> | one column per question
 * A rating question (1 to 5) is saved as a real number, so AVERAGE and other formulas work on its column.
 *   Owners     — Name | Email | Booking link | Title (optional). Your team, filled in by hand. Shared by every survey.
 *   Customers  — Customer | Owner | On hold | Hold reason | Held by | Held at. Written by the app; hand edits are obeyed too.
 * Owners and customers: a customer is matched to a Recipients row by its organization name, ignoring capitals and
 * extra spaces, so an owner applies in every survey that lists the customer. An owner is usable only when the
 * name is in Owners with a valid ADMIN_DOMAIN email; a booking link counts only when it starts with https://.
 * Emails can use {owner} and {booking_link}, replies can go to each customer's owner, and a low rating emails
 * the owner. If the two tabs don't exist yet, everything works as if nobody had an owner or a hold.
 * Holds: a customer can be put on hold (Recipients > a row's menu > Put on hold). A hold is stored once per
 * customer, but ONLY surveys with "Skip customers on hold" turned on (followHolds: true in the definition; meant
 * for check-ins) act on it. Every other survey ignores holds, so the yellow. sign-up still goes to held districts.
 * In a survey that follows the hold list, a held customer is skipped by invites, reminders and FYIs ("On hold"),
 * left out of "Copy all links", and its Link cell in the Sheet reads "ON HOLD - do not send". A hold doesn't
 * close the survey: someone who already has their link can still answer. Change holds in the app. A hold typed
 * into the Customers tab (any text under On hold except blank, no or false) stops the app's sending right away,
 * but the Link cells catch up only at the next list save or "Set up / update tabs".
 * Each Recipients tab also gets read-only copies: "Owner (from Customers tab)" in every survey, and
 * "On hold (from Customers tab)" in surveys that follow the hold list (see syncCustomers_).
 * Designed emails: a survey with emails.design = { style: 'unitegps', linkLabel?, bookingLabel? } sends its invites and
 * reminders as plain text plus a designed HTML version (emailHtml in core.js). Missing means plain text only. An
 * owner's Title shows under their name in the sign-off; setup doesn't add that column. Score buttons open the
 * person's link with &score=1 to 5: the page fills the score in, and a click alone never saves an answer.
 * Link-open tracking (the last four Recipients columns): First opened at is set the first time the link's page
 * loads, Last opened at and Visits on each visit (a new visit = more than 30 minutes after the last one), and
 * Started at on the first answer change. Nothing is recorded for a survey that isn't Open, an invalid link, or
 * a preview (&preview=1, added to test emails and "Open their link"). No IP, browser or device is ever stored.
 * Columns are found by their header text, so you can reorder them or add your own (e.g. "Assigned to");
 * the script never overwrites columns it doesn't own.
 *
 * Web app (Deploy > Manage deployments; Execute as: Me; Who has access: Anyone):
 *   GET  ?api=load&d=<token>[&preview=1]     -> the survey and saved answers for one link (records the open)
 *   POST {action:'submit', token, data}      -> save answers, send emails
 *   POST {action:'started', token, preview}  -> note the first answer change; always answers {ok:true}
 *   GET  ?api=adminConfig                    -> Google sign-in settings for the admin page (no secrets)
 *   POST {action:'admin', idToken|key, op, ...} -> builder, recipients, responses
 *
 * Admin sign-in: Google sign-in (an ID token from a unitegps.com account listed in ADMIN_EMAILS), or the
 * admin key while ALLOW_ADMIN_KEY is TRUE. See README > Google sign-in.
 */

var TABS = { surveys: 'Surveys', settings: 'Settings', owners: 'Owners', customers: 'Customers' };
var OWNER_HEADERS = ['Name', 'Email', 'Booking link'];
var CUSTOMER_HEADERS = ['Customer', 'Owner', 'On hold', 'Hold reason', 'Held by', 'Held at'];
/** Read-only copies written into Recipients tabs by syncCustomers_. Not part of RECIPIENT_COLS on purpose. */
var OWNER_COPY_HEADER = 'Owner (from Customers tab)';
var HOLD_COPY_HEADER = 'On hold (from Customers tab)';
/** What a held customer's Link cell says in a survey that follows the hold list. */
var HOLD_LINK_TEXT = 'ON HOLD - do not send';
var SURVEY_HEADERS = ['ID', 'Title', 'Status', 'Recipients tab ID', 'Responses tab ID', 'Updated', 'Definition'];
var RECIPIENT_COLS = {
  token: ['Token'],
  organization: ['Organization', 'District'],
  name: ['Name', 'Contact name'],
  email: ['Email', 'Contact email'],
  link: ['Link'],
  status: ['Status'],
  submitted: ['Submitted at'],
  invited: ['Invited at'],
  reminded: ['Reminded at'],
  cc: ['CC'],
  fyi: ['FYI sent at'],
  firstOpened: ['First opened at'],
  lastOpened: ['Last opened at'],
  visits: ['Visits'],
  started: ['Started at']
};
/** Link-open tracking columns, in the order they are added. */
var TRACK_HEADERS = ['First opened at', 'Last opened at', 'Visits', 'Started at'];
var RECIPIENT_HEADERS = ['Token', 'Organization', 'Name', 'Email', 'Link', 'Status', 'Submitted at', 'Invited at', 'Reminded at', 'CC', 'FYI sent at'].concat(TRACK_HEADERS);
/** Opening the link again counts as a new visit only after this long. */
var VISIT_GAP_MINUTES = 30;
var SEND_LOG_TAB = 'Send log';
var SEND_LOG_HEADERS = ['Sent at', 'Survey', 'Kind', 'Sent by', 'From', 'To', 'Organization', 'Result'];
/** Reminders skip anyone reminded more recently than this. */
var REMINDER_GAP_DAYS = 3;
/** A test email counts for this long. */
var TEST_VALID_HOURS = 24;
var DEFAULT_SETTINGS = [
  ['PAGE_URL', 'https://zach04102.github.io/survey-tool/', 'Address of the survey page. Links are built from it.'],
  ['ADMIN_URL', 'https://zach04102.github.io/survey-tool/#/admin', 'Address of the admin side.'],
  ['GOOGLE_CLIENT_ID', '', 'OAuth client ID for admin sign-in (Google Cloud > APIs & Services > Credentials). Blank turns Google sign-in off.'],
  ['ADMIN_DOMAIN', 'unitegps.com', 'Google Workspace domain every admin must belong to.'],
  ['ADMIN_EMAILS', 'zach@unitegps.com', 'Who can sign in to the admin side with Google (comma-separated).'],
  ['ALLOW_ADMIN_KEY', 'TRUE', 'TRUE lets the admin key still work. Set FALSE once Google sign-in works.'],
  ['SENDING_ENABLED', 'FALSE', 'Master switch for invite and reminder emails. Keep FALSE until you are ready to send; set it back to FALSE when done.'],
  ['MAX_PER_SEND', '50', 'Most emails one click of Send can send.']
];
var MAX_DEFINITION = 49000; // a Sheet cell holds 50,000 characters

/* ---------- Menu and setup ---------- */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Survey tool')
    .addItem('Set up / update tabs', 'setupSurveyTool')
    .addItem('Show admin key', 'showAdminKey')
    .addItem('Make a new admin key', 'resetAdminKey')
    .addToUi();
}

/**
 * Run once after pasting this code (Extensions > Apps Script, pick setupSurveyTool, Run). Safe to run again.
 * Creates the Surveys tab, moves the yellow. sign-up in as the first survey (reusing its Districts and
 * Responses tabs and tokens), and creates the admin key.
 */
function setupSurveyTool() {
  REQ_ = {};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  ensureTab_(ss, TABS.surveys, SURVEY_HEADERS);
  var settings = ensureTab_(ss, TABS.settings, ['Key', 'Value', 'Notes']);
  var existing = settings.getLastRow() > 1
    ? settings.getRange(2, 1, settings.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]).trim(); })
    : [];
  var missing = DEFAULT_SETTINGS.filter(function (r) { return existing.indexOf(r[0]) === -1; });
  if (missing.length) settings.getRange(settings.getLastRow() + 1, 1, missing.length, 3).setValues(missing);

  if (!findSurveyRow_(STARTER_SURVEY.id)) migrateYellow_(ss);
  // Every existing survey's Recipients tab gets the link-open tracking columns.
  allSurveyRows_().forEach(function (s) {
    var rec = sheetById_(s.recipientsId);
    if (rec) ensureColumns_(rec, TRACK_HEADERS);
  });
  ensureTab_(ss, SEND_LOG_TAB, SEND_LOG_HEADERS);
  // Shared by every survey: the team (filled in by hand) and each customer's owner and hold.
  ensureTab_(ss, TABS.owners, OWNER_HEADERS);
  ensureTab_(ss, TABS.customers, CUSTOMER_HEADERS);
  // Brings every Recipients tab's owner and hold copies (and held Link cells) up to date with the Customers tab.
  withLock_(function () { syncCustomers_(); });
  // Asks for Gmail permission here (in the Sheet) rather than failing later on the admin page.
  try { sendAsList_(); } catch (e) { Logger.log('Gmail not ready: ' + e); }

  var key = adminKey_();
  var msg = 'Survey tool is set up.\n\nAdmin key (keep it private):\n' + key +
    '\n\nAdmin page: ' + (getSettings_().ADMIN_URL || '');
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { Logger.log(msg); }
}

/** The yellow. sign-up becomes the first survey, keeping its Districts and Responses tabs (and tokens). */
function migrateYellow_(ss) {
  var def = JSON.parse(JSON.stringify(STARTER_SURVEY));
  var legacy = getSettings_();
  if (legacy.FORM_OPEN && String(legacy.FORM_OPEN).toUpperCase() !== 'TRUE') def.status = 'closed';
  var rec = ss.getSheetByName('Districts') || createTab_(ss, def.title + ' · Recipients', RECIPIENT_HEADERS);
  var resp = ss.getSheetByName('Responses') || createTab_(ss, def.title + ' · Responses', responseHeaders_(def));
  saveSurveyRow_(def, rec.getSheetId(), resp.getSheetId());
}

function adminKey_() {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('ADMIN_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    props.setProperty('ADMIN_KEY', key);
  }
  return key;
}

function showAdminKey() {
  var msg = 'Admin key (keep it private):\n' + adminKey_();
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { Logger.log(msg); }
}

/** Signs out everyone who saved the old key. */
function resetAdminKey() {
  PropertiesService.getScriptProperties().deleteProperty('ADMIN_KEY');
  showAdminKey();
}

/* ---------- Web app ---------- */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Things read once per request (settings, the Surveys tab). Reset at the start of every request. */
var REQ_ = {};

function doGet(e) {
  REQ_ = {};
  var p = (e && e.parameter) || {};
  if (p.api === 'adminConfig') {
    var cfg = getSettings_();
    return json_({ clientId: setting_(cfg, 'GOOGLE_CLIENT_ID'), domain: setting_(cfg, 'ADMIN_DOMAIN'), allowKey: keyAllowed_(cfg) });
  }
  if (p.api === 'load') {
    try { return json_(loadForToken_(String(p.d || '').trim(), isPreview_(p.preview))); }
    catch (err) { return json_({ view: 'error', error: String((err && err.message) || err) }); }
  }
  // Anyone opening the /exec address itself is sent to the survey page.
  var url = String(getSettings_().PAGE_URL || '').trim();
  var target = url + (p.d ? '?d=' + encodeURIComponent(p.d) : '');
  return HtmlService.createHtmlOutput(
    '<p>Opening the survey&hellip; <a href="' + target.replace(/"/g, '&quot;') + '" target="_top">Continue</a></p>' +
    '<script>window.top.location.href=' + JSON.stringify(target) + ';</script>'
  ).setTitle('Survey');
}

function doPost(e) {
  REQ_ = {};
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'admin') return json_(admin_(body));
    // Must come before the fallback below, which treats any other action as a submit.
    if (body.action === 'started') {
      try { started_(String(body.token || '').trim(), isPreview_(body.preview)); }
      catch (err2) { console.error('Start not recorded: ' + err2); }
      return json_({ ok: true });
    }
    // Older pages post { token, data } with no action.
    return json_(submit_(String(body.token || '').trim(), body.data || {}));
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

/** Our own clicks (test emails, "Open their link") carry preview=1 and are never recorded. */
function isPreview_(v) {
  return v === true || v === 1 || String(v || '') === '1' || String(v || '').toLowerCase() === 'true';
}

/** Survey, recipient and saved answers for one link. Email settings never leave the server. */
function loadForToken_(token, preview) {
  var found = findToken_(token);
  if (!found) return { view: 'invalid', token: '', survey: null, recipient: null, existing: null };
  var pub = publicSurvey_(found.survey);
  if (found.survey.status !== 'open') return { view: 'closed', token: '', survey: pub, recipient: null, existing: null };
  var out = {
    view: 'form',
    token: token,
    survey: pub,
    recipient: { name: found.recipient.name, email: found.recipient.email, organization: found.recipient.organization },
    existing: readResponse_(found.survey, found.responses, token)
  };
  // The owner's name and booking link go to the page only when the survey uses {owner} or {booking_link},
  // and never their email. A problem here must never get in the way of showing the form.
  try {
    if (usesOwnerVars(JSON.stringify(pub))) {
      var owner = ownerFor_(found.recipient.organization);
      if (owner.ok) { out.recipient.owner = owner.name; out.recipient.bookingLink = owner.bookingLink; }
    }
  } catch (err0) { console.error('Owner not added: ' + err0); }
  // Recording the open must never get in the way of showing the form.
  if (!preview) {
    try { recordOpen_(found); } catch (err) { console.error('Open not recorded: ' + err); }
  }
  return out;
}

/* ---------- Link-open tracking ---------- */

/** A cell's real value as a time in ms, or 0 when it's empty or not a date. */
function cellTime_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? 0 : v.getTime();
  return 0;
}

/**
 * Notes that a link's page was loaded: First opened at (once), and Last opened at + Visits when this is a new
 * visit (the first one, or more than VISIT_GAP_MINUTES after the last). No lock: a rare lost count is fine,
 * a slow or failed page load is not. Only the cells that change are written, so columns sitting between
 * them are never touched. Does nothing if the columns aren't there yet.
 */
function recordOpen_(found) {
  var sh = found.recipientsSheet, c = found.cols;
  if (!c.firstOpened || !c.lastOpened || !c.visits) return;
  var lo = Math.min(c.firstOpened, c.lastOpened, c.visits);
  var hi = Math.max(c.firstOpened, c.lastOpened, c.visits);
  var cur = sh.getRange(found.recipientRow, lo, 1, hi - lo + 1).getValues()[0];
  var at = function (col) { return cur[col - lo]; };
  var now = new Date();
  var changes = [];
  var first = at(c.firstOpened);
  if (first === '' || first === null) changes.push([c.firstOpened, now]);
  var last = cellTime_(at(c.lastOpened));
  if (!last || now.getTime() - last > VISIT_GAP_MINUTES * 60000) {
    changes.push([c.lastOpened, now]);
    changes.push([c.visits, (parseInt(at(c.visits), 10) || 0) + 1]);
  }
  if (!changes.length) return;
  changes.sort(function (a, b) { return a[0] - b[0]; });
  // One write per run of side-by-side columns; with the standard layout that is a single write.
  var run = [changes[0]];
  var flush = function () {
    sh.getRange(found.recipientRow, run[0][0], 1, run.length).setValues([run.map(function (x) { return x[1]; })]);
  };
  for (var i = 1; i < changes.length; i++) {
    if (changes[i][0] === run[run.length - 1][0] + 1) run.push(changes[i]);
    else { flush(); run = [changes[i]]; }
  }
  flush();
}

/** Notes the first answer change for a link. Sets Started at once; never saves answers or sends anything. */
function started_(token, preview) {
  if (preview) return;
  var found = findToken_(token);
  if (!found || found.survey.status !== 'open') return;
  var c = found.cols;
  if (!c.started || String(found.line[c.started - 1] || '').trim() !== '') return;
  found.recipientsSheet.getRange(found.recipientRow, c.started).setValue(new Date());
}

function publicSurvey_(def) {
  var copy = JSON.parse(JSON.stringify(def));
  delete copy.emails;
  delete copy.followHolds;
  return copy;
}

/* ---------- Submit ---------- */

function submit_(token, data) {
  var found = findToken_(token);
  if (!found) throw new Error('This link is not valid. Please use the link from your email.');
  var survey = found.survey;
  if (survey.status !== 'open') throw new Error('This survey is closed right now.');

  var answers = cleanAnswers(survey, data);
  var problems = validate(survey, answers);
  if (problems.length) throw new Error(problems.map(function (p) { return p[1]; }).join(' '));

  // The owner is looked up only when something needs it: a low score, or text that uses {owner} / {booking_link}.
  var lows = lowScores(survey, answers);
  var recipient = found.recipient, customer = null;
  if (lows.length || usesOwnerVars(JSON.stringify(survey))) {
    try {
      customer = customerFor_(found.recipient.organization);
      if (customer.owner.ok) {
        recipient = { organization: recipient.organization, name: recipient.name, email: recipient.email,
          owner: customer.owner.name, bookingLink: customer.owner.bookingLink };
      }
    } catch (err0) { console.error('Owner not found: ' + err0); }
  }

  var before = null;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // The answer saved before this one decides whether a low score is news (see lowScoreAlert_).
    if (lows.length) { try { before = readResponse_(survey, found.responses, token); } catch (err1) { console.error('Earlier answer not read: ' + err1); } }
    writeResponse_(survey, found, token, answers);
  } finally {
    lock.releaseLock();
  }

  try { sendEmails_(survey, recipient, answers); } catch (err) { console.error('Email failed: ' + err); }
  // On its own: a failed alert never affects the submit or the other emails.
  try { lowScoreAlert_(survey, found.recipient, customer, answers, before, lows); } catch (err2) { console.error('Low-score alert failed: ' + err2); }
  return { ok: true };
}

function writeResponse_(survey, found, token, answers) {
  var sh = found.responses;
  var cols = ensureColumns_(sh, responseHeaders_(survey));
  var width = Math.max(sh.getLastColumn(), 1);
  var row = findRowByValue_(sh, cols['Token'], token);
  var now = new Date();
  var values = row ? sh.getRange(row, 1, 1, width).getValues()[0] : new Array(width).join('.').split('.').map(function () { return ''; });

  values[cols['Submitted at'] - 1] = row ? (values[cols['Submitted at'] - 1] || now) : now;
  values[cols['Updated at'] - 1] = now;
  values[cols['Token'] - 1] = token;
  values[cols[orgHeader_(survey)] - 1] = found.recipient.organization;
  inputFields(survey).forEach(function (f) {
    var c = cols[shortLabel(f)];
    if (!c) return;
    var shownNow = fieldShown(survey, f, answers);
    var v = shownNow ? answers[f.id] : (isListField(f) ? [] : '');
    // A rating is saved as a real number (4, not the text '4), so formulas like AVERAGE work.
    if (f.type === 'rating') { values[c - 1] = ratingValue(v) ? Number(ratingValue(v)) : ''; return; }
    var text = Array.isArray(v) ? v.map(function (x) { return optionLabel(f, x); }).join(', ')
      : (f.type === 'tiles' || f.type === 'radio') ? optionLabel(f, v) : String(v || '');
    values[c - 1] = asText_(text);
  });

  if (row) sh.getRange(row, 1, 1, width).setValues([values]);
  else sh.getRange(sh.getLastRow() + 1, 1, 1, width).setValues([values]);

  var rc = recipientCols_(found.recipientsSheet);
  if (rc.status) found.recipientsSheet.getRange(found.recipientRow, rc.status).setValue('Submitted');
  if (rc.submitted) found.recipientsSheet.getRange(found.recipientRow, rc.submitted).setValue(now);
}

/** Keep the Sheet from treating answers as formulas or numbers. */
function asText_(s) {
  s = String(s || '');
  if (!s) return '';
  if (/^[=+\-@]/.test(s) || /^\d{4}-\d{2}-\d{2}$/.test(s) || /^[\d.,\s()+-]+$/.test(s)) return "'" + s;
  return s;
}

/** Saved answers for a token, turned back into values the page understands. */
function readResponse_(survey, sh, token) {
  if (!sh || sh.getLastRow() < 2) return null;
  var head = headerMap_(sh);
  var row = findRowByValue_(sh, head['Token'], token);
  if (!row) return null;
  var v = sh.getRange(row, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  var out = {};
  inputFields(survey).forEach(function (f) {
    var c = head[shortLabel(f)];
    var text = c ? String(v[c - 1]).replace(/^'/, '') : '';
    if (isListField(f)) {
      var parts = text ? splitList_(f, text) : [];
      out[f.id] = parts.map(function (label) { return valueForLabel_(f, label); });
    } else if (f.type === 'rating') {
      out[f.id] = ratingValue(text);
    } else if (f.type === 'tiles' || f.type === 'radio') {
      out[f.id] = text ? valueForLabel_(f, text) : '';
    } else {
      out[f.id] = text;
    }
  });
  return out;
}

/** Split "A, B" back into options, even when an option itself contains ", ". */
function splitList_(f, text) {
  var labels = (f.options || []).map(function (o) { return o.label; }).sort(function (a, b) { return b.length - a.length; });
  var out = [], rest = text;
  while (rest) {
    var hit = null;
    for (var i = 0; i < labels.length; i++) if (rest.indexOf(labels[i]) === 0) { hit = labels[i]; break; }
    if (!hit) { var cut = rest.indexOf(', '); hit = cut === -1 ? rest : rest.slice(0, cut); }
    out.push(hit);
    rest = rest.slice(hit.length).replace(/^,\s*/, '');
  }
  return out;
}

function valueForLabel_(f, label) {
  var opts = f.options || [];
  for (var i = 0; i < opts.length; i++) if (opts[i].label === label || opts[i].value === label) return opts[i].value;
  return label;
}

/* ---------- Emails ---------- */

function sendEmails_(survey, recipient, answers) {
  var em = survey.emails;
  if (!em) return;
  var vars = templateVars(survey, recipient);
  var fill = function (t) { return fillTemplate(t, survey, answers, vars); };
  var summary = summaryRows(survey, answers, recipient, []).map(function (r) { return r[0] + ': ' + r[1]; }).join('\n');

  var c = em.confirmation;
  if (c && c.enabled) {
    var to = String(answers[c.toField] || recipient.email || '').trim();
    if (EMAIL_RE.test(to)) {
      var body = fill(pickVariant(c.body, answers));
      if (c.includeSummary) body += '\n\nYour answers:\n' + summary;
      MailApp.sendEmail({
        to: to,
        replyTo: String(c.replyTo || '').trim() || undefined,
        name: String(c.fromName || '').trim() || undefined,
        subject: fill(c.subject) || survey.title,
        body: body
      });
    }
  }

  var n = em.notification;
  if (n && n.enabled && String(n.to || '').trim()) {
    var head = (recipient.organization || recipient.name || 'Someone') + ' answered "' + survey.title + '".';
    MailApp.sendEmail({
      to: String(n.to).trim(),
      name: 'Survey tool',
      subject: fill(n.subject) || ('New response: ' + survey.title),
      body: head + '\n\n' + summary + '\n\n' + ss_().getUrl()
    });
  }
}

/** The valid addresses in a comma-separated list, joined back with commas. */
function validEmails_(text) {
  return String(text || '').split(/[,;\s]+/).filter(function (x) { return EMAIL_RE.test(x); }).join(', ');
}

/**
 * Emails the customer's owner when a submitted rating is low. With no usable owner it goes to the survey's
 * fallback address (emails.lowScore.to), then its "To your team" address. One alert per submission, even with
 * two low ratings. Answering again with the same low score sends nothing; a different low score does.
 * No reply-to, so nobody replies to the customer by accident. emails.lowScore missing means on.
 */
function lowScoreAlert_(survey, recipient, customer, answers, before, lows) {
  if (!lows || !lows.length) return;
  var em = survey.emails || {};
  var ls = em.lowScore || {};
  if (ls.enabled === false) return;
  var news = lows.some(function (x) { return !before || ratingValue(before[x.field.id]) !== x.value; });
  if (!news) return;
  var owner = customer ? customer.owner : null;
  var to = owner && owner.ok ? owner.email : (validEmails_(ls.to) || validEmails_((em.notification || {}).to));
  if (!to) return;
  var who = recipient.organization || recipient.name || 'Someone';
  var lines = [who + ' gave a low score on "' + survey.title + '".', '',
    'Who answered: ' + (recipient.name || '(no name)') + (recipient.email ? ' <' + recipient.email + '>' : ''),
    'Owner: ' + (owner && owner.ok ? owner.name : 'No owner yet')];
  if (customer && customer.hold) lines.push('On hold: ' + (customer.reason || '(no reason given)'));
  lines.push('', 'Their answers:',
    summaryRows(survey, answers, recipient, []).map(function (r) { return r[0] + ': ' + r[1]; }).join('\n'),
    '', ss_().getUrl());
  MailApp.sendEmail({
    to: to,
    name: 'Survey tool',
    subject: 'Low score: ' + who + ', ' + displayValue(lows[0].field, lows[0].value),
    body: lines.join('\n')
  });
}

/* ---------- Owners and customers ---------- */

/** A tab's rows as display text, with its header map. Null when the tab doesn't exist. */
function readTab_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) return null;
  var head = headerMap_(sh);
  var rows = sh.getLastRow() > 1 && sh.getLastColumn() > 0
    ? sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues() : [];
  return { sheet: sh, head: head, rows: rows };
}

/** The Owners tab as [{ name, email, booking }]. Read at most once per request; [] when the tab is missing. */
function owners_() {
  if (REQ_.owners) return REQ_.owners;
  var t = readTab_(TABS.owners);
  var out = [];
  if (t && t.head['Name']) {
    t.rows.forEach(function (r) {
      var get = function (h) { return t.head[h] ? String(r[t.head[h] - 1]).trim() : ''; };
      if (get('Name')) out.push({ name: get('Name'), email: get('Email'), booking: get('Booking link'), title: get('Title') });
    });
  }
  REQ_.owners = out;
  return out;
}

/**
 * The Customers tab: `list` has one entry per row, `byKey` one per customer (see customerKey). A customer listed
 * twice is merged: the first owner found, and one hold is enough. Read at most once per request; empty when the
 * tab is missing. Anything that writes to the tab clears REQ_.customers.
 */
function customers_() {
  if (REQ_.customers) return REQ_.customers;
  var t = readTab_(TABS.customers);
  var out = { list: [], byKey: {} };
  if (t && t.head['Customer']) {
    t.rows.forEach(function (r, i) {
      var get = function (h) { return t.head[h] ? String(r[t.head[h] - 1]).trim() : ''; };
      var key = customerKey(get('Customer'));
      if (!key) return;
      var c = { row: i + 2, key: key, name: get('Customer'), owner: get('Owner'), hold: isHoldText(get('On hold')),
        reason: get('Hold reason'), by: get('Held by'), at: get('Held at') };
      out.list.push(c);
      var m = out.byKey[key];
      if (!m) { out.byKey[key] = { key: key, name: c.name, owner: c.owner, hold: c.hold, reason: c.hold ? c.reason : '', by: c.hold ? c.by : '', at: c.hold ? c.at : '' }; return; }
      if (!m.owner) m.owner = c.owner;
      if (c.hold && !m.hold) { m.hold = true; m.reason = c.reason; m.by = c.by; m.at = c.at; }
    });
  }
  REQ_.customers = out;
  return out;
}

/** A customer's owner (see ownerInfo) for an organization name. */
function ownerFor_(organization) {
  return customerFor_(organization).owner;
}

/** A customer's owner and hold for an organization name. */
function customerFor_(organization) {
  var c = customers_().byKey[customerKey(organization)];
  return { owner: ownerInfo(owners_(), c ? c.owner : '', setting_(getSettings_(), 'ADMIN_DOMAIN')),
    hold: !!(c && c.hold), reason: c ? c.reason : '', by: c ? c.by : '', at: c ? c.at : '' };
}

/** The Owners tab for the admin side: each person with whether they are usable and why not. */
function ownersForAdmin_() {
  var domain = setting_(getSettings_(), 'ADMIN_DOMAIN');
  var seen = {};
  return owners_().filter(function (o) { var k = customerKey(o.name); if (seen[k]) return false; seen[k] = true; return true; })
    .map(function (o) { var i = ownerInfo(owners_(), o.name, domain); return { name: i.name, email: i.email, ok: i.ok, bookingLink: i.bookingLink, note: i.note, title: String(o.title || '') }; });
}

/** The Owners tab as text, for the test fingerprint: changing the tab needs a new test (see sendSig_). */
function ownersSig_() {
  return JSON.stringify(owners_().map(function (o) { return [o.name, o.email, o.booking]; }));
}

/**
 * Writes values for one customer in the Customers tab, by header: { 'Owner': 'Sam Owner' }. Every row of that
 * customer is updated; a customer not listed yet gets a new row. Creates the tab if it isn't there.
 */
function setCustomer_(name, patch) {
  var sh = ss_().getSheetByName(TABS.customers) || ensureTab_(ss_(), TABS.customers, CUSTOMER_HEADERS);
  var cols = ensureColumns_(sh, CUSTOMER_HEADERS);
  var key = customerKey(name);
  if (!key) return;
  var hits = [];
  if (sh.getLastRow() > 1) {
    sh.getRange(2, cols['Customer'], sh.getLastRow() - 1, 1).getDisplayValues().forEach(function (r, i) {
      if (customerKey(r[0]) === key) hits.push(i + 2);
    });
  }
  if (!hits.length) {
    var row = sh.getLastRow() + 1;
    sh.getRange(row, cols['Customer']).setValue(asText_(String(name).trim()));
    hits.push(row);
  }
  Object.keys(patch).forEach(function (h) {
    hits.forEach(function (row) {
      var v = patch[h];
      sh.getRange(row, cols[h]).setValue(typeof v === 'string' ? asText_(v) : v);
    });
  });
  REQ_.customers = null;
}

/**
 * Works out what a saved recipient list changes in the Customers tab, before anything is written:
 *  - a row that sends an `owner` different from the customer's current one sets it (a name that isn't in the
 *    Owners tab is refused, and so are two different owners for one customer);
 *  - renaming a customer in a saved row copies its owner and its hold to the new name when the new name has
 *    none, so a rename can never drop a hold.
 * Returns a list of [customer name, patch] for setCustomer_.
 */
function customerChanges_(rows, oldOrgByToken) {
  var cust = customers_();
  var owners = owners_();
  var sent = {};
  rows.forEach(function (r) {
    if (r.owner === undefined || r.owner === null) return;
    var org = String(r.organization || '').trim();
    var key = customerKey(org);
    var owner = String(r.owner).trim();
    if (!key) {
      if (owner) throw new Error('Add an organization name for ' + (r.name || r.email || 'the row') + ' before picking an owner.');
      return;
    }
    if (sent[key] && customerKey(sent[key].owner) !== customerKey(owner)) throw new Error('"' + org + '" is on the list with two different owners. Pick one owner for it.');
    if (!sent[key]) sent[key] = { name: org, owner: owner };
  });
  var changes = [];
  var pending = {};
  Object.keys(sent).forEach(function (key) {
    var cur = cust.byKey[key] ? cust.byKey[key].owner : '';
    if (customerKey(cur) === customerKey(sent[key].owner)) return;
    var name = sent[key].owner;
    if (name) {
      var hit = null;
      owners.forEach(function (o) { if (!hit && customerKey(o.name) === customerKey(name)) hit = o; });
      if (!hit) throw new Error('"' + name + '" isn\'t in the Owners tab. Add them there first.');
      name = hit.name;
    }
    changes.push([cust.byKey[key] ? cust.byKey[key].name : sent[key].name, { 'Owner': name }]);
    pending[key] = true;
  });
  rows.forEach(function (r) {
    var token = String(r.token || '').trim();
    if (!token || !Object.prototype.hasOwnProperty.call(oldOrgByToken, token)) return;
    var org = String(r.organization || '').trim();
    var from = customerKey(oldOrgByToken[token]), to = customerKey(org);
    if (!from || !to || from === to) return;
    var src = cust.byKey[from], dst = cust.byKey[to];
    if (!src) return;
    var patch = {};
    if (src.owner && !(dst && dst.owner) && !pending[to]) patch['Owner'] = src.owner;
    if (src.hold && !(dst && dst.hold)) {
      patch['On hold'] = 'Yes'; patch['Hold reason'] = src.reason; patch['Held by'] = src.by; patch['Held at'] = src.at;
    }
    if (Object.keys(patch).length) changes.push([dst ? dst.name : org, patch]);
  });
  return changes;
}

/**
 * Puts a customer on hold, or takes it off, from a survey that follows the hold list. Runs inside the lock.
 * Records who and when. The hold is the customer's, so it shows in every survey that follows the hold list.
 */
function setHold_(who, body) {
  var sv = requireSurvey_(body.id);
  if (sv.def.followHolds !== true) throw new Error('This survey doesn\'t follow the hold list. Turn on "Skip customers on hold" in Edit survey > Emails first.');
  var token = String(body.token || '').trim();
  var row = readRecipients_(sv).filter(function (r) { return r.token && r.token === token; })[0];
  if (!row) throw new Error('That person isn\'t on the saved list. Save the list, then try again.');
  if (!customerKey(row.organization)) throw new Error('Add an organization name first. A hold belongs to a customer.');
  if (body.hold) {
    setCustomer_(row.organization, { 'On hold': 'Yes', 'Hold reason': String(body.reason || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      'Held by': who.email || 'admin key', 'Held at': new Date() });
  } else {
    setCustomer_(row.organization, { 'On hold': '', 'Hold reason': '', 'Held by': '', 'Held at': '' });
  }
  syncCustomers_();
  return { ok: true, rows: readRecipients_(sv) };
}

/** Writes one column of a tab (rows 2 on) only when something in it would change. */
function writeColumn_(sh, col, values) {
  if (!col || !values.length) return;
  var range = sh.getRange(2, col, values.length, 1);
  var now = range.getDisplayValues();
  var same = values.every(function (v, i) { return String(now[i][0]) === String(v); });
  if (!same) range.setValues(values.map(function (v) { return [asText_(v)]; }));
}

/**
 * Brings the Recipients tabs in line with the Customers tab, so a hold shows where teammates (and their AI
 * assistants) read links. Call it inside the lock. It writes only these columns:
 *  - every survey: "Owner (from Customers tab)", a copy for reading only;
 *  - surveys that follow the hold list: also "On hold (from Customers tab)", and Link, which reads
 *    "ON HOLD - do not send" for a held customer and is otherwise the normal link built from the token;
 *  - other surveys: the On hold column is never added and Link cells are left alone. The one exception is a
 *    survey whose setting was turned off: any Link cell that says ON HOLD gets its link back and its On hold
 *    column is emptied.
 * Either column is added only once the Customers tab has at least one customer. Links themselves never change.
 */
function syncCustomers_() {
  var cust = customers_();
  var any = cust.list.length > 0;
  var base = String(getSettings_().PAGE_URL || '').trim();
  allSurveyRows_().forEach(function (s) {
    var sh = sheetById_(s.recipientsId);
    if (!sh) return;
    var follows = s.def.followHolds === true;
    var c = recipientCols_(sh);
    if (!c.organization) return;
    if (any) ensureColumns_(sh, follows ? [OWNER_COPY_HEADER, HOLD_COPY_HEADER] : [OWNER_COPY_HEADER]);
    var n = sh.getLastRow() - 1;
    if (n < 1) return;
    var head = headerMap_(sh);
    var col = function (k) { return sh.getRange(2, k, n, 1).getDisplayValues().map(function (r) { return String(r[0]).trim(); }); };
    var info = col(c.organization).map(function (o) { return cust.byKey[customerKey(o)] || null; });
    var tokens = c.token ? col(c.token) : [];
    writeColumn_(sh, head[OWNER_COPY_HEADER], info.map(function (i) { return i ? i.owner : ''; }));
    if (follows) {
      writeColumn_(sh, head[HOLD_COPY_HEADER], info.map(function (i) { return i && i.hold ? 'Yes' : ''; }));
      if (c.link && c.token) {
        writeColumn_(sh, c.link, tokens.map(function (t, i) { return info[i] && info[i].hold ? HOLD_LINK_TEXT : linkFor_(t, base); }));
      }
    } else {
      if (head[HOLD_COPY_HEADER]) writeColumn_(sh, head[HOLD_COPY_HEADER], info.map(function () { return ''; }));
      if (c.link && c.token) {
        var links = col(c.link);
        if (links.indexOf(HOLD_LINK_TEXT) !== -1) {
          writeColumn_(sh, c.link, links.map(function (l, i) { return l === HOLD_LINK_TEXT ? linkFor_(tokens[i], base) : l; }));
        }
      }
    }
  });
}

/* ---------- Admin ---------- */

/** Who is asking: {email, name, google} for a signed-in admin, {google:false} for the admin key, or null. */
function adminWho_(body) {
  var s = getSettings_();
  if (body.idToken) return verifyGoogleAdmin_(String(body.idToken), s);
  var key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (keyAllowed_(s) && key && String(body.key || '') === key) return { email: '', name: '', google: false };
  return null;
}

function keyAllowed_(s) {
  return String(setting_(s, 'ALLOW_ADMIN_KEY')).toUpperCase() !== 'FALSE';
}

/**
 * Checks a Google ID token with Google's tokeninfo endpoint: issued for our client ID, not expired,
 * a verified address in ADMIN_DOMAIN, and listed in ADMIN_EMAILS. Good answers are cached for up to 5 minutes.
 */
function verifyGoogleAdmin_(idToken, s) {
  var clientId = setting_(s, 'GOOGLE_CLIENT_ID');
  if (!clientId || idToken.length > 4096) return null;
  var cache = CacheService.getScriptCache();
  var ck = 'idt:' + idToken.slice(-80);
  var info = null;
  var hit = cache.get(ck);
  if (hit) info = JSON.parse(hit);
  else {
    var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return null;
    info = JSON.parse(r.getContentText());
  }
  var expMs = Number(info.exp) * 1000;
  var email = String(info.email || '').toLowerCase();
  var domain = String(setting_(s, 'ADMIN_DOMAIN')).toLowerCase();
  var allowed = String(setting_(s, 'ADMIN_EMAILS')).toLowerCase().split(',').map(function (x) { return x.trim(); }).filter(String);
  var ok = info.aud === clientId &&
    (info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com') &&
    expMs > Date.now() &&
    String(info.email_verified) === 'true' &&
    (!domain || String(info.hd || '').toLowerCase() === domain) &&
    allowed.indexOf(email) !== -1;
  if (!ok) return null;
  if (!hit) cache.put(ck, JSON.stringify(info), Math.max(1, Math.min(21600, Math.floor((expMs - Date.now()) / 1000))));
  return { email: email, name: String(info.name || ''), google: true };
}

function admin_(body) {
  var who = adminWho_(body);
  if (!who) {
    Utilities.sleep(800); // slow down guessing
    return { ok: false, error: 'auth' };
  }
  switch (body.op) {
    case 'ping': return { ok: true, who: who.email || 'admin key' };
    case 'list': return listResult_({ ok: true });
    case 'page': return pageData_(body);
    case 'get': return { ok: true, survey: requireSurvey_(body.id).def };
    case 'save': return withLock_(function () { return listResult_({ ok: true, survey: saveSurvey_(body.survey) }); });
    case 'recipients': return { ok: true, rows: readRecipients_(requireSurvey_(body.id)) };
    case 'hold': return withLock_(function () { return setHold_(who, body); });
    case 'saveRecipients': return withLock_(function () { return listResult_({ ok: true, rows: saveRecipients_(requireSurvey_(body.id), body.rows || []) }); });
    case 'responses': return { ok: true, table: readResponses_(requireSurvey_(body.id)) };
    case 'senders': return senders_(who);
    case 'sendTest': return sendTest_(who, body);
    case 'send': return withLock_(function () { return sendBatch_(who, body); });
    default: return { ok: false, error: 'Unknown request.' };
  }
}

/* ---------- Sending invites and reminders ----------
 *
 * Safety: nothing sends unless SENDING_ENABLED is TRUE in Settings, the survey is Open, the sender signed in
 * with Google, and that person sent themselves a test of the exact same email (same template and sender)
 * in the last day. The page also makes them type how many people will get it, and the server refuses if
 * that number or the list of people doesn't match what it would send now. Each person gets one invite
 * ever, and a reminder at most every few days, so a repeated click can't double-send. Every email is logged.
 */

var GMAIL_SCOPES_HINT = 'Run Survey tool > Set up in the Sheet once to approve sending email.';

function sendingEnabled_(s) {
  return String(setting_(s, 'SENDING_ENABLED')).toUpperCase() === 'TRUE';
}

/** Addresses this account can send as: its own plus any verified Gmail "Send mail as" aliases. */
function sendAsList_() {
  var list = Gmail.Users.Settings.SendAs.list('me').sendAs || [];
  return list.filter(function (a) { return a.isPrimary || a.verificationStatus === 'accepted'; })
    .map(function (a) { return { email: String(a.sendAsEmail).toLowerCase(), name: String(a.displayName || ''), primary: !!a.isPrimary }; });
}

function senders_(who) {
  var s = getSettings_();
  var accounts = [];
  var error = '';
  try { accounts = sendAsList_(); } catch (e) {
    var detail = String((e && e.message) || e);
    console.error('Gmail send-as list failed: ' + detail);
    error = 'Gmail isn\'t ready for sending. Google says: ' + detail;
  }
  return { ok: true, me: { email: who.email, name: who.name, google: who.google }, accounts: accounts,
    sendingEnabled: sendingEnabled_(s), maxPerSend: maxPerSend_(s), reminderGapDays: REMINDER_GAP_DAYS, error: error };
}

function maxPerSend_(s) {
  var n = parseInt(setting_(s, 'MAX_PER_SEND'), 10);
  return n > 0 ? Math.min(n, 200) : 50;
}

/** The kind's template from the saved survey, or an error. */
function sendTemplate_(def, kind) {
  if (kind !== 'invite' && kind !== 'reminder' && kind !== 'fyi') throw new Error('Unknown email kind.');
  var t = (def.emails || {})[kind] || {};
  if (kind === 'fyi') {
    if (!String(t.subject || '').trim() || !String(t.body || '').trim()) throw new Error('Write the FYI email first (Edit survey > Emails), then save the survey. It goes to the CCs.');
    if (String(t.subject + t.body).indexOf('{link}') !== -1) throw new Error('Take {link} out of the FYI email. Only the main contact gets the link.');
    return { subject: String(t.subject), body: String(t.body) };
  }
  if (!String(t.subject || '').trim() || !String(t.body || '').trim()) throw new Error('Write the ' + kind + ' email first (Edit survey > Emails), then save the survey.');
  if (String(t.body).indexOf('{link}') === -1) throw new Error('The ' + kind + ' email needs {link} in it, or people won\'t get their link.');
  return { subject: String(t.subject), body: String(t.body) };
}

/** Checks the sender settings: a signed-in admin, an address this account can send as, a sane name and reply-to. */
function sender_(who, body) {
  if (!who.google) throw new Error('Sign in with Google to send email. The admin key can\'t send.');
  var from = String(body.from || '').trim().toLowerCase();
  var ok = sendAsList_().some(function (a) { return a.email === from; });
  if (!ok) throw new Error('This account can\'t send as ' + (from || 'that address') + '.');
  var name = String(body.fromName || '').replace(/[\r\n"<>]/g, '').trim().slice(0, 80);
  var replyTo = String(body.replyTo || '').trim();
  if (replyTo && !EMAIL_RE.test(replyTo)) throw new Error('Check the reply-to address.');
  // replyOwners: each customer's replies go to their owner; everyone else's go to replyTo.
  return { from: from, name: name, replyTo: replyTo, replyOwners: body.replyOwners === true };
}

/** Where replies to one row's email go: its owner when replies go to owners and it has a usable one. */
function replyFor_(snd, r) {
  return snd.replyOwners && r && r.ownerOk && r.ownerEmail ? r.ownerEmail : snd.replyTo;
}

function sendVars_(def, r, snd, person) {
  var v = templateVars(def, r);
  v.link = person ? '' : r.link;
  v.title = def.title || '';
  v.sender = snd.name;
  v.owner = r.ownerOk ? r.owner : '';
  v.booking_link = r.ownerOk ? (r.bookingLink || '') : '';
  var cc = ccVars(parseCc(r.cc).list, person || null);
  v.cc_names = cc.cc_names; v.cc_line = cc.cc_line; v.cc_name = cc.cc_name;
  return v;
}

/** One email's subject and body, with blank lines from empty values cleaned up. */
function renderEmail_(def, tpl, vars) {
  return { subject: fillTemplate(tpl.subject, def, {}, vars), body: tidyEmail(fillTemplate(greetTemplate(tpl.body, vars.name), def, {}, vars)) };
}

/** The designed version of an invite or reminder, or undefined when the survey sends plain text. */
function emailDesigned_(def, tpl, vars, r, note) {
  if (!emailDesign(def)) return undefined;
  return emailHtml(def, greetTemplate(tpl.body, vars.name), vars,
    { base: setting_(getSettings_(), 'PAGE_URL'), ownerTitle: r.ownerOk ? ownerTitle_(r.owner) : '', note: note || '' });
}

/** An owner's job title from the Owners tab (optional column), for the sign-off in designed emails. */
function ownerTitle_(name) {
  var key = customerKey(name), hit = owners_().filter(function (o) { return customerKey(o.name) === key; })[0];
  return hit ? hit.title : '';
}

/** Who would get this kind of email now, and who is skipped and why. */
function sendPlan_(sv, kind) {
  var rows = readRecipients_(sv);
  var now = Date.now();
  var go = [], skip = [];
  // An email that uses {owner} or {booking_link} skips rows that can't fill it in. Invites also check the FYI
  // email for rows with CCs.
  var em = sv.def.emails || {};
  var text_ = function (t) { return t ? String(t.subject || '') + String(t.body || '') : ''; };
  var mainText = text_(em[kind]), fyiText = kind === 'invite' ? text_(em.fyi) : '';
  rows.forEach(function (r) {
    var why = '';
    // First of all: a customer on hold gets nothing from a survey that follows the hold list.
    if (holdCounts(sv.def, r.onHold)) why = 'On hold';
    else if (!r.token || !r.link) why = 'No link yet';
    else if (!EMAIL_RE.test(r.email)) why = 'No email';
    else if (r.status === 'Submitted') why = 'Already answered';
    else if (kind === 'fyi' && !r.invited) why = 'Not invited yet';
    else if (kind === 'fyi' && !parseCc(r.cc).list.length) why = 'No CCs';
    else if (kind === 'fyi' && r.fyi) why = 'FYI already sent';
    else if (kind === 'invite' && r.invited) why = 'Already invited';
    else if (kind === 'reminder' && !r.invited) why = 'Not invited yet';
    else if (kind === 'reminder' && r.reminded && now - new Date(r.reminded).getTime() < REMINDER_GAP_DAYS * 864e5) why = 'Reminded in the last ' + REMINDER_GAP_DAYS + ' days';
    if (!why) why = ownerSkipReason(mainText + (fyiText && parseCc(r.cc).list.length ? fyiText : ''), r);
    (why ? skip : go).push({ token: r.token, organization: r.organization, name: r.name, email: r.email, link: r.link, cc: r.cc, why: why,
      owner: r.owner, ownerOk: r.ownerOk, ownerEmail: r.ownerEmail, bookingLink: r.bookingLink, onHold: r.onHold });
  });
  return { go: go, skip: skip };
}

function testKey_(who, def, kind) {
  return 'test:' + who.email + ':' + def.id + ':' + kind;
}

/**
 * A fingerprint of exactly what would be sent: templates plus sender. Changing any of them needs a new test.
 * When replies go to owners, or the email uses {owner} or {booking_link}, the Owners tab is part of it too, so
 * a change there needs a new test. `design` is designSig_ for a designed email. Without any of that the
 * fingerprint is what it always was.
 */
function sendSig_(tpl, snd, fyi, design) {
  var parts = [tpl.subject, tpl.body, snd.from, snd.name, snd.replyTo];
  if (fyi) parts.push(fyi.subject, fyi.body);
  if (design) parts.push('design', design);
  if (snd.replyOwners || usesOwnerVars(tpl.subject + tpl.body + (fyi ? fyi.subject + fyi.body : ''))) {
    parts.push('owners', snd.replyOwners ? 'replies to owners' : '', ownersSig_());
  }
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(parts), Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

/** Everything besides the text that changes how a designed email looks. '' for plain text and for FYIs. */
function designSig_(def, kind) {
  var d = kind === 'fyi' ? null : emailDesign(def);
  if (!d) return '';
  var q = emailRating(def) || {};
  return JSON.stringify([EMAIL_DESIGN_VERSION, d, q.label, q.minLabel, q.maxLabel, def.submitLabel, owners_().map(function (o) { return [o.name, o.title]; })]);
}

/** The FYI template that goes along with this send, if any. Invites need it when anyone on the list has CCs. */
function fyiFor_(def, kind, plan) {
  if (kind === 'fyi') return null; // the FYI is the main template then
  if (kind !== 'invite') return null;
  var anyCc = plan.go.some(function (r) { return parseCc(r.cc).list.length; });
  var t = (def.emails || {}).fyi;
  if (!anyCc && !(t && String(t.body || '').trim())) return null;
  return sendTemplate_(def, 'fyi');
}

function sendTest_(who, body) {
  var sv = requireSurvey_(body.id);
  var def = sv.def;
  var kind = String(body.kind || '');
  var tpl = sendTemplate_(def, kind);
  var snd = sender_(who, body);
  var plan = sendPlan_(sv, kind);
  var fyi = fyiFor_(def, kind, plan);
  var sample = plan.go.filter(function (r) { return parseCc(r.cc).list.length; })[0] || plan.go[0] ||
    plan.skip.filter(function (r) { return r.link; })[0] ||
    { organization: 'Sample ' + (def.orgLabel || 'Organization'), name: 'Sample person', email: who.email, link: linkFor_('sample'), cc: '' };
  var who_ = sample.organization || sample.name;
  var log = [];
  var ccs = parseCc(sample.cc).list;
  if (kind === 'fyi') {
    var m = renderEmail_(def, tpl, sendVars_(def, sample, snd, ccs[0] || { name: 'Sample CC', email: who.email }));
    gmailSend_({ from: snd.from, name: snd.name, replyTo: replyFor_(snd, sample), to: who.email, subject: '[Test FYI] ' + m.subject,
      body: '(Test: this is what ' + (ccs[0] ? ccs[0].name || ccs[0].email : 'a CC') + ' at ' + who_ + ' would get.)\n\n' + m.body });
    log.push([new Date(), def.title, 'fyi test', who.email, snd.from, who.email, sample.organization || '', 'Sent']);
  } else {
    // The test uses a real person's link, marked as a preview so our own click isn't counted as theirs.
    var testVars = sendVars_(def, sample, snd);
    testVars.link = previewLink_(testVars.link);
    var testNote = 'Test: this is what ' + who_ + ' would get. Their link works, so don\'t submit through it.';
    var e = renderEmail_(def, tpl, testVars);
    // The test uses the sample row's owner (their name, booking link and reply-to), so those can be checked.
    gmailSend_({ from: snd.from, name: snd.name, replyTo: replyFor_(snd, sample), to: who.email,
      subject: '[Test] ' + e.subject,
      body: '(' + testNote + ')\n\n' + e.body, html: emailDesigned_(def, tpl, testVars, sample, testNote) });
    log.push([new Date(), def.title, kind + ' test', who.email, snd.from, who.email, sample.organization || '', 'Sent']);
    if (fyi) {
      var cc0 = ccs[0] || { name: 'Sample CC', email: who.email };
      var f = renderEmail_(def, fyi, sendVars_(def, sample, snd, cc0));
      gmailSend_({ from: snd.from, name: snd.name, replyTo: replyFor_(snd, sample), to: who.email, subject: '[Test FYI] ' + f.subject,
        body: '(Test: each CC at ' + who_ + ' gets this, with no link. This one is what ' + (cc0.name || cc0.email) + ' would get.)\n\n' + f.body });
      log.push([new Date(), def.title, 'fyi test', who.email, snd.from, who.email, sample.organization || '', 'Sent']);
    }
  }
  PropertiesService.getScriptProperties().setProperty(testKey_(who, def, kind), JSON.stringify({ at: Date.now(), sig: sendSig_(tpl, snd, fyi, designSig_(def, kind)) }));
  logSend_(log);
  return { ok: true, to: who.email, fyi: !!fyi || kind === 'fyi' };
}

/** Sends the FYI to each CC of one recipient. Returns the failures; marks FYI sent at when all went out. */
function sendFyis_(def, fyi, r, snd, who, sh, c, log) {
  var failed = [];
  parseCc(r.cc).list.forEach(function (p) {
    var result = 'Sent';
    try {
      var m = renderEmail_(def, fyi, sendVars_(def, r, snd, p));
      gmailSend_({ from: snd.from, name: snd.name, replyTo: replyFor_(snd, r), to: p.email, subject: m.subject, body: m.body });
    } catch (e) {
      result = 'Failed: ' + (e && e.message ? e.message : e);
      failed.push({ token: r.token, organization: r.organization, email: p.email, error: String(e && e.message ? e.message : e), fyi: true });
    }
    log.push([new Date(), def.title, 'fyi', who.email, snd.from, p.email, r.organization, result]);
  });
  if (!failed.length) {
    var row = findRowByValue_(sh, c.token, r.token);
    if (row) sh.getRange(row, c.fyi).setValue(new Date());
  }
  return failed;
}

function sendBatch_(who, body) {
  var s = getSettings_();
  if (!sendingEnabled_(s)) throw new Error('Sending is turned off. In the Sheet\'s Settings tab, set SENDING_ENABLED to TRUE.');
  var sv = requireSurvey_(body.id);
  var def = sv.def;
  if (def.status !== 'open') throw new Error('Open the survey before sending. Links don\'t work while it\'s ' + (def.status || 'a draft') + '.');
  var kind = String(body.kind || '');
  var tpl = sendTemplate_(def, kind);
  var snd = sender_(who, body);
  var plan = sendPlan_(sv, kind);
  var fyi = fyiFor_(def, kind, plan);

  var t = JSON.parse(PropertiesService.getScriptProperties().getProperty(testKey_(who, def, kind)) || 'null');
  if (!t || t.sig !== sendSig_(tpl, snd, fyi, designSig_(def, kind)) || Date.now() - t.at > TEST_VALID_HOURS * 36e5) {
    return { ok: false, error: 'test', message: 'Send yourself a test of this exact email first. Changing the email or the sender needs a new test.' };
  }

  var want = (body.tokens || []).map(String).sort();
  var have = plan.go.map(function (r) { return r.token; }).sort();
  if (Number(body.confirm) !== have.length || want.join(',') !== have.join(',')) {
    return { ok: false, error: 'changed', message: 'The list of people changed since you reviewed it. Review it again before sending.' };
  }
  if (!have.length) throw new Error('Nobody to send to.');
  var max = maxPerSend_(s);
  var total = kind === 'fyi' ? 0 : have.length;
  if (kind === 'fyi' || fyi) plan.go.forEach(function (r) { total += parseCc(r.cc).list.length; });
  if (total > max) throw new Error('That\'s ' + total + ' emails' + (total !== have.length ? ' counting the FYIs' : '') + '; one send is limited to ' + max + ' (MAX_PER_SEND in Settings).');

  var sh = sheetById_(sv.recipientsId);
  ensureColumns_(sh, ['Invited at', 'Reminded at', 'CC', 'FYI sent at']);
  var c = recipientCols_(sh);
  var sent = [], failed = [], log = [], fyiSent = 0;
  plan.go.forEach(function (r) {
    if (kind === 'fyi') {
      var ff = sendFyis_(def, tpl, r, snd, who, sh, c, log);
      fyiSent += parseCc(r.cc).list.length - ff.length;
      failed = failed.concat(ff);
      if (!ff.length) sent.push(r.token);
      return;
    }
    var result = 'Sent';
    try {
      var vars = sendVars_(def, r, snd);
      var m = renderEmail_(def, tpl, vars);
      gmailSend_({ from: snd.from, name: snd.name, replyTo: replyFor_(snd, r), to: r.email, subject: m.subject, body: m.body,
        html: emailDesigned_(def, tpl, vars, r) });
      // Mark right away, so a retry or a second click never sends to the same person twice.
      var row = findRowByValue_(sh, c.token, r.token);
      if (row) sh.getRange(row, kind === 'invite' ? c.invited : c.reminded).setValue(new Date());
      sent.push(r.token);
    } catch (e) {
      result = 'Failed: ' + (e && e.message ? e.message : e);
      failed.push({ token: r.token, organization: r.organization, email: r.email, error: String(e && e.message ? e.message : e) });
    }
    log.push([new Date(), def.title, kind, who.email, snd.from, r.email, r.organization, result]);
    // The CCs only hear about it once the invite actually went out.
    if (result === 'Sent' && fyi && parseCc(r.cc).list.length) {
      var f = sendFyis_(def, fyi, r, snd, who, sh, c, log);
      fyiSent += parseCc(r.cc).list.length - f.length;
      failed = failed.concat(f);
    }
  });
  logSend_(log);
  return { ok: true, sent: sent.length, fyiSent: fyiSent, failed: failed, rows: readRecipients_(sv) };
}

function logSend_(rows) {
  if (!rows.length) return;
  var sh = ensureTab_(ss_(), SEND_LOG_TAB, SEND_LOG_HEADERS);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}

/** Sends one email through Gmail, from the account or one of its aliases. Plain text, plus an HTML version when m.html is set. */
function gmailSend_(m) {
  var enc = function (t) { return '=?UTF-8?B?' + Utilities.base64Encode(t, Utilities.Charset.UTF_8) + '?='; };
  var from = m.name ? enc(m.name) + ' <' + m.from + '>' : m.from;
  var head = ['From: ' + from, 'To: ' + m.to];
  if (m.replyTo) head.push('Reply-To: ' + m.replyTo);
  head.push('Subject: ' + enc(String(m.subject).replace(/[\r\n]+/g, ' ')), 'MIME-Version: 1.0');
  var part = function (type, text) {
    return 'Content-Type: ' + type + '; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
      Utilities.base64Encode(text, Utilities.Charset.UTF_8).replace(/(.{76})/g, '$1\r\n');
  };
  var mime;
  if (m.html) {
    // Plain text first, HTML last: mail apps show the last version they can.
    var b = '=_survey_' + Utilities.getUuid();
    mime = head.join('\r\n') + '\r\nContent-Type: multipart/alternative; boundary="' + b + '"\r\n\r\n--' + b + '\r\n' +
      part('text/plain', m.body) + '\r\n--' + b + '\r\n' + part('text/html', m.html) + '\r\n--' + b + '--';
  } else mime = head.join('\r\n') + '\r\n' + part('text/plain', m.body);
  var raw = Utilities.base64EncodeWebSafe(mime, Utilities.Charset.UTF_8);
  Gmail.Users.Messages.send({ raw: raw }, 'me');
}

function listResult_(out) {
  out.surveys = listSurveys_();
  out.sheetUrl = ss_().getUrl();
  out.pageUrl = getSettings_().PAGE_URL;
  return out;
}

/** Everything one admin screen needs in a single round trip: parts of 'survey', 'recipients', 'responses', 'list'. */
function pageData_(body) {
  var parts = body.parts || [];
  var out = { ok: true };
  var sv = body.id ? requireSurvey_(body.id) : null;
  if (parts.indexOf('survey') !== -1) out.survey = sv.def;
  if (parts.indexOf('recipients') !== -1) {
    out.rows = readRecipients_(sv);
    // For the Owner dropdown: the team, and the owner each customer already has (also in other surveys).
    out.owners = ownersForAdmin_();
    out.customerOwners = {};
    var byKey = customers_().byKey;
    Object.keys(byKey).forEach(function (k) { if (byKey[k].owner) out.customerOwners[k] = byKey[k].owner; });
  }
  if (parts.indexOf('responses') !== -1) out.table = readResponses_(sv);
  if (parts.indexOf('list') !== -1) listResult_(out);
  return out;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function listSurveys_() {
  return allSurveyRows_().map(function (s) {
    var rec = sheetById_(s.recipientsId), resp = sheetById_(s.responsesId);
    return {
      id: s.def.id, title: s.def.title, status: s.def.status, updated: s.updated,
      recipients: rec ? Math.max(rec.getLastRow() - 1, 0) : 0,
      responses: resp ? Math.max(resp.getLastRow() - 1, 0) : 0,
      recipientsTab: rec ? rec.getName() : '', responsesTab: resp ? resp.getName() : '',
      recipientsGid: s.recipientsId, responsesGid: s.responsesId
    };
  });
}

function requireSurvey_(id) {
  var s = findSurveyRow_(String(id || ''));
  if (!s) throw new Error('Survey not found.');
  return s;
}

/** Create or update a survey. New surveys get their own Recipients and Responses tabs. */
function saveSurvey_(def) {
  if (!def || !/^[a-z0-9-]{1,40}$/.test(String(def.id || ''))) throw new Error('The survey needs an id made of lowercase letters, numbers and dashes.');
  checkDefinition_(def);
  clearSurveyCache_(); // row numbers must come from the Sheet itself before writing
  var ss = ss_();
  var row = findSurveyRow_(def.id);
  var recId, respId;
  if (row) {
    recId = row.recipientsId; respId = row.responsesId;
  } else {
    var title = String(def.title || def.id).slice(0, 60);
    recId = createTab_(ss, uniqueTabName_(ss, title + ' · Recipients'), RECIPIENT_HEADERS).getSheetId();
    respId = createTab_(ss, uniqueTabName_(ss, title + ' · Responses'), responseHeaders_(def)).getSheetId();
  }
  var resp = sheetById_(respId);
  if (resp) ensureColumns_(resp, responseHeaders_(def));
  var followed = !!(row && row.def.followHolds === true);
  saveSurveyRow_(def, recId, respId);
  // Turning "Skip customers on hold" on or off changes what this survey's Link cells should say.
  if (followed !== (def.followHolds === true)) syncCustomers_();
  return def;
}

function checkDefinition_(def) {
  var ids = {};
  (def.sections || []).forEach(function (s) {
    (s.fields || []).forEach(function (f) {
      if (!f.id || !/^[A-Za-z0-9_]+$/.test(f.id)) throw new Error('Every question needs an id (letters, numbers, underscores).');
      if (ids[f.id]) throw new Error('Two questions share the id "' + f.id + '".');
      ids[f.id] = true;
    });
  });
  var cols = {};
  inputFields(def).forEach(function (f) {
    var c = shortLabel(f);
    if (cols[c]) throw new Error('Two questions would share the Sheet column "' + c + '". Give one a different short label.');
    cols[c] = true;
  });
  if (JSON.stringify(def).length > MAX_DEFINITION) throw new Error('This survey is too large to save.');
}

/** A recipient's link, always built from PAGE_URL now, so changing PAGE_URL moves every link (shown and emailed) at once. */
function linkFor_(token, base) {
  base = base === undefined ? String(getSettings_().PAGE_URL || '').trim() : base;
  return token && base ? base + '?d=' + token : '';
}

/** A link marked as a preview: opening it or starting answers isn't tracked. Only for test emails. */
function previewLink_(link) {
  return link ? link + (link.indexOf('?') === -1 ? '?' : '&') + 'preview=1' : '';
}

function readRecipients_(s) {
  var sh = sheetById_(s.recipientsId);
  if (!sh || sh.getLastRow() < 2) return [];
  var c = recipientCols_(sh);
  var base = String(getSettings_().PAGE_URL || '').trim();
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues();
  return vals.map(function (r) {
    var get = function (k) { return c[k] ? String(r[c[k] - 1]).trim() : ''; };
    // The customer's owner comes from the Customers and Owners tabs, matched by organization name.
    // The hold is the customer's own, whatever this survey does with it (see holdCounts).
    var cust = customerFor_(get('organization'));
    var owner = cust.owner;
    return { token: get('token'), organization: get('organization'), name: get('name'), email: get('email'),
      owner: owner.name, ownerOk: owner.ok, ownerEmail: owner.email, bookingLink: owner.bookingLink, ownerNote: owner.note,
      onHold: cust.hold, holdReason: cust.hold ? cust.reason : '', heldBy: cust.hold ? cust.by : '', heldAt: cust.hold ? cust.at : '',
      link: linkFor_(get('token'), base), status: get('status'), submitted: get('submitted'), invited: get('invited'), reminded: get('reminded'),
      cc: get('cc'), fyi: get('fyi'),
      firstOpened: get('firstOpened'), lastOpened: get('lastOpened'), visits: get('visits'), started: get('started') };
  }).filter(function (r) { return r.token || r.organization || r.name || r.email; });
}

/**
 * Replace the recipient list with `rows`. Rows keep their token (so links never change);
 * new rows get one. Removing a row disables its link but keeps any answers in Responses.
 * Columns the page doesn't send (Invited at, the link-open tracking columns, your own) are kept as they are.
 * A row that sends an `owner` different from its customer's current one updates the Customers tab (see customerChanges_).
 */
function saveRecipients_(s, rows) {
  var sh = sheetById_(s.recipientsId);
  var c = recipientCols_(sh);
  rows.forEach(function (r) {
    var bad = parseCc(r.cc).bad;
    if (bad.length) throw new Error('Check the CC for ' + (r.organization || r.name || 'a row') + ': "' + bad[0] + '" isn\'t an email.');
  });
  ['token', 'organization', 'name', 'email', 'link', 'status', 'submitted', 'invited', 'reminded', 'cc', 'fyi',
    'firstOpened', 'lastOpened', 'visits', 'started'].forEach(function (k, i) {
    if (!c[k]) {
      var col = sh.getLastColumn() + 1;
      growGrid_(sh, col);
      sh.getRange(1, col).setValue(RECIPIENT_HEADERS[i]).setFontWeight('bold');
      c[k] = col;
    }
  });
  var width = sh.getLastColumn();
  var old = {};
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues().forEach(function (r) {
      var t = String(r[c.token - 1]).trim(); if (t) old[t] = r;
    });
  }
  // Checked before anything is written, so a refused owner leaves the list as it was.
  var oldOrgs = {};
  Object.keys(old).forEach(function (t) { oldOrgs[t] = String(old[t][c.organization - 1]); });
  var customerChanges = customerChanges_(rows, oldOrgs);
  var base = String(getSettings_().PAGE_URL || '').trim();
  var seen = {};
  var out = rows.map(function (r) {
    var token = String(r.token || '').trim();
    if (!token || !old[token] || seen[token]) token = newToken_();
    seen[token] = true;
    var line = old[token] ? old[token].slice() : new Array(width).join('.').split('.').map(function () { return ''; });
    line[c.token - 1] = token;
    line[c.organization - 1] = String(r.organization || '').trim();
    line[c.name - 1] = String(r.name || '').trim();
    line[c.email - 1] = String(r.email || '').trim();
    line[c.cc - 1] = formatCc(parseCc(r.cc).list);
    line[c.link - 1] = linkFor_(token, base); // kept in the Sheet for reference; the app always rebuilds it from PAGE_URL
    return line;
  }).filter(function (line) { return line[c.organization - 1] || line[c.name - 1] || line[c.email - 1]; });

  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, width).clearContent();
  if (out.length) sh.getRange(2, 1, out.length, width).setValues(out);
  CacheService.getScriptCache().removeAll(Object.keys(old).map(function (t) { return 'tok:' + t; }));
  customerChanges.forEach(function (ch) { setCustomer_(ch[0], ch[1]); });
  syncCustomers_();
  return readRecipients_(s);
}

function readResponses_(s) {
  var sh = sheetById_(s.responsesId);
  if (!sh || sh.getLastColumn() < 1) return { headers: [], rows: [] };
  var all = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), sh.getLastColumn()).getDisplayValues();
  return { headers: all[0], rows: all.slice(1).filter(function (r) { return r.join('') !== ''; }) };
}

/* ---------- Surveys tab ---------- */

function surveysSheet_() {
  var sh = ss_().getSheetByName(TABS.surveys);
  if (!sh) throw new Error('Run setupSurveyTool once from the Apps Script editor.');
  return sh;
}

var SURVEYS_CACHE_KEY = 'surveys:v1';

/**
 * Every survey row. Kept for the request, and in the script cache for a few minutes so most requests skip
 * reading the Surveys tab. Saving a survey clears it; a hand edit to the Surveys tab shows up within 2 minutes.
 */
function allSurveyRows_() {
  if (REQ_.surveys) return REQ_.surveys;
  var cache = CacheService.getScriptCache();
  var hit = cache.get(SURVEYS_CACHE_KEY);
  if (hit) { try { REQ_.surveys = JSON.parse(hit); return REQ_.surveys; } catch (e) { /* read the Sheet */ } }
  var rows = readSurveyRows_();
  var text = JSON.stringify(rows);
  if (text.length < 95000) cache.put(SURVEYS_CACHE_KEY, text, 120); // the cache holds up to 100 KB a value
  REQ_.surveys = rows;
  return rows;
}

function clearSurveyCache_() {
  REQ_.surveys = null;
  CacheService.getScriptCache().removeAll([SURVEYS_CACHE_KEY]);
}

function readSurveyRows_() {
  var sh = surveysSheet_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, SURVEY_HEADERS.length).getValues().map(function (r, i) {
    var def = null;
    try { def = JSON.parse(String(r[6] || '')); } catch (e) { def = null; }
    return def ? { row: i + 2, def: def, recipientsId: Number(r[3]), responsesId: Number(r[4]), updated: r[5] ? String(r[5]) : '' } : null;
  }).filter(Boolean);
}

function findSurveyRow_(id) {
  var rows = allSurveyRows_();
  for (var i = 0; i < rows.length; i++) if (rows[i].def.id === id) return rows[i];
  return null;
}

function saveSurveyRow_(def, recId, respId) {
  var sh = surveysSheet_();
  var existing = findSurveyRow_(def.id);
  var line = [def.id, def.title || '', def.status || 'draft', recId, respId, new Date(), JSON.stringify(def)];
  if (existing) sh.getRange(existing.row, 1, 1, line.length).setValues([line]);
  else sh.getRange(sh.getLastRow() + 1, 1, 1, line.length).setValues([line]);
  clearSurveyCache_();
}

/* ---------- Tokens ---------- */

/** Which survey and recipient a token belongs to. Tokens are unique across all surveys. */
function findToken_(token) {
  if (!token || !/^[A-Za-z0-9]{8,64}$/.test(token)) return null;
  var cache = CacheService.getScriptCache();
  var hint = cache.get('tok:' + token);
  var rows = allSurveyRows_();
  if (hint) rows.sort(function (a, b) { return (b.def.id === hint) - (a.def.id === hint); });
  for (var i = 0; i < rows.length; i++) {
    var rec = sheetById_(rows[i].recipientsId);
    if (!rec || rec.getLastRow() < 2) continue;
    var c = recipientCols_(rec);
    if (!c.token) continue;
    var r = findRowByValue_(rec, c.token, token);
    if (!r) continue;
    var line = rec.getRange(r, 1, 1, rec.getLastColumn()).getDisplayValues()[0];
    var get = function (k) { return c[k] ? String(line[c[k] - 1]).trim() : ''; };
    if (!get('organization') && !get('name') && !get('email')) continue;
    cache.put('tok:' + token, rows[i].def.id, 21600);
    return {
      survey: rows[i].def,
      recipient: { organization: get('organization'), name: get('name'), email: get('email') },
      recipientsSheet: rec,
      recipientRow: r,
      cols: c,     // column numbers by key, for link-open tracking
      line: line,  // the row as shown in the Sheet (display text)
      responses: sheetById_(rows[i].responsesId)
    };
  }
  return null;
}

function newToken_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 16);
}

/* ---------- Sheet helpers ---------- */

function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheetById_(id) {
  var sheets = ss_().getSheets();
  for (var i = 0; i < sheets.length; i++) if (sheets[i].getSheetId() === Number(id)) return sheets[i];
  return null;
}

function ensureTab_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function createTab_(ss, name, headers) {
  var sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}

function uniqueTabName_(ss, name) {
  name = name.replace(/[\[\]\*\?\/\\:]/g, ' ').slice(0, 95);
  var out = name, n = 2;
  while (ss.getSheetByName(out)) out = name + ' ' + (n++);
  return out;
}

/** Header text -> column number (1-based). */
function headerMap_(sh) {
  var out = {};
  if (sh.getLastColumn() < 1) return out;
  sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].forEach(function (h, i) {
    var k = String(h).trim(); if (k && !out[k]) out[k] = i + 1;
  });
  return out;
}

/** Writing past the right edge of a Sheet's grid fails, so add grid columns up to `col` first. */
function growGrid_(sh, col) {
  var max = sh.getMaxColumns();
  if (col > max) sh.insertColumnsAfter(max, col - max);
}

/** Add any missing headers at the end; returns the header map. */
function ensureColumns_(sh, headers) {
  var map = headerMap_(sh);
  var next = sh.getLastColumn() + 1;
  headers.forEach(function (h) {
    if (!map[h]) { growGrid_(sh, next); sh.getRange(1, next).setValue(h).setFontWeight('bold'); map[h] = next; next++; }
  });
  return map;
}

function recipientCols_(sh) {
  var map = headerMap_(sh), out = {};
  Object.keys(RECIPIENT_COLS).forEach(function (k) {
    for (var i = 0; i < RECIPIENT_COLS[k].length; i++) if (map[RECIPIENT_COLS[k][i]]) { out[k] = map[RECIPIENT_COLS[k][i]]; break; }
  });
  return out;
}

function orgHeader_(survey) {
  return String(survey.orgLabel || 'Organization').trim() || 'Organization';
}

function responseHeaders_(survey) {
  return ['Submitted at', 'Updated at', 'Token', orgHeader_(survey)].concat(inputFields(survey).map(shortLabel));
}

function findRowByValue_(sh, col, value) {
  if (!col || sh.getLastRow() < 2) return 0;
  var vals = sh.getRange(2, col, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]).trim() === value) return i + 2;
  return 0;
}

/** A setting's value, or its default from DEFAULT_SETTINGS when the Settings tab has no row for it. */
function setting_(s, k) {
  if (Object.prototype.hasOwnProperty.call(s, k)) return s[k];
  for (var i = 0; i < DEFAULT_SETTINGS.length; i++) if (DEFAULT_SETTINGS[i][0] === k) return DEFAULT_SETTINGS[i][1];
  return '';
}

function getSettings_() {
  if (REQ_.settings) return REQ_.settings;
  REQ_.settings = readSettings_();
  return REQ_.settings;
}

function readSettings_() {
  var sh = ss_().getSheetByName(TABS.settings);
  var out = {};
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
      var k = String(r[0]).trim();
      if (k) out[k] = String(r[1]).trim();
    });
  }
  return out;
}

/* ---------- Shared survey logic (from app/src/survey/core.js) ---------- */
/*
 * Survey core: rules, validation, values and text templates.
 *
 * Plain JavaScript shared by the page (imported) and the Apps Script backend
 * (copied into Code.gs by scripts/build-gs.mjs, with `export` removed).
 * Keep it free of browser and Apps Script APIs.
 */

var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
var INPUT_TYPES = ['text', 'email', 'tel', 'date', 'textarea', 'checkboxes', 'radio', 'tiles', 'months', 'rating'];
/** A rating is always 1 to 5. The answer is the string "1" to "5". */
var RATING_VALUES = ['1', '2', '3', '4', '5'];

/** Fields that hold an answer (help text and link buttons don't). */
function isInput(field) {
  return INPUT_TYPES.indexOf(field.type) !== -1;
}

function isListField(field) {
  return field.type === 'checkboxes';
}

function allFields(survey) {
  var out = [];
  (survey.sections || []).forEach(function (s) { (s.fields || []).forEach(function (f) { out.push(f); }); });
  return out;
}

function inputFields(survey) {
  return allFields(survey).filter(isInput);
}

function findField(survey, id) {
  var all = allFields(survey);
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  return null;
}

// ---------- Choices and ratings ----------

/** The choices a field accepts: 1 to 5 for a rating (nothing is stored on the field), otherwise its options. */
function fieldChoices(field) {
  if (field && field.type === 'rating') return RATING_VALUES.map(function (v) { return { value: v, label: v }; });
  return (field && field.options) || [];
}

/** A rating answer as "1" to "5", or '' for anything else (0, 6, 3.5, "abc", a list). */
function ratingValue(v) {
  var s = typeof v === 'number' || typeof v === 'string' ? String(v).trim() : '';
  return RATING_VALUES.indexOf(s) !== -1 ? s : '';
}

/** A score at or below this is low: the field's lowAt when it is a whole number from 1 to 4, otherwise 3. */
function ratingLowAt(field) {
  var n = Number(field && field.lowAt);
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : 3;
}

/** Is this one score low for this rating question? Blank and junk values never are. */
function isLowScore(field, value) {
  if (!field || field.type !== 'rating') return false;
  var s = ratingValue(value);
  return !!s && Number(s) <= ratingLowAt(field);
}

/** The low ratings in a set of answers, in page order. A rating hidden by a show-if rule is never low. */
function lowScores(survey, answers) {
  answers = answers || {};
  return inputFields(survey).filter(function (f) {
    return f.type === 'rating' && fieldShown(survey, f, answers) && isLowScore(f, answers[f.id]);
  }).map(function (f) { return { field: f, value: ratingValue(answers[f.id]) }; });
}

/**
 * The numbers behind "Score: 4.2 average · 18 scores · 3 low" for one rating question.
 * `values` holds one saved answer per response; blanks and junk are left out.
 * `average` is null when there are no scores (never 0 or NaN); `text` is the average to one decimal.
 * A later version that keeps several answers per customer only needs to change this function.
 */
function ratingStats(field, values) {
  var count = 0, sum = 0, low = 0;
  (values || []).forEach(function (v) {
    var s = ratingValue(v);
    if (!s) return;
    count++; sum += Number(s);
    if (isLowScore(field, s)) low++;
  });
  var average = count ? Math.round((sum / count) * 10) / 10 : null;
  return { count: count, low: low, average: average, text: average === null ? '' : average.toFixed(1) };
}

// ---------- Customers and owners ----------
// A customer is matched across surveys by its organization name. Each customer can have an owner: the teammate
// responsible for it, listed in the Sheet's Owners tab (Name | Email | Booking link).

/** One key per customer: the organization name, ignoring capitals and extra spaces. '' when there is no name. */
function customerKey(name) {
  return String(name === undefined || name === null ? '' : name).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The Customers tab's "On hold" cell: any text except blank, "no" or "false" counts as on hold. */
function isHoldText(text) {
  var s = String(text === undefined || text === null ? '' : text).trim().toLowerCase();
  return s !== '' && s !== 'no' && s !== 'false';
}

/**
 * Does a customer's hold count in this survey? Only when the survey follows the hold list (followHolds is true)
 * and the customer is on hold. A survey without the setting ignores holds completely. Every place that acts on
 * a hold asks this one function.
 */
function holdCounts(survey, onHold) {
  return !!(survey && survey.followHolds === true && onHold);
}

/**
 * What we know about an owner name. `owners` is the Owners tab as [{ name, email, booking }].
 * An owner is usable (ok) only when the name is in the tab with a valid email in `domain`; a booking link
 * counts only when it starts with https://. `note` says what is missing, for the Recipients screen.
 */
function ownerInfo(owners, name, domain) {
  var out = { name: String(name || '').trim(), ok: false, email: '', bookingLink: '', note: '' };
  var key = customerKey(name);
  if (!key) return out;
  var hit = null;
  (owners || []).forEach(function (o) { if (!hit && customerKey(o.name) === key) hit = o; });
  if (!hit) { out.note = 'Not in the Owners tab'; return out; }
  out.name = String(hit.name).trim();
  var email = String(hit.email || '').trim();
  var dom = String(domain || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || (dom && email.toLowerCase().slice(-(dom.length + 1)) !== '@' + dom)) {
    out.note = dom ? 'Their email in the Owners tab must end in @' + dom : 'No valid email in the Owners tab';
    return out;
  }
  out.ok = true;
  out.email = email;
  var link = String(hit.booking || '').trim();
  if (/^https:\/\//i.test(link)) out.bookingLink = link;
  else out.note = 'No booking link';
  return out;
}

/** Does this email text use {owner} or {booking_link}? */
function usesOwnerVars(text) {
  var t = String(text || '');
  return t.indexOf('{owner}') !== -1 || t.indexOf('{booking_link}') !== -1;
}

/**
 * Why a row can't get an email whose text uses {owner} or {booking_link}, or '' when it can.
 * `row` carries ownerOk, owner and bookingLink (what readRecipients_ returns).
 */
function ownerSkipReason(text, row) {
  var t = String(text || '');
  var needsLink = t.indexOf('{booking_link}') !== -1;
  if (!needsLink && t.indexOf('{owner}') === -1) return '';
  if (!row || !row.ownerOk) return 'No owner yet';
  if (needsLink && !row.bookingLink) return 'No booking link for ' + row.owner;
  return '';
}

// ---------- Rules ----------
// A rule is { match: 'all' | 'any', conds: [{ field, op, value }] }.
// ops: is, isNot, includes, notIncludes, startsWith, answered, empty

function asList(v) {
  if (Array.isArray(v)) return v;
  return v === undefined || v === null || v === '' ? [] : [String(v)];
}

function checkCond(cond, answers) {
  var v = answers ? answers[cond.field] : undefined;
  var vals = asList(v);
  var target = cond.value === undefined || cond.value === null ? '' : String(cond.value);
  switch (cond.op) {
    case 'is': return vals.length === 1 ? vals[0] === target : vals.join(', ') === target;
    case 'isNot': return !(vals.length === 1 ? vals[0] === target : vals.join(', ') === target);
    case 'includes': return vals.indexOf(target) !== -1;
    case 'notIncludes': return vals.indexOf(target) === -1;
    case 'startsWith': return vals.some(function (x) { return String(x).indexOf(target) === 0; });
    case 'answered': return vals.some(function (x) { return String(x).trim() !== ''; });
    case 'empty': return !vals.some(function (x) { return String(x).trim() !== ''; });
    default: return true;
  }
}

/** No rule, or a rule with no conditions, always passes. */
function checkRule(rule, answers) {
  if (!rule || !rule.conds || !rule.conds.length) return true;
  return rule.match === 'any'
    ? rule.conds.some(function (c) { return checkCond(c, answers); })
    : rule.conds.every(function (c) { return checkCond(c, answers); });
}

/** Is this field visible? Its section must be visible too. */
function fieldShown(survey, field, answers) {
  var secs = survey.sections || [];
  for (var i = 0; i < secs.length; i++) {
    if ((secs[i].fields || []).indexOf(field) !== -1) {
      return checkRule(secs[i].showIf, answers) && checkRule(field.showIf, answers);
    }
  }
  return checkRule(field.showIf, answers);
}

// ---------- Values ----------

function hasValue(field, v) {
  if (Array.isArray(v)) return v.length > 0;
  var s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) return false;
  return field.type === 'email' ? EMAIL_RE.test(s) : true;
}

/** Year a month falls in, counting from `now`: this year if not yet past, otherwise next year. */
function yearFor(monthName, now) {
  now = now || new Date();
  var m = MONTH_NAMES.indexOf(String(monthName).split(' ')[0]);
  if (m === -1) return null;
  return m >= now.getMonth() ? now.getFullYear() : now.getFullYear() + 1;
}

function pad(n) { return (n < 10 ? '0' : '') + n; }

/** "2027-04-01" -> "April 1". Other text is returned as is. */
function formatDeadline(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  return MONTH_NAMES[+m[2] - 1] + ' ' + (+m[3]);
}

/** "2027-06-04" -> "June 4, 2027". */
function formatDate(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  return MONTH_NAMES[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1];
}

/** Days from `now` to a YYYY-MM-DD date (negative once past), or null. */
function daysUntil(iso, now) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  now = now || new Date();
  var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var due = new Date(+m[1], +m[2] - 1, +m[3]);
  return Math.round((due.getTime() - today.getTime()) / 86400000);
}

function todayIso(now) {
  now = now || new Date();
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

/** Option label for a stored value (choice tiles store a short value). */
function optionLabel(field, value) {
  var opts = field.options || [];
  for (var i = 0; i < opts.length; i++) if (opts[i].value === value) return opts[i].label;
  return value;
}

/** How an answer reads in the summary, emails and the Sheet. */
function displayValue(field, v) {
  if (!field) return Array.isArray(v) ? v.join(', ') : String(v === undefined || v === null ? '' : v);
  if (Array.isArray(v)) return v.map(function (x) { return optionLabel(field, x); }).join(', ');
  var s = String(v === undefined || v === null ? '' : v);
  if (!s) return '';
  if (field.type === 'tiles' || field.type === 'radio') return optionLabel(field, s);
  if (field.type === 'rating') return ratingValue(s) ? ratingValue(s) + ' out of 5' : '';
  if (field.type === 'months') { var y = yearFor(s); return y ? s + ' ' + y : s; }
  if (field.type === 'date') return formatDate(s);
  return s;
}

/** Short name used for Sheet columns, the summary and emails. */
function shortLabel(field) {
  return (field.short && String(field.short).trim()) || field.label || field.id;
}

// ---------- Validation ----------

/** Cleaned answers for every input field: trimmed, capped, choices limited to real options. */
function cleanAnswers(survey, data) {
  data = data || {};
  var out = {};
  inputFields(survey).forEach(function (f) {
    var v = data[f.id];
    if (isListField(f)) {
      var allowed = fieldChoices(f).map(function (o) { return o.value; });
      out[f.id] = (Array.isArray(v) ? v : []).map(String).filter(function (x, i, arr) { return allowed.indexOf(x) !== -1 && arr.indexOf(x) === i; });
    } else if (f.type === 'rating') {
      out[f.id] = ratingValue(v);
    } else if (f.type === 'radio' || f.type === 'tiles' || f.type === 'months') {
      var ok = fieldChoices(f).some(function (o) { return o.value === v; });
      out[f.id] = ok ? String(v) : '';
    } else if (f.type === 'date') {
      out[f.id] = /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
    } else {
      var s = String(v === undefined || v === null ? '' : v).trim();
      out[f.id] = s.slice(0, f.maxLength || 2000);
    }
  });
  return out;
}

/** Message for one field, or '' if it's fine. */
function fieldError(field, answers) {
  var v = answers[field.id];
  var s = typeof v === 'string' ? v.trim() : '';
  if (field.type === 'email' && s && !EMAIL_RE.test(s)) return 'That email doesn\'t look right.';
  if (field.required && !hasValue(field, v)) return field.requiredMessage || (field.type === 'rating' ? 'Please pick a score.' : 'Please fill this in.');
  return '';
}

/** [[fieldId, message], ...] for visible fields, in page order. */
function validate(survey, answers) {
  var out = [];
  inputFields(survey).forEach(function (f) {
    if (!fieldShown(survey, f, answers)) return;
    var msg = fieldError(f, answers);
    if (msg) out.push([f.id, msg]);
  });
  return out;
}

// ---------- Text templates ----------
// {fieldId} becomes that answer; also {organization}, {name}, {email} (the recipient), {deadline}, and
// {owner} and {booking_link} (the customer's owner; blank when there is none).
// Variants: { default: '...', variants: [{ when: rule, text: '...' }] } -> first matching variant wins.

function fillTemplate(text, survey, answers, extra) {
  extra = extra || {};
  return String(text || '').replace(/\{([A-Za-z0-9_]+)\}/g, function (all, key) {
    // An answer wins over a built-in value with the same name (e.g. a "name" question beats the recipient's name).
    var f = findField(survey, key);
    if (f && isInput(f) && answers && hasValue(f, answers[key])) return displayValue(f, answers[key]);
    if (Object.prototype.hasOwnProperty.call(extra, key)) return String(extra[key] === undefined || extra[key] === null ? '' : extra[key]);
    if (f && isInput(f)) return '';
    return all;
  });
}

function pickVariant(v, answers) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  var list = v.variants || [];
  for (var i = 0; i < list.length; i++) if (checkRule(list[i].when, answers)) return list[i].text || '';
  return v['default'] || '';
}

/** Values every template can use besides answers. */
function templateVars(survey, recipient) {
  recipient = recipient || {};
  return {
    organization: recipient.organization || '',
    name: recipient.name || '',
    email: recipient.email || '',
    deadline: formatDeadline(survey.deadline),
    owner: recipient.owner || '',
    booking_link: recipient.bookingLink || ''
  };
}

/** Rows for the finish-screen summary and emails. */
function summaryRows(survey, answers, recipient, fieldIds) {
  var rows = [];
  if (recipient && recipient.organization) rows.push([survey.orgLabel || 'Organization', recipient.organization]);
  var ids = fieldIds && fieldIds.length ? fieldIds : inputFields(survey).map(function (f) { return f.id; });
  ids.forEach(function (id) {
    var f = findField(survey, id);
    if (!f || !isInput(f) || !fieldShown(survey, f, answers)) return;
    var val = displayValue(f, answers[id]);
    if (val) rows.push([shortLabel(f), val]);
  });
  return rows;
}

/**
 * A button's address with {owner}, {booking_link} and other placeholders filled in.
 * An address that used a placeholder and comes out empty, or as anything but a web or mail link, gives ''
 * so the button is hidden. An address with no placeholder is returned as it is.
 */
function fillUrl(url, survey, answers, vars) {
  var raw = String(url || '').trim();
  if (raw.indexOf('{') === -1) return raw;
  var out = fillTemplate(raw, survey, answers, vars).trim();
  if (out === raw) return raw;
  return /^(https?:\/\/|mailto:)/i.test(out) ? out : '';
}

/** Fields that drive a section's progress: its required fields, or all its inputs if none are required. */
function progressFields(section) {
  var inputs = (section.fields || []).filter(isInput);
  var req = inputs.filter(function (f) { return f.required; });
  return req.length ? req : inputs;
}

function slugify(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'survey';
}

// ---------- CC (FYI) people ----------
// Stored in one cell as "Name <email>; Name <email>". Bare emails work too.

/** People from a CC cell. Anything without a valid email is returned in `bad`. */
function parseCc(text) {
  var list = [], bad = [];
  String(text || '').split(/[;\n]+/).forEach(function (part) {
    var p = part.trim();
    if (!p) return;
    var m = p.match(/^(.*?)<\s*([^<>\s]+)\s*>$/);
    var name = m ? m[1].replace(/["']/g, '').trim() : '';
    var email = (m ? m[2] : p).trim();
    if (!m && p.indexOf(' ') !== -1) { var bits = p.split(/\s+/); email = bits.pop(); name = bits.join(' '); }
    name = name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim(); // "Pete (Superintendent)" -> "Pete"
    if (EMAIL_RE.test(email)) list.push({ name: name, email: email });
    else bad.push(p);
  });
  return { list: list, bad: bad };
}

function formatCc(list) {
  return (list || []).map(function (p) { return p.name ? p.name + ' <' + p.email + '>' : p.email; }).join('; ');
}

/** "A", "A and B", "A, B, and C". */
function joinNames(names) {
  var n = (names || []).filter(Boolean);
  if (n.length < 3) return n.join(' and ');
  return n.slice(0, -1).join(', ') + ', and ' + n[n.length - 1];
}

/** Values for the invite ({cc_names}, {cc_line}) and the FYI ({cc_name}, the CC's first name). */
function ccVars(list, person) {
  var names = (list || []).map(function (p) { return p.name || p.email; });
  return {
    cc_names: joinNames(names),
    cc_line: names.length ? "I've also let " + joinNames(names) + ' know this is coming.' : '',
    cc_name: person ? (String(person.name || '').split(/\s+/)[0] || 'there') : ''
  };
}

/** Templates can leave an empty line behind when {cc_line} is blank. */
function tidyEmail(text) {
  return String(text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- Designed emails ----------
// The same text the admin writes, sent as HTML next to the plain-text version. No HTML is ever typed by anyone.
// Colors are UniteGPS's: blue #006FB9 and green #8AAE2E from the logo.

/** Goes up whenever the look below changes, so an old test email no longer counts. */
var EMAIL_DESIGN_VERSION = 1;

/** The design this survey's invites and reminders use, or null for plain text (missing, or anything unknown). */
function emailDesign(survey) {
  var d = survey && survey.emails && survey.emails.design;
  if (!d || d.style !== 'unitegps') return null;
  return { style: 'unitegps', linkLabel: String(d.linkLabel || '').trim() || 'Open the survey', bookingLabel: String(d.bookingLabel || '').trim() || 'Book a call' };
}

/** The rating an email can ask: the first one with no show-if rule on it or its section. */
function emailRating(survey) {
  var free = function (x) { return !(x.showIf && x.showIf.conds && x.showIf.conds.length); };
  var secs = (survey && survey.sections) || [];
  for (var i = 0; i < secs.length; i++) {
    if (!free(secs[i])) continue;
    var fs = secs[i].fields || [];
    for (var j = 0; j < fs.length; j++) if (fs[j].type === 'rating' && free(fs[j])) return fs[j];
  }
  return null;
}

/** A person's link with a score picked. The page fills it in; nothing is saved until they press Send. */
function scoreLink(link, value) {
  return link + (link.indexOf('?') === -1 ? '?' : '&') + 'score=' + value;
}

/** "Hi {name}," with no name becomes "Hi there,". Only a greeting at the start of a line changes. */
function greetTemplate(text, name) {
  if (String(name || '').trim()) return String(text || '');
  return String(text || '').replace(/(^|\n)([ \t]*(?:Hi|Hello|Hey|Dear|Good morning|Good afternoon)) \{name\}/g, '$1$2 there');
}

function escapeHtml(s) {
  return String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** "Sam Owner" -> "SO". */
function initials(name) {
  var w = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  return (w[0].charAt(0) + (w.length > 1 ? w[w.length - 1].charAt(0) : '')).toUpperCase();
}

/**
 * One designed email, or '' when the survey sends plain text. `body` is the template with {placeholders}, `vars` the same values the plain version gets
 * (vars.link and vars.booking_link are the real addresses).
 * opts: { base: PAGE_URL, ownerTitle, note } - note is the line above a test email.
 *
 * - {link} on a line of its own: the score buttons when the survey has a rating (see emailRating), otherwise a button.
 * - {booking_link} on a line of its own: a button. Either one inside a sentence, or used again: a text link.
 * - {owner} or {sender} as the very last line: the sign-off.
 */
function emailHtml(survey, body, vars, opts) {
  opts = opts || {};
  var design = emailDesign(survey);
  if (!design) return '';
  var FONT = "font-family:'Segoe UI',Helvetica,Arial,sans-serif;";
  var LINK = '\uE000', BOOK = '\uE001';
  var clean = {};
  Object.keys(vars || {}).forEach(function (k) { clean[k] = String(vars[k] === undefined || vars[k] === null ? '' : vars[k]).replace(/[\uE000\uE001]/g, ''); });
  var link = clean.link || '', book = clean.booking_link || '';
  clean.link = link ? LINK : ''; clean.booking_link = book ? BOOK : '';
  var tpl = String(body || '').replace(/\r\n?/g, '\n').replace(/[\uE000\uE001]/g, '');
  var text = tidyEmail(fillTemplate(tpl, survey, {}, clean));

  // The sign-off: the last line, when the template ends with {owner} or {sender} alone on it.
  var signer = '', last = /(?:^|\n)[ \t]*\{(owner|sender)\}\s*$/.exec(tpl);
  if (last && String(clean[last[1]]).trim()) {
    signer = String(clean[last[1]]).trim();
    text = text.slice(0, text.length - signer.length).replace(/\s+$/, '');
  }

  var a = function (href, label) { return '<a href="' + escapeHtml(href) + '" target="_blank" class="lk" style="color:#006FB9;text-decoration:underline;">' + escapeHtml(label) + '</a>'; };
  var inline = function (line) {
    var parts = String(line).split(/(https?:\/\/[^\s<>"]+)/), out = '';
    parts.forEach(function (p, i) {
      if (i % 2) { var tail = /[.,;:!?)]*$/.exec(p)[0]; var u = p.slice(0, p.length - tail.length); out += a(u, u) + escapeHtml(tail); }
      else out += escapeHtml(p).split(LINK).join(a(link, design.linkLabel)).split(BOOK).join(a(book, design.bookingLabel));
    });
    return out;
  };
  var P = FONT + 'font-size:16px;line-height:26px;color:#1F2A37;';
  var para = function (lines) { return '<p class="tx" style="margin:0 0 18px;' + P + '">' + lines.map(inline).join('<br>') + '</p>'; };

  var rating = emailRating(survey), usedLink = false, usedBook = false;
  var button = function (href, label, solid) {
    var bg = solid ? '#006FB9' : '#FFFFFF', fg = solid ? '#FFFFFF' : '#006FB9';
    return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;"><tr>' +
      '<td class="' + (solid ? 'bs' : 'bo') + '" align="center" bgcolor="' + bg + '" style="background-color:' + bg + ';border:2px solid #006FB9;border-radius:8px;">' +
      '<a href="' + escapeHtml(href) + '" target="_blank" style="display:block;padding:0 22px;' + FONT + 'font-size:15px;font-weight:600;line-height:42px;mso-line-height-rule:exactly;color:' + fg + ';text-decoration:none;">' +
      '<span class="' + (solid ? 'bst' : 'bot') + '" style="color:' + fg + ';">' + escapeHtml(label) + '</span></a></td></tr></table>';
  };
  var scores = function () {
    var cells = RATING_VALUES.map(function (v, i) {
      var say = v + ' out of 5' + (v === '1' && rating.minLabel ? ', ' + rating.minLabel : v === '5' && rating.maxLabel ? ', ' + rating.maxLabel : '');
      return (i ? '<td width="8" style="width:8px;font-size:0;line-height:0;">&nbsp;</td>' : '') +
        '<td class="bs" width="19%" align="center" bgcolor="#006FB9" style="width:19%;background-color:#006FB9;border-radius:8px;">' +
        '<a href="' + escapeHtml(scoreLink(link, v)) + '" target="_blank" aria-label="' + escapeHtml(say) + '" title="' + escapeHtml(say) + '" style="display:block;' + FONT + 'font-size:20px;font-weight:700;line-height:52px;mso-line-height-rule:exactly;color:#FFFFFF;text-decoration:none;">' +
        '<span class="bst" style="color:#FFFFFF;">' + v + '</span></a></td>';
    }).join('');
    var small = FONT + 'font-size:13px;line-height:18px;color:#4B5B6B;';
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:4px 0 24px;"><tr>' +
      '<td class="pn" bgcolor="#EEF5FA" style="background-color:#EEF5FA;border-radius:12px;padding:22px 22px 18px;">' +
      '<p class="hd" style="margin:0 0 16px;' + FONT + 'font-size:19px;line-height:26px;font-weight:700;color:#12202E;">' + escapeHtml(fillTemplate(rating.label, survey, {}, clean)) + '</p>' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;"><tr>' + cells + '</tr></table>' +
      (rating.minLabel || rating.maxLabel ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr>' +
        '<td class="mu" align="left" style="padding-top:8px;' + small + '">' + escapeHtml(rating.minLabel) + '</td>' +
        '<td class="mu" align="right" style="padding-top:8px;' + small + '">' + escapeHtml(rating.maxLabel) + '</td></tr></table>' : '') +
      '<p class="mu" style="margin:14px 0 0;' + small + '">Pick a score, then press ' + escapeHtml(survey.submitLabel || 'Submit') + ' on the page that opens.</p>' +
      '</td></tr></table>';
  };

  var html = [], preview = [];
  text.split(/\n{2,}/).forEach(function (block, n) {
    var run = [];
    var flush = function () { if (run.length) html.push(para(run)); run = []; };
    block.split('\n').forEach(function (line) {
      var t = line.trim();
      if (t === LINK && !usedLink) { flush(); usedLink = true; html.push(rating ? scores() : button(link, design.linkLabel, true)); return; }
      if (t === BOOK && !usedBook) { flush(); usedBook = true; html.push(button(book, design.bookingLabel, false)); return; }
      run.push(line);
      if (n) preview.push(t.split(LINK).join('').split(BOOK).join(''));
    });
    flush();
  });

  var base = String(opts.base || '').trim().replace(/[?#].*$/, '');
  if (base && base.slice(-1) !== '/') base += '/';
  var sign = !signer ? '' : '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 6px;"><tr>' +
    '<td class="av" width="44" height="44" align="center" valign="middle" bgcolor="#8AAE2E" style="width:44px;height:44px;background-color:#8AAE2E;border-radius:22px;' + FONT + 'font-size:15px;font-weight:700;line-height:44px;mso-line-height-rule:exactly;color:#12202E;"><span class="avt" style="color:#12202E;">' + escapeHtml(initials(signer)) + '</span></td>' +
    '<td style="padding-left:12px;" valign="middle"><span class="hd" style="' + FONT + 'font-size:16px;line-height:22px;font-weight:700;color:#12202E;">' + escapeHtml(signer) + '</span><br>' +
    '<span class="mu" style="' + FONT + 'font-size:14px;line-height:20px;color:#4B5B6B;">' + escapeHtml(opts.ownerTitle && last[1] === 'owner' ? opts.ownerTitle + ', UniteGPS' : 'UniteGPS') + '</span></td></tr></table>';
  var org = String(clean.organization || '').trim();
  var pre = preview.join(' ').replace(/\s+/g, ' ').trim().slice(0, 140);

  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><meta name="x-apple-disable-message-reformatting">' +
    '<title>' + escapeHtml(survey.title) + '</title><style>:root{color-scheme:light dark;supported-color-schemes:light dark}' +
    '@media only screen and (max-width:620px){.pg{padding:0!important}.b1,.b2{border-radius:0!important}.cd{border-radius:0!important;border-left:0!important;border-right:0!important}.px{padding-left:20px!important;padding-right:20px!important}.ph{padding-left:12px!important}.pn{padding-left:16px!important;padding-right:16px!important}}' +
    '@media (prefers-color-scheme:dark){.pg{background-color:#0F1720!important}.cd{background-color:#18232F!important;border-color:#2C3B4A!important}.tx,.hd{color:#EEF3F8!important}.mu{color:#B4C1CE!important}.lk{color:#7CC0F2!important}' +
    '.pn{background-color:#213040!important}.bo{background-color:#18232F!important;border-color:#7CC0F2!important}.bot{color:#7CC0F2!important}.nt{background-color:#3A2E10!important}.ntt{color:#FFE3A3!important}}</style></head>' +
    '<body class="pg" style="margin:0;padding:0;background-color:#EDF1F5;">' +
    (pre ? '<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">' + escapeHtml(pre) + '</div>' : '') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr><td class="pg" align="center" bgcolor="#EDF1F5" style="background-color:#EDF1F5;padding:28px 12px;">' +
    '<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;margin:0 auto;text-align:left;">' +
    (opts.note ? '<tr><td class="nt px" bgcolor="#FFF4D6" style="background-color:#FFF4D6;padding:10px 32px;"><span class="ntt" style="' + FONT + 'font-size:13px;line-height:19px;color:#5C4300;">' + escapeHtml(opts.note) + '</span></td></tr><tr><td height="12" style="height:12px;font-size:0;line-height:0;">&nbsp;</td></tr>' : '') +
    '<tr><td class="cd" bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:1px solid #DCE4EB;border-radius:14px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">' +
    '<tr><td style="padding:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr>' +
    '<td class="b1" width="70%" height="6" bgcolor="#006FB9" style="width:70%;height:6px;font-size:0;line-height:0;background-color:#006FB9;border-radius:13px 0 0 0;">&nbsp;</td>' +
    '<td class="b2" width="30%" height="6" bgcolor="#8AAE2E" style="width:30%;height:6px;font-size:0;line-height:0;background-color:#8AAE2E;border-radius:0 13px 0 0;">&nbsp;</td></tr></table></td></tr>' +
    '<tr><td class="ph" style="padding:22px 32px 16px 24px;">' +
    (base ? '<img src="' + escapeHtml(base) + 'brand/unitegps-email.png" width="172" height="56" alt="UniteGPS" style="display:block;width:172px;height:56px;border:0;' + FONT + 'font-size:22px;font-weight:700;line-height:56px;color:#006FB9;">'
      : '<span style="' + FONT + 'font-size:22px;font-weight:700;color:#006FB9;">UniteGPS</span>') + '</td></tr>' +
    '<tr><td class="px" style="padding:0 32px 26px;">' + html.join('') + sign + '</td></tr></table></td></tr>' +
    '<tr><td class="px" align="center" style="padding:16px 32px 0;"><span class="mu" style="' + FONT + 'font-size:12px;line-height:18px;color:#5A6978;">' +
    (org ? 'Sent to you as the UniteGPS contact for ' + escapeHtml(org) + '.' : 'Sent to you by UniteGPS.') + '</span></td></tr>' +
    '</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>';
}

/* ---------- Starter survey: the yellow. sign-up (from app/src/surveys/yellowSignup.json) ---------- */
var STARTER_SURVEY = {
  "id": "yellow-signup",
  "responseView": [
    "name",
    "path",
    {
      "label": "Migration",
      "fields": [
        "month",
        "weeks"
      ]
    },
    "notes"
  ],
  "title": "yellow. transition sign-up",
  "status": "open",
  "brand": "yellow.",
  "heading": "Plan your migration to yellow.",
  "intro": "yellow. is the new version of Crosswalk. Your logins and data move with you. Choose the month that works best for **{organization}**, and tell us whether you'd like a live session with our team. Please submit by {deadline}. Every district migrates by the end of June.",
  "orgLabel": "District",
  "deadline": "2027-04-01",
  "countdown": true,
  "countdownText": "left to choose",
  "submitLabel": "Submit",
  "resubmitNotice": "You've already sent us your choice. Update anything below and submit again.",
  "sections": [
    {
      "id": "about",
      "title": "About you",
      "numbered": true,
      "progressLabel": "About you",
      "fields": [
        {
          "id": "name",
          "type": "text",
          "label": "Your name",
          "short": "Name",
          "required": true,
          "requiredMessage": "Please add your name.",
          "maxLength": 120,
          "prefill": "name"
        },
        {
          "id": "role",
          "type": "text",
          "label": "Your role",
          "short": "Role",
          "required": true,
          "requiredMessage": "Please add your role.",
          "maxLength": 120
        },
        {
          "id": "email",
          "type": "email",
          "label": "Email",
          "short": "Email",
          "required": true,
          "requiredMessage": "Please add your email.",
          "maxLength": 200,
          "prefill": "email"
        },
        {
          "id": "phone",
          "type": "tel",
          "label": "Best phone number",
          "short": "Phone",
          "maxLength": 40
        }
      ]
    },
    {
      "id": "usage",
      "title": "How your district uses Crosswalk",
      "numbered": true,
      "progressLabel": "Your district",
      "fields": [
        {
          "id": "uses",
          "type": "checkboxes",
          "label": "Which parts of Crosswalk do you use?",
          "short": "Modules used",
          "options": [
            {
              "value": "Routing / Route Creator",
              "label": "Routing / Route Creator"
            },
            {
              "value": "Field trips",
              "label": "Field trips"
            },
            {
              "value": "GPS tracking and Route History",
              "label": "GPS tracking and Route History"
            },
            {
              "value": "Driver tablets (navigation, Stop Check)",
              "label": "Driver tablets (navigation, Stop Check)"
            },
            {
              "value": "Parent app and notifications",
              "label": "Parent app and notifications"
            },
            {
              "value": "SMS / Communication Center",
              "label": "SMS / Communication Center"
            },
            {
              "value": "Inspections",
              "label": "Inspections"
            },
            {
              "value": "Other",
              "label": "Other"
            }
          ]
        },
        {
          "id": "users",
          "type": "checkboxes",
          "label": "Who uses Crosswalk in your district?",
          "short": "Who uses Crosswalk",
          "options": [
            {
              "value": "Transportation director",
              "label": "Transportation director"
            },
            {
              "value": "Routing staff",
              "label": "Routing staff"
            },
            {
              "value": "Dispatch / office staff",
              "label": "Dispatch / office staff"
            },
            {
              "value": "School office staff",
              "label": "School office staff"
            },
            {
              "value": "Drivers",
              "label": "Drivers"
            },
            {
              "value": "Other",
              "label": "Other"
            }
          ]
        }
      ]
    },
    {
      "id": "move",
      "title": "How you'd like to migrate",
      "numbered": true,
      "progressLabel": "Your migration",
      "fields": [
        {
          "id": "path",
          "type": "tiles",
          "label": "Choose one",
          "short": "Path",
          "required": true,
          "requiredMessage": "Please choose how you'd like to migrate.",
          "options": [
            {
              "value": "self",
              "label": "Migrate us on a set date",
              "short": "Set date",
              "icon": "calendar",
              "description": "We migrate your district after hours at the end of your chosen week. You start the next week in yellow., with help articles and videos to get going."
            },
            {
              "value": "session",
              "label": "A live session with our team",
              "short": "Live session",
              "icon": "video",
              "description": "We migrate you during the call and walk you through yellow. together."
            }
          ]
        }
      ]
    },
    {
      "id": "timing",
      "title": "Timing",
      "numbered": true,
      "progressLabel": "Timing",
      "showIf": {
        "match": "all",
        "conds": [
          {
            "field": "path",
            "op": "answered"
          }
        ]
      },
      "fields": [
        {
          "id": "timing_self",
          "type": "note",
          "label": "We'll migrate you after hours at the end of your chosen week and email you the exact date ahead of time.",
          "showIf": {
            "match": "all",
            "conds": [
              {
                "field": "path",
                "op": "is",
                "value": "self"
              }
            ]
          }
        },
        {
          "id": "timing_session",
          "type": "note",
          "label": "Your migration happens during your session, so your session date is your migration date. Pick a month here, then book a time in that month.",
          "showIf": {
            "match": "all",
            "conds": [
              {
                "field": "path",
                "op": "is",
                "value": "session"
              }
            ]
          }
        },
        {
          "id": "month",
          "type": "months",
          "label": "Which month?",
          "short": "Month",
          "required": true,
          "requiredMessage": "Please pick a month.",
          "options": [
            {
              "value": "February",
              "label": "February"
            },
            {
              "value": "March",
              "label": "March"
            },
            {
              "value": "April",
              "label": "April"
            },
            {
              "value": "May",
              "label": "May"
            },
            {
              "value": "June",
              "label": "June"
            }
          ]
        },
        {
          "id": "weeks",
          "type": "checkboxes",
          "label": "Which week of that month works best?",
          "short": "Preferred weeks",
          "showIf": {
            "match": "all",
            "conds": [
              {
                "field": "path",
                "op": "is",
                "value": "self"
              }
            ]
          },
          "options": [
            {
              "value": "1st week",
              "label": "1st week"
            },
            {
              "value": "2nd week",
              "label": "2nd week"
            },
            {
              "value": "3rd week",
              "label": "3rd week"
            },
            {
              "value": "4th week",
              "label": "4th week"
            },
            {
              "value": "No preference",
              "label": "No preference"
            }
          ]
        },
        {
          "id": "avoid",
          "type": "textarea",
          "label": "Any dates or weeks we should avoid?",
          "short": "Dates to avoid",
          "hint": "Testing, breaks, board meetings, etc.",
          "maxLength": 1000,
          "showIf": {
            "match": "all",
            "conds": [
              {
                "field": "path",
                "op": "is",
                "value": "self"
              }
            ]
          }
        },
        {
          "id": "lastDay",
          "type": "date",
          "label": "When is your last day of school?",
          "short": "Last day of school",
          "showIf": {
            "match": "all",
            "conds": [
              {
                "field": "month",
                "op": "startsWith",
                "value": "June"
              }
            ]
          }
        },
        {
          "id": "attendees",
          "type": "textarea",
          "label": "Who should attend the session?",
          "short": "Session attendees",
          "maxLength": 1000,
          "hint": "Names and roles. Invite anyone who uses Crosswalk, like routing, dispatch or office staff.",
          "showIf": {
            "match": "all",
            "conds": [
              {
                "field": "path",
                "op": "is",
                "value": "session"
              }
            ]
          }
        },
        {
          "id": "book",
          "type": "link",
          "label": "Book your session time",
          "url": "https://calendar.app.google/u1G4KGpPYxNASxYj9",
          "showIf": {
            "match": "all",
            "conds": [
              {
                "field": "path",
                "op": "is",
                "value": "session"
              },
              {
                "field": "month",
                "op": "answered"
              }
            ]
          }
        }
      ]
    },
    {
      "id": "else",
      "title": "Anything else?",
      "fields": [
        {
          "id": "notes",
          "type": "textarea",
          "label": "Anything we should know before your migration?",
          "short": "Notes",
          "maxLength": 2000
        }
      ]
    }
  ],
  "done": {
    "heading": "You're all set",
    "text": {
      "default": "{organization} is set to migrate to yellow. in {month}. We'll migrate you after hours at the end of your chosen week and email you the exact date ahead of time.",
      "variants": [
        {
          "when": {
            "match": "all",
            "conds": [
              {
                "field": "path",
                "op": "is",
                "value": "session"
              }
            ]
          },
          "text": "{organization} is set for a live session in {month}. Your migration happens during the call. If you haven't booked a time yet, do that now."
        }
      ]
    },
    "showSummary": true,
    "summaryFields": [
      "path",
      "month",
      "weeks",
      "lastDay",
      "name",
      "email"
    ],
    "link": {
      "enabled": true,
      "label": "Book your session time",
      "url": "https://calendar.app.google/u1G4KGpPYxNASxYj9",
      "showIf": {
        "match": "all",
        "conds": [
          {
            "field": "path",
            "op": "is",
            "value": "session"
          }
        ]
      }
    },
    "footer": "We emailed you a copy. To change anything later, open the same link from your email."
  },
  "emails": {
    "confirmation": {
      "enabled": true,
      "toField": "email",
      "subject": "Your migration to yellow. is set for {month}",
      "body": {
        "default": "Hi {name},\n\nThanks for letting us know. {organization} is set to migrate to yellow. in {month}.\n\nWe'll migrate your district after hours at the end of your chosen week, so you start the next week in yellow. We'll email you the exact date ahead of time, along with help articles and videos.\n\nNeed to change anything? Use the same link from your email to update your answers.\n\nThanks,\nThe UniteGPS team",
        "variants": [
          {
            "when": {
              "match": "all",
              "conds": [
                {
                  "field": "path",
                  "op": "is",
                  "value": "session"
                }
              ]
            },
            "text": "Hi {name},\n\nThanks for letting us know. {organization} is set for a live session in {month}.\n\nYour migration happens during your live session. If you haven't booked yet, pick a time in {month}:\nhttps://calendar.app.google/u1G4KGpPYxNASxYj9\n\nNeed to change anything? Use the same link from your email to update your answers.\n\nThanks,\nThe UniteGPS team"
          }
        ]
      },
      "includeSummary": false,
      "fromName": "UniteGPS",
      "replyTo": "support@unitegps.com"
    },
    "notification": {
      "enabled": true,
      "to": "zach@unitegps.com",
      "subject": "Sign-up: {organization} ({month}, {path})"
    }
  },
  "messages": {
    "closed": {
      "heading": "Sign-ups aren't open yet",
      "text": "Check back soon, or reply to the email we sent you with any questions."
    },
    "invalid": {
      "heading": "We couldn't find your link",
      "text": "Please use the link from your email. If it still doesn't work, contact us at support@unitegps.com."
    }
  }
};
