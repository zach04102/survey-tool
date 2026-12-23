import type { OwnerOption } from '../api';
import type { OutreachEmail, Survey } from '../survey/types';
import { EMAIL_DESIGN_VERSION, emailDesign, emailRating, usesOwnerVars } from '../survey/core.js';

const text = (t?: OutreachEmail) => (t ? (t.subject || '') + (t.body || '') : '');

/** Is the Owners tab part of the test? Only when the email or the replies use it. */
export const ownersInSig = (survey: Survey, kind: 'invite' | 'reminder' | 'fyi', toOwners: boolean) =>
  toOwners || usesOwnerVars(text(survey.emails?.[kind]) + (kind === 'invite' ? text(survey.emails?.fyi) : ''));

/**
 * Everything a test email covers, as one string: when it changes, the send window asks for a new test.
 * Mirrors sendSig_ and designSig_ in backend/Code.src.gs. A change there needs the same change here.
 */
export function sendSig(o: {
  survey: Survey; kind: 'invite' | 'reminder' | 'fyi'; from: string; fromName: string; replyTo: string; toOwners: boolean; owners: OwnerOption[];
}): string {
  const tpl = o.survey.emails?.[o.kind], fyi = o.kind === 'invite' ? o.survey.emails?.fyi : undefined;
  const parts: unknown[] = [o.from, o.fromName.trim(), o.replyTo.trim(), tpl?.subject, tpl?.body, fyi?.subject, fyi?.body];
  // FYIs are never designed.
  const design = o.kind === 'fyi' ? null : emailDesign(o.survey);
  if (design) {
    const q = emailRating(o.survey);
    parts.push('design', [EMAIL_DESIGN_VERSION, design, q?.label, q?.minLabel, q?.maxLabel, o.survey.submitLabel, o.owners.map((x) => [x.name, x.title])]);
  }
  if (ownersInSig(o.survey, o.kind, o.toOwners)) parts.push('owners', o.toOwners, o.owners.map((x) => [x.name, x.email, x.bookingLink]));
  return JSON.stringify(parts);
}
