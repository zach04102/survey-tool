/*
 * Survey core: rules, validation, values and text templates.
 *
 * Plain JavaScript shared by the page (imported) and the Apps Script backend
 * (copied into Code.gs by scripts/build-gs.mjs, with `export` removed).
 * Keep it free of browser and Apps Script APIs.
 */

export var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export var INPUT_TYPES = ['text', 'email', 'tel', 'date', 'textarea', 'checkboxes', 'radio', 'tiles', 'months', 'rating'];
/** A rating is always 1 to 5. The answer is the string "1" to "5". */
export var RATING_VALUES = ['1', '2', '3', '4', '5'];

/** Fields that hold an answer (help text and link buttons don't). */
export function isInput(field) {
  return INPUT_TYPES.indexOf(field.type) !== -1;
}

export function isListField(field) {
  return field.type === 'checkboxes';
}

export function allFields(survey) {
  var out = [];
  (survey.sections || []).forEach(function (s) { (s.fields || []).forEach(function (f) { out.push(f); }); });
  return out;
}

export function inputFields(survey) {
  return allFields(survey).filter(isInput);
}

export function findField(survey, id) {
  var all = allFields(survey);
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  return null;
}

// ---------- Choices and ratings ----------

/** The choices a field accepts: 1 to 5 for a rating (nothing is stored on the field), otherwise its options. */
export function fieldChoices(field) {
  if (field && field.type === 'rating') return RATING_VALUES.map(function (v) { return { value: v, label: v }; });
  return (field && field.options) || [];
}

/** A rating answer as "1" to "5", or '' for anything else (0, 6, 3.5, "abc", a list). */
export function ratingValue(v) {
  var s = typeof v === 'number' || typeof v === 'string' ? String(v).trim() : '';
  return RATING_VALUES.indexOf(s) !== -1 ? s : '';
}

/** A score at or below this is low: the field's lowAt when it is a whole number from 1 to 4, otherwise 3. */
export function ratingLowAt(field) {
  var n = Number(field && field.lowAt);
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : 3;
}

/** Is this one score low for this rating question? Blank and junk values never are. */
export function isLowScore(field, value) {
  if (!field || field.type !== 'rating') return false;
  var s = ratingValue(value);
  return !!s && Number(s) <= ratingLowAt(field);
}

/** The low ratings in a set of answers, in page order. A rating hidden by a show-if rule is never low. */
export function lowScores(survey, answers) {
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
export function ratingStats(field, values) {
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
export function customerKey(name) {
  return String(name === undefined || name === null ? '' : name).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The Customers tab's "On hold" cell: any text except blank, "no" or "false" counts as on hold. */
export function isHoldText(text) {
  var s = String(text === undefined || text === null ? '' : text).trim().toLowerCase();
  return s !== '' && s !== 'no' && s !== 'false';
}

/**
 * Does a customer's hold count in this survey? Only when the survey follows the hold list (followHolds is true)
 * and the customer is on hold. A survey without the setting ignores holds completely. Every place that acts on
 * a hold asks this one function.
 */
export function holdCounts(survey, onHold) {
  return !!(survey && survey.followHolds === true && onHold);
}

/**
 * What we know about an owner name. `owners` is the Owners tab as [{ name, email, booking }].
 * An owner is usable (ok) only when the name is in the tab with a valid email in `domain`; a booking link
 * counts only when it starts with https://. `note` says what is missing, for the Recipients screen.
 */
export function ownerInfo(owners, name, domain) {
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
export function usesOwnerVars(text) {
  var t = String(text || '');
  return t.indexOf('{owner}') !== -1 || t.indexOf('{booking_link}') !== -1;
}

/**
 * Why a row can't get an email whose text uses {owner} or {booking_link}, or '' when it can.
 * `row` carries ownerOk, owner and bookingLink (what readRecipients_ returns).
 */
export function ownerSkipReason(text, row) {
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

export function checkCond(cond, answers) {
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
export function checkRule(rule, answers) {
  if (!rule || !rule.conds || !rule.conds.length) return true;
  return rule.match === 'any'
    ? rule.conds.some(function (c) { return checkCond(c, answers); })
    : rule.conds.every(function (c) { return checkCond(c, answers); });
}

/** Is this field visible? Its section must be visible too. */
export function fieldShown(survey, field, answers) {
  var secs = survey.sections || [];
  for (var i = 0; i < secs.length; i++) {
    if ((secs[i].fields || []).indexOf(field) !== -1) {
      return checkRule(secs[i].showIf, answers) && checkRule(field.showIf, answers);
    }
  }
  return checkRule(field.showIf, answers);
}

// ---------- Values ----------

export function hasValue(field, v) {
  if (Array.isArray(v)) return v.length > 0;
  var s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) return false;
  return field.type === 'email' ? EMAIL_RE.test(s) : true;
}

/** Year a month falls in, counting from `now`: this year if not yet past, otherwise next year. */
export function yearFor(monthName, now) {
  now = now || new Date();
  var m = MONTH_NAMES.indexOf(String(monthName).split(' ')[0]);
  if (m === -1) return null;
  return m >= now.getMonth() ? now.getFullYear() : now.getFullYear() + 1;
}

function pad(n) { return (n < 10 ? '0' : '') + n; }

/** "2027-04-01" -> "April 1". Other text is returned as is. */
export function formatDeadline(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  return MONTH_NAMES[+m[2] - 1] + ' ' + (+m[3]);
}

/** "2027-06-04" -> "June 4, 2027". */
export function formatDate(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  return MONTH_NAMES[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1];
}

/** Days from `now` to a YYYY-MM-DD date (negative once past), or null. */
export function daysUntil(iso, now) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  now = now || new Date();
  var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var due = new Date(+m[1], +m[2] - 1, +m[3]);
  return Math.round((due.getTime() - today.getTime()) / 86400000);
}

export function todayIso(now) {
  now = now || new Date();
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

/** Option label for a stored value (choice tiles store a short value). */
export function optionLabel(field, value) {
  var opts = field.options || [];
  for (var i = 0; i < opts.length; i++) if (opts[i].value === value) return opts[i].label;
  return value;
}

/** How an answer reads in the summary, emails and the Sheet. */
export function displayValue(field, v) {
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
export function shortLabel(field) {
  return (field.short && String(field.short).trim()) || field.label || field.id;
}

// ---------- Validation ----------

/** Cleaned answers for every input field: trimmed, capped, choices limited to real options. */
export function cleanAnswers(survey, data) {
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
export function fieldError(field, answers) {
  var v = answers[field.id];
  var s = typeof v === 'string' ? v.trim() : '';
  if (field.type === 'email' && s && !EMAIL_RE.test(s)) return 'That email doesn\'t look right.';
  if (field.required && !hasValue(field, v)) return field.requiredMessage || (field.type === 'rating' ? 'Please pick a score.' : 'Please fill this in.');
  return '';
}

/** [[fieldId, message], ...] for visible fields, in page order. */
export function validate(survey, answers) {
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

export function fillTemplate(text, survey, answers, extra) {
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

export function pickVariant(v, answers) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  var list = v.variants || [];
  for (var i = 0; i < list.length; i++) if (checkRule(list[i].when, answers)) return list[i].text || '';
  return v['default'] || '';
}

/** Values every template can use besides answers. */
export function templateVars(survey, recipient) {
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
export function summaryRows(survey, answers, recipient, fieldIds) {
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
export function fillUrl(url, survey, answers, vars) {
  var raw = String(url || '').trim();
  if (raw.indexOf('{') === -1) return raw;
  var out = fillTemplate(raw, survey, answers, vars).trim();
  if (out === raw) return raw;
  return /^(https?:\/\/|mailto:)/i.test(out) ? out : '';
}

/** Fields that drive a section's progress: its required fields, or all its inputs if none are required. */
export function progressFields(section) {
  var inputs = (section.fields || []).filter(isInput);
  var req = inputs.filter(function (f) { return f.required; });
  return req.length ? req : inputs;
}

export function slugify(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'survey';
}

// ---------- CC (FYI) people ----------
// Stored in one cell as "Name <email>; Name <email>". Bare emails work too.

/** People from a CC cell. Anything without a valid email is returned in `bad`. */
export function parseCc(text) {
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

export function formatCc(list) {
  return (list || []).map(function (p) { return p.name ? p.name + ' <' + p.email + '>' : p.email; }).join('; ');
}

/** "A", "A and B", "A, B, and C". */
export function joinNames(names) {
  var n = (names || []).filter(Boolean);
  if (n.length < 3) return n.join(' and ');
  return n.slice(0, -1).join(', ') + ', and ' + n[n.length - 1];
}

/** Values for the invite ({cc_names}, {cc_line}) and the FYI ({cc_name}, the CC's first name). */
export function ccVars(list, person) {
  var names = (list || []).map(function (p) { return p.name || p.email; });
  return {
    cc_names: joinNames(names),
    cc_line: names.length ? "I've also let " + joinNames(names) + ' know this is coming.' : '',
    cc_name: person ? (String(person.name || '').split(/\s+/)[0] || 'there') : ''
  };
}

/** Templates can leave an empty line behind when {cc_line} is blank. */
export function tidyEmail(text) {
  return String(text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- Designed emails ----------
// The same text the admin writes, sent as HTML next to the plain-text version. No HTML is ever typed by anyone.
// Colors are UniteGPS's: blue #006FB9 and green #8AAE2E from the logo.

/** Goes up whenever the look below changes, so an old test email no longer counts. */
export var EMAIL_DESIGN_VERSION = 1;

/** The design this survey's invites and reminders use, or null for plain text (missing, or anything unknown). */
export function emailDesign(survey) {
  var d = survey && survey.emails && survey.emails.design;
  if (!d || d.style !== 'unitegps') return null;
  return { style: 'unitegps', linkLabel: String(d.linkLabel || '').trim() || 'Open the survey', bookingLabel: String(d.bookingLabel || '').trim() || 'Book a call' };
}

/** The rating an email can ask: the first one with no show-if rule on it or its section. */
export function emailRating(survey) {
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
export function scoreLink(link, value) {
  return link + (link.indexOf('?') === -1 ? '?' : '&') + 'score=' + value;
}

/** "Hi {name}," with no name becomes "Hi there,". Only a greeting at the start of a line changes. */
export function greetTemplate(text, name) {
  if (String(name || '').trim()) return String(text || '');
  return String(text || '').replace(/(^|\n)([ \t]*(?:Hi|Hello|Hey|Dear|Good morning|Good afternoon)) \{name\}/g, '$1$2 there');
}

export function escapeHtml(s) {
  return String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** "Sam Owner" -> "SO". */
export function initials(name) {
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
export function emailHtml(survey, body, vars, opts) {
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
