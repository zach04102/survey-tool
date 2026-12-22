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
