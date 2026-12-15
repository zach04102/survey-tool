/**
 * Survey tool — Apps Script backend
 *
 * GENERATED FILE NOTICE: Code.gs is built from backend/Code.src.gs by `node scripts/build-gs.mjs`,
 * which inlines the shared survey logic (app/src/survey/core.js) and the starter survey.
 * Edit the source files, rebuild, and commit Code.gs: pushing to main deploys it (.github/workflows/apps-script.yml).
 * Edits made in the Apps Script editor are overwritten by the next deploy.
 *
 * Bound to the hub spreadsheet. Tabs:
 *   Surveys    — one row per survey: id, title, status, the tabs it uses, and its full definition (JSON)
 *   Settings   — Key / Value pairs shared by all surveys (PAGE_URL, ...)
 *   <survey> Recipients — Token | Organization | Name | Email | Link | Status | Submitted at
 *   <survey> Responses  — Submitted at | Updated at | Token | <org label> | one column per question
 * Columns are found by their header text, so you can reorder them or add your own (e.g. "Assigned to");
 * the script never overwrites columns it doesn't own.
 *
 * Web app (Deploy > Manage deployments; Execute as: Me; Who has access: Anyone):
 *   GET  ?api=load&d=<token>                 -> the survey and saved answers for one link
 *   POST {action:'submit', token, data}      -> save answers, send emails
 *   GET  ?api=adminConfig                    -> Google sign-in settings for the admin page (no secrets)
 *   POST {action:'admin', idToken|key, op, ...} -> builder, recipients, responses
 *
 * Admin sign-in: Google sign-in (an ID token from a unitegps.com account listed in ADMIN_EMAILS), or the
 * admin key while ALLOW_ADMIN_KEY is TRUE. See README > Google sign-in.
 */

var TABS = { surveys: 'Surveys', settings: 'Settings' };
var SURVEY_HEADERS = ['ID', 'Title', 'Status', 'Recipients tab ID', 'Responses tab ID', 'Updated', 'Definition'];
var RECIPIENT_COLS = {
  token: ['Token'],
  organization: ['Organization', 'District'],
  name: ['Name', 'Contact name'],
  email: ['Email', 'Contact email'],
  link: ['Link'],
  status: ['Status'],
  submitted: ['Submitted at']
};
var RECIPIENT_HEADERS = ['Token', 'Organization', 'Name', 'Email', 'Link', 'Status', 'Submitted at'];
var DEFAULT_SETTINGS = [
  ['PAGE_URL', 'https://zach04102.github.io/survey-tool/', 'Address of the survey page. Links are built from it.'],
  ['ADMIN_URL', 'https://zach04102.github.io/survey-tool/#/admin', 'Address of the admin side.'],
  ['GOOGLE_CLIENT_ID', '', 'OAuth client ID for admin sign-in (Google Cloud > APIs & Services > Credentials). Blank turns Google sign-in off.'],
  ['ADMIN_DOMAIN', 'unitegps.com', 'Google Workspace domain every admin must belong to.'],
  ['ADMIN_EMAILS', 'zach@unitegps.com', 'Who can sign in to the admin side with Google (comma-separated).'],
  ['ALLOW_ADMIN_KEY', 'TRUE', 'TRUE lets the admin key still work. Set FALSE once Google sign-in works.']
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

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.api === 'adminConfig') {
    var cfg = getSettings_();
    return json_({ clientId: setting_(cfg, 'GOOGLE_CLIENT_ID'), domain: setting_(cfg, 'ADMIN_DOMAIN'), allowKey: keyAllowed_(cfg) });
  }
  if (p.api === 'load') {
    try { return json_(loadForToken_(String(p.d || '').trim())); }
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
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'admin') return json_(admin_(body));
    // Older pages post { token, data } with no action.
    return json_(submit_(String(body.token || '').trim(), body.data || {}));
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

/** Survey, recipient and saved answers for one link. Email settings never leave the server. */
function loadForToken_(token) {
  var found = findToken_(token);
  if (!found) return { view: 'invalid', token: '', survey: null, recipient: null, existing: null };
  var pub = publicSurvey_(found.survey);
  if (found.survey.status !== 'open') return { view: 'closed', token: '', survey: pub, recipient: null, existing: null };
  return {
    view: 'form',
    token: token,
    survey: pub,
    recipient: { name: found.recipient.name, email: found.recipient.email, organization: found.recipient.organization },
    existing: readResponse_(found.survey, found.responses, token)
  };
}

function publicSurvey_(def) {
  var copy = JSON.parse(JSON.stringify(def));
  delete copy.emails;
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

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    writeResponse_(survey, found, token, answers);
  } finally {
    lock.releaseLock();
  }

  try { sendEmails_(survey, found.recipient, answers); } catch (err) { console.error('Email failed: ' + err); }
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

/* ---------- Admin ---------- */

/** Who is asking: a signed-in admin's email, 'admin key', or null. */
function adminWho_(body) {
  var s = getSettings_();
  if (body.idToken) return verifyGoogleAdmin_(String(body.idToken), s);
  var key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (keyAllowed_(s) && key && String(body.key || '') === key) return 'admin key';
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
  if (!hit) cache.put(ck, JSON.stringify(info), Math.max(1, Math.min(300, Math.floor((expMs - Date.now()) / 1000))));
  return email;
}

function admin_(body) {
  var who = adminWho_(body);
  if (!who) {
    Utilities.sleep(800); // slow down guessing
    return { ok: false, error: 'auth' };
  }
  switch (body.op) {
    case 'ping': return { ok: true, who: who };
    case 'list': return { ok: true, surveys: listSurveys_(), sheetUrl: ss_().getUrl(), pageUrl: getSettings_().PAGE_URL };
    case 'get': return { ok: true, survey: requireSurvey_(body.id).def };
    case 'save': return withLock_(function () { return { ok: true, survey: saveSurvey_(body.survey) }; });
    case 'recipients': return { ok: true, rows: readRecipients_(requireSurvey_(body.id)) };
    case 'saveRecipients': return withLock_(function () { return { ok: true, rows: saveRecipients_(requireSurvey_(body.id), body.rows || []) }; });
    case 'responses': return { ok: true, table: readResponses_(requireSurvey_(body.id)) };
    default: return { ok: false, error: 'Unknown request.' };
  }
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
  saveSurveyRow_(def, recId, respId);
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

function readRecipients_(s) {
  var sh = sheetById_(s.recipientsId);
  if (!sh || sh.getLastRow() < 2) return [];
  var c = recipientCols_(sh);
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues();
  return vals.map(function (r) {
    var get = function (k) { return c[k] ? String(r[c[k] - 1]).trim() : ''; };
    return { token: get('token'), organization: get('organization'), name: get('name'), email: get('email'),
      link: get('link'), status: get('status'), submitted: get('submitted') };
  }).filter(function (r) { return r.token || r.organization || r.name || r.email; });
}

/**
 * Replace the recipient list with `rows`. Rows keep their token (so links never change);
 * new rows get one. Removing a row disables its link but keeps any answers in Responses.
 */
function saveRecipients_(s, rows) {
  var sh = sheetById_(s.recipientsId);
  var c = recipientCols_(sh);
  ['token', 'organization', 'name', 'email', 'link', 'status', 'submitted'].forEach(function (k, i) {
    if (!c[k]) { var col = sh.getLastColumn() + 1; sh.getRange(1, col).setValue(RECIPIENT_HEADERS[i]).setFontWeight('bold'); c[k] = col; }
  });
  var width = sh.getLastColumn();
  var old = {};
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues().forEach(function (r) {
      var t = String(r[c.token - 1]).trim(); if (t) old[t] = r;
    });
  }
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
    line[c.link - 1] = base ? base + '?d=' + token : '';
    return line;
  }).filter(function (line) { return line[c.organization - 1] || line[c.name - 1] || line[c.email - 1]; });

  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, width).clearContent();
  if (out.length) sh.getRange(2, 1, out.length, width).setValues(out);
  CacheService.getScriptCache().removeAll(Object.keys(old).map(function (t) { return 'tok:' + t; }));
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

function allSurveyRows_() {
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

/** Add any missing headers at the end; returns the header map. */
function ensureColumns_(sh, headers) {
  var map = headerMap_(sh);
  var next = sh.getLastColumn() + 1;
  headers.forEach(function (h) {
    if (!map[h]) { sh.getRange(1, next).setValue(h).setFontWeight('bold'); map[h] = next; next++; }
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
//@@CORE@@

/* ---------- Starter survey: the yellow. sign-up (from app/src/surveys/yellowSignup.json) ---------- */
var STARTER_SURVEY = //@@STARTER@@;
