import type { Field, Section, Survey } from '../survey/types';
import yellow from '../surveys/yellowSignup.json';

let counter = 0;
const uid = (p: string) => `${p}${Date.now().toString(36).slice(-4)}${(counter++).toString(36)}`;

/** A field id from its label: "Your role" -> "your_role" (made unique against `taken`). */
export function fieldId(label: string, taken: Set<string>): string {
  const base = String(label || 'question').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'question';
  let id = /^[0-9]/.test(base) ? 'q_' + base : base;
  let n = 2;
  while (taken.has(id)) id = `${base}_${n++}`;
  return id;
}

export function newField(type: Field['type'], taken: Set<string>): Field {
  const labels: Record<Field['type'], string> = {
    text: 'New question', email: 'Email', tel: 'Phone number', date: 'Date', textarea: 'New question',
    checkboxes: 'Pick any that apply', radio: 'Pick one', tiles: 'Choose one', months: 'Which month?', rating: 'How are we doing?',
    note: 'Help text shown to everyone.', link: 'Open link',
  };
  const f: Field = { id: '', type, label: labels[type] };
  f.id = type === 'note' || type === 'link' ? uid(type + '_') : fieldId(f.label, taken);
  if (type === 'checkboxes' || type === 'radio') f.options = [{ value: 'Option 1', label: 'Option 1' }, { value: 'Option 2', label: 'Option 2' }];
  if (type === 'tiles') f.options = [
    { value: 'a', label: 'First choice', description: 'A sentence about this choice.', icon: 'calendar' },
    { value: 'b', label: 'Second choice', description: 'A sentence about this choice.', icon: 'video' },
  ];
  if (type === 'months') f.options = ['February', 'March', 'April', 'May', 'June'].map((m) => ({ value: m, label: m }));
  if (type === 'textarea') f.maxLength = 1000;
  if (type === 'text') f.maxLength = 200;
  if (type === 'link') f.url = 'https://';
  return f;
}

/**
 * The optional "why?" question added right after a new rating. It shows once the rating is answered.
 * It's an ordinary paragraph question; its short label (the Sheet column) is made unique against `columns`.
 */
export function ratingFollowUp(ratingId: string, taken: Set<string>, columns: Set<string>): Field {
  let short = 'Why';
  for (let n = 2; columns.has(short); n++) short = `Why ${n}`;
  return {
    id: fieldId('why', new Set([...taken, ratingId])), type: 'textarea', label: 'What\'s the main reason for your score?', short, maxLength: 1000,
    showIf: { match: 'all', conds: [{ field: ratingId, op: 'answered' }] },
  };
}

export function newSection(): Section {
  return { id: uid('s'), title: 'New section', numbered: true, progressLabel: '', fields: [] };
}

export function blankSurvey(id: string, title: string): Survey {
  return {
    id, title, status: 'draft',
    brand: 'yellow.', heading: title, intro: 'Hi {name}, thanks for taking a minute to answer a few questions for **{organization}**.',
    orgLabel: 'District', deadline: '', countdown: false, countdownText: 'left', submitLabel: 'Submit',
    resubmitNotice: 'You\'ve already answered. Update anything below and submit again.',
    sections: [{
      id: uid('s'), title: 'About you', numbered: true, progressLabel: '',
      fields: [
        { id: 'name', type: 'text', label: 'Your name', short: 'Name', required: true, requiredMessage: 'Please add your name.', maxLength: 120, prefill: 'name' },
        { id: 'email', type: 'email', label: 'Email', short: 'Email', required: true, requiredMessage: 'Please add your email.', maxLength: 200, prefill: 'email' },
      ],
    }],
    done: {
      heading: 'Thanks!', text: { default: 'We got your answers for {organization}.', variants: [] },
      showSummary: true, summaryFields: [], link: { enabled: false, label: '', url: '' },
      footer: 'To change anything later, open the same link from your email.',
    },
    emails: {
      confirmation: {
        enabled: true, toField: 'email', subject: 'Thanks for your answers',
        body: { default: 'Hi {name},\n\nThanks for answering. Need to change anything? Use the same link from your email.\n\nThanks,\nThe UniteGPS team', variants: [] },
        includeSummary: true, fromName: 'UniteGPS', replyTo: 'support@unitegps.com',
      },
      notification: { enabled: true, to: 'zach@unitegps.com', subject: 'New response: {organization}' },
    },
    messages: {
      closed: { heading: 'This survey is closed', text: 'Reply to the email we sent you with any questions.' },
      invalid: { heading: 'We couldn\'t find your link', text: 'Please use the link from your email. If it still doesn\'t work, contact us at support@unitegps.com.' },
    },
  };
}

export const yellowSurvey = yellow as Survey;

/** Copy a survey under a new id and title, as a draft. */
export function copySurvey(s: Survey, id: string, title: string): Survey {
  const c = JSON.parse(JSON.stringify(s)) as Survey;
  c.id = id; c.title = title; c.status = 'draft';
  return c;
}
