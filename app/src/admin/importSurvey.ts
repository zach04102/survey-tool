/*
 * Turn pasted text (usually a survey written by Claude) into a survey the builder can open.
 * Forgiving about shape: code fences, missing settings, options written as plain strings.
 * Strict about the things that would break the form: question ids, types, choices, rules.
 */
import type { EmailSettings, Field, FieldType, Option, OutreachEmail, Rule, Section, Survey, Variants } from '../survey/types';
import { fieldChoices } from '../survey/core.js';
import { blankSurvey } from './templates';

const TYPES: FieldType[] = ['text', 'email', 'tel', 'date', 'textarea', 'checkboxes', 'radio', 'tiles', 'months', 'rating', 'note', 'link'];
const WITH_OPTIONS: FieldType[] = ['checkboxes', 'radio', 'tiles', 'months'];
const OPS = ['is', 'isNot', 'includes', 'notIncludes', 'startsWith', 'answered', 'empty'];

export class ImportError extends Error {
  constructor(public problems: string[]) { super(problems.join(' ')); }
}

/** Pull the JSON object out of pasted text, even with ```json fences or words around it. */
function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.indexOf('{'), end = body.lastIndexOf('}');
  if (start === -1 || end <= start) throw new ImportError(['That doesn\'t look like a survey. Paste the whole block Claude wrote, starting with {.']);
  try { return JSON.parse(body.slice(start, end + 1)); }
  catch (e) { throw new ImportError([`The survey text has a formatting error (${(e as Error).message}). Ask Claude to write it again as valid JSON.`]); }
}

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v === undefined || v === null ? d : String(v));
const slugValue = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'choice';

function normOptions(raw: unknown, type: FieldType, where: string, problems: string[]): Option[] {
  if (!Array.isArray(raw) || !raw.length) { problems.push(`${where} needs at least one choice.`); return []; }
  const out: Option[] = raw.map((o, i) => {
    if (typeof o === 'string') return { value: type === 'tiles' ? slugValue(o) : o, label: o };
    const obj = (o || {}) as Record<string, unknown>;
    const label = str(obj.label ?? obj.title ?? obj.value, `Choice ${i + 1}`);
    const opt: Option = { value: type === 'tiles' ? str(obj.value, slugValue(label)) : label, label };
    if (type === 'tiles') { opt.description = str(obj.description); if (obj.icon) opt.icon = str(obj.icon); }
    return opt;
  });
  const seen = new Set<string>();
  out.forEach((o) => { if (seen.has(o.value)) problems.push(`${where} has the choice "${o.label}" twice.`); seen.add(o.value); });
  return out;
}

function normRule(raw: unknown): Rule | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const conds = Array.isArray(r.conds) ? r.conds : Array.isArray(r.conditions) ? r.conditions : [];
  if (!conds.length) return undefined;
  return {
    match: r.match === 'any' ? 'any' : 'all',
    conds: conds.map((c) => {
      const o = (c || {}) as Record<string, unknown>;
      return { field: str(o.field), op: str(o.op, 'answered') as Rule['conds'][number]['op'], ...(o.value !== undefined ? { value: str(o.value) } : {}) };
    }),
  };
}

function normVariants(raw: unknown, fallback: Variants): Variants {
  if (typeof raw === 'string') return { default: raw, variants: [] };
  if (!raw || typeof raw !== 'object') return fallback;
  const r = raw as Record<string, unknown>;
  return {
    default: str(r.default, fallback.default),
    variants: (Array.isArray(r.variants) ? r.variants : []).map((v) => {
      const o = (v || {}) as Record<string, unknown>;
      return { when: normRule(o.when) || { match: 'all' as const, conds: [] }, text: str(o.text) };
    }),
  };
}

/** The invite or reminder email, kept when the pasted survey has one with a subject or a body. */
function outreach(emails: Record<string, unknown>, kind: 'invite' | 'reminder'): { invite?: OutreachEmail; reminder?: OutreachEmail } {
  const o = emails[kind];
  if (!o || typeof o !== 'object') return {};
  const e = o as Record<string, unknown>;
  const mail = { subject: str(e.subject), body: str(e.body) };
  return mail.subject.trim() || mail.body.trim() ? { [kind]: mail } : {};
}

/** The email design with its two button labels. Missing means plain text; a design this app doesn't have is a listed problem. */
function design(raw: unknown, problems: string[]): Pick<EmailSettings, 'design'> {
  if (raw === undefined || raw === null) return {};
  const d = (typeof raw === 'object' ? raw : { style: raw }) as Record<string, unknown>;
  if (d.style !== 'unitegps' || typeof raw !== 'object') {
    problems.push(`The email design "${str(d.style)}" isn't one this tool has. Use "design": { "style": "unitegps" }, or leave design out for plain text.`);
    return {};
  }
  const linkLabel = str(d.linkLabel).trim(), bookingLabel = str(d.bookingLabel).trim();
  return { design: { style: 'unitegps', ...(linkLabel ? { linkLabel } : {}), ...(bookingLabel ? { bookingLabel } : {}) } };
}

/** Pasted text -> a draft survey with the given id. Throws ImportError listing every problem found. */
export function importSurvey(text: string, id: string, titleOverride: string): Survey {
  const raw = extractJson(text) as Record<string, unknown>;
  const problems: string[] = [];
  const title = titleOverride.trim() || str(raw.title).trim() || 'Untitled survey';
  const base = blankSurvey(id, title);

  // Sections and questions
  const rawSections = Array.isArray(raw.sections) ? raw.sections : [];
  if (!rawSections.length) problems.push('The survey needs at least one section with questions.');
  const ids = new Set<string>();
  const columns = new Set<string>();
  const sections: Section[] = rawSections.map((rs, si) => {
    const s = (rs || {}) as Record<string, unknown>;
    const fields: Field[] = (Array.isArray(s.fields) ? s.fields : Array.isArray(s.questions) ? s.questions : []).map((rf, fi) => {
      const f = (rf || {}) as Record<string, unknown>;
      const type = str(f.type) as FieldType;
      const label = str(f.label ?? f.question ?? f.text);
      const where = `Question "${label || `${si + 1}.${fi + 1}`}"`;
      if (!TYPES.includes(type)) problems.push(`${where} has an unknown type "${str(f.type)}". Use one of: ${TYPES.join(', ')}.`);
      let fid = str(f.id).replace(/[^A-Za-z0-9_]/g, '');
      if (!fid) fid = `${type || 'q'}_${si + 1}_${fi + 1}`;
      if (ids.has(fid)) problems.push(`Two questions share the id "${fid}".`);
      ids.add(fid);
      const field: Field = { id: fid, type, label };
      if (!label && type !== 'link') problems.push(`${where} has no text.`);
      for (const k of ['short', 'hint', 'requiredMessage', 'url'] as const) if (f[k]) field[k] = str(f[k]);
      if (f.required) field.required = true;
      if (typeof f.maxLength === 'number') field.maxLength = f.maxLength;
      if (['name', 'email', 'organization'].includes(str(f.prefill))) field.prefill = str(f.prefill) as Field['prefill'];
      if (WITH_OPTIONS.includes(type)) field.options = normOptions(f.options ?? f.choices, type, where, problems);
      if (type === 'rating') {
        // Always 1 to 5, so no options are stored. Only the two end labels and the low mark can be set.
        if (f.minLabel) field.minLabel = str(f.minLabel);
        if (f.maxLabel) field.maxLabel = str(f.maxLabel);
        if (f.lowAt !== undefined && f.lowAt !== null && f.lowAt !== '') {
          const n = typeof f.lowAt === 'number' ? f.lowAt : typeof f.lowAt === 'string' && /^\d+$/.test(f.lowAt.trim()) ? Number(f.lowAt) : NaN;
          if ([1, 2, 3, 4].includes(n)) field.lowAt = n;
          else problems.push(`${where} has lowAt "${str(f.lowAt)}". Use a whole number from 1 to 4 (a score at or below it counts as low).`);
        }
      }
      const rule = normRule(f.showIf);
      if (rule) field.showIf = rule;
      if (type !== 'note' && type !== 'link') {
        const col = (field.short || field.label).trim();
        if (columns.has(col)) problems.push(`Two questions would share the Sheet column "${col}". Give one a different short label.`);
        columns.add(col);
      }
      return field;
    });
    const sec: Section = {
      id: str(s.id) || `s${si + 1}`,
      title: str(s.title),
      numbered: s.numbered === undefined ? true : !!s.numbered,
      progressLabel: str(s.progressLabel),
      fields,
    };
    const rule = normRule(s.showIf);
    if (rule) sec.showIf = rule;
    return sec;
  });

  // Rules must point at real questions with real choices.
  const all = sections.flatMap((s) => s.fields);
  const check = (rule: Rule | undefined, where: string) => rule?.conds.forEach((c) => {
    const f = all.find((x) => x.id === c.field);
    if (!f) { problems.push(`${where} depends on "${c.field}", which isn't a question in this survey.`); return; }
    if (!OPS.includes(c.op)) problems.push(`${where} uses an unknown condition "${c.op}".`);
    // fieldChoices gives a rating its 1 to 5 (written as text or numbers; both arrive here as text).
    const choices = f.type === 'rating' ? fieldChoices(f) : f.options;
    if (choices && ['is', 'isNot', 'includes', 'notIncludes'].includes(c.op) && !choices.some((o) => o.value === c.value)) {
      problems.push(f.type === 'rating'
        ? `${where} checks for "${c.value ?? ''}", but "${f.label}" is a rating: use 1, 2, 3, 4 or 5.`
        : `${where} checks for "${c.value}", which isn't a choice of "${f.label}".`);
    }
  });
  sections.forEach((s) => { check(s.showIf, `Section "${s.title}"`); s.fields.forEach((f) => check(f.showIf, `Question "${f.label}"`)); });

  // Page, finish screen, emails: anything missing falls back to the blank survey's wording.
  const rd = (raw.done || {}) as Record<string, unknown>;
  const rlink = (rd.link || {}) as Record<string, unknown>;
  const re = (raw.emails || {}) as Record<string, unknown>;
  const rc = (re.confirmation || {}) as Record<string, unknown>;
  const rn = (re.notification || {}) as Record<string, unknown>;
  const rm = (raw.messages || {}) as Record<string, Record<string, unknown>>;
  const be = base.emails!;
  const survey: Survey = {
    ...base,
    title,
    status: 'draft',
    // Only a pasted true is kept. Anything else leaves the setting out, so the survey ignores holds.
    ...(raw.followHolds === true ? { followHolds: true } : {}),
    brand: str(raw.brand, base.brand),
    heading: str(raw.heading, title),
    intro: str(raw.intro, base.intro),
    orgLabel: str(raw.orgLabel, base.orgLabel),
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.deadline)) ? str(raw.deadline) : '',
    countdown: !!raw.countdown && /^\d{4}-\d{2}-\d{2}$/.test(str(raw.deadline)),
    countdownText: str(raw.countdownText, 'left'),
    submitLabel: str(raw.submitLabel, base.submitLabel),
    resubmitNotice: str(raw.resubmitNotice, base.resubmitNotice),
    sections,
    done: {
      heading: str(rd.heading, base.done.heading),
      text: normVariants(rd.text, base.done.text),
      showSummary: rd.showSummary === undefined ? true : !!rd.showSummary,
      summaryFields: Array.isArray(rd.summaryFields) ? rd.summaryFields.map(String).filter((x) => ids.has(x)) : [],
      link: { enabled: !!rlink.enabled && !!rlink.url, label: str(rlink.label), url: str(rlink.url), ...(normRule(rlink.showIf) ? { showIf: normRule(rlink.showIf) } : {}) },
      footer: str(rd.footer, base.done.footer),
    },
    emails: {
      confirmation: {
        enabled: rc.enabled === undefined ? be.confirmation.enabled : !!rc.enabled,
        toField: ids.has(str(rc.toField)) ? str(rc.toField) : (all.find((f) => f.type === 'email')?.id || ''),
        subject: str(rc.subject, be.confirmation.subject),
        body: normVariants(rc.body, be.confirmation.body),
        includeSummary: rc.includeSummary === undefined ? true : !!rc.includeSummary,
        fromName: str(rc.fromName, be.confirmation.fromName),
        replyTo: str(rc.replyTo, be.confirmation.replyTo),
      },
      notification: {
        enabled: rn.enabled === undefined ? be.notification.enabled : !!rn.enabled,
        to: str(rn.to, be.notification.to),
        subject: str(rn.subject, be.notification.subject),
      },
      ...outreach(re, 'invite'),
      ...outreach(re, 'reminder'),
      ...design(re.design, problems),
      // The low-score alert setting is kept when the pasted survey has one. Missing means on.
      ...(re.lowScore && typeof re.lowScore === 'object'
        ? { lowScore: { enabled: (re.lowScore as Record<string, unknown>).enabled !== false, to: str((re.lowScore as Record<string, unknown>).to) } } : {}),
    },
    messages: {
      closed: { heading: str(rm.closed?.heading, base.messages.closed.heading), text: str(rm.closed?.text, base.messages.closed.text) },
      invalid: { heading: str(rm.invalid?.heading, base.messages.invalid.heading), text: str(rm.invalid?.text, base.messages.invalid.text) },
    },
  };
  if (survey.done.text) survey.done.text.variants.forEach((v) => check(v.when, 'A finish-screen message version'));
  survey.emails!.confirmation.body.variants.forEach((v) => check(v.when, 'An email version'));

  if (problems.length) throw new ImportError(problems);
  return survey;
}
