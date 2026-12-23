import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Answers, Field, Recipient, Survey, SubmitResult } from '../survey/types';
import {
  checkRule, emailRating, fieldError, fillTemplate, fillUrl, greetTemplate, inputFields, isListField, pickVariant, ratingValue, summaryRows, templateVars, validate,
} from '../survey/core.js';
import { clearDraft, loadDraft, saveDraft } from '../draft';
import { Collapsible, FieldView } from './Fields';
import { Countdown, ProgressBar, reduceMotion, RichText, SectionCard, sectionFraction } from './Bits';

/** Starting answers: saved answers if there are any, otherwise prefills from the recipient. */
export function initialAnswers(survey: Survey, recipient: Recipient | null, existing: Answers | null): Answers {
  const out: Answers = {};
  for (const f of inputFields(survey)) {
    const prev = existing?.[f.id];
    if (existing && prev !== undefined) out[f.id] = prev;
    else if (f.prefill && recipient) out[f.id] = recipient[f.prefill] || '';
    else out[f.id] = isListField(f) ? [] : '';
  }
  return out;
}

export interface SurveyFormProps {
  survey: Survey;
  recipient: Recipient | null;
  existing: Answers | null;
  /** Autosave key. Leave empty to turn autosave off (the builder preview). */
  draftToken?: string;
  submit: (answers: Answers) => Promise<SubmitResult>;
  onDone: (answers: Answers) => void;
  /**
   * Called when the person changes an answer for the first time (any input type). Saved answers or a draft
   * loading don't count. The builder preview leaves this out.
   */
  onFirstChange?: () => void;
  networkMessage?: string;
  /** A score picked in the email ("1" to "5"). Filled into the survey's emailed rating; nothing is saved until they submit. */
  pickedScore?: string;
}

export function SurveyForm({ survey, recipient, existing, draftToken, submit, onDone, onFirstChange, networkMessage, pickedScore }: SurveyFormProps) {
  const start = useMemo(() => initialAnswers(survey, recipient, existing), [survey, recipient, existing]);
  const draft = useMemo(() => (draftToken ? loadDraft(survey.id, draftToken) : null), [survey.id, draftToken]);
  // The score they clicked in the email beats an earlier draft or saved answer: it's the newest thing they told us.
  const rating = useMemo(() => emailRating(survey), [survey]);
  const picked = ratingValue(pickedScore);
  const [answers, setAnswers] = useState<Answers>(() => {
    const a = draft ? { ...start, ...draft } : start;
    return picked && rating ? { ...a, [rating.id]: picked } : a;
  });
  const [showDraftNote, setShowDraftNote] = useState(!!draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [shake, setShake] = useState<Record<string, number>>({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const els = useRef<Record<string, HTMLElement | null>>({});
  const touched = useRef(false);
  const animate = useRef(!reduceMotion()).current;

  // In the builder the survey changes as you edit: keep answers, add new questions.
  useEffect(() => {
    setAnswers((a) => {
      const next = { ...start, ...a };
      for (const f of inputFields(survey)) if (next[f.id] === undefined) next[f.id] = isListField(f) ? [] : '';
      return next;
    });
  }, [survey, start]);

  useEffect(() => {
    if (!draftToken || !touched.current) return;
    const t = setTimeout(() => {
      if (saveDraft(survey.id, draftToken, answers)) { setSavedFlash(true); setTimeout(() => setSavedFlash(false), 1600); }
    }, 500);
    return () => clearTimeout(t);
  }, [answers, survey.id, draftToken]);

  const register = useCallback((id: string, el: HTMLElement | null) => { els.current[id] = el; }, []);
  const fieldById = (id: string) => inputFields(survey).find((f) => f.id === id);

  const onChange = (id: string, value: Answers[string]) => {
    if (!touched.current) onFirstChange?.();
    touched.current = true;
    const next = { ...answers, [id]: value };
    setAnswers(next);
    setErrors((e) => {
      if (!e[id]) return e;
      const f = fieldById(id);
      const msg = f ? fieldError(f, next) : '';
      const copy = { ...e };
      if (msg) copy[id] = msg; else delete copy[id];
      return copy;
    });
  };

  const onBlurCheck = (f: Field, movingToSubmit: boolean) => {
    // Moving to Submit: the submit check covers it, and a message appearing now would shift the button mid-click.
    if (movingToSubmit) return;
    const v = answers[f.id];
    if (!(typeof v === 'string' && v.trim()) && !errors[f.id]) return;
    const msg = fieldError(f, answers);
    setErrors((e) => { const copy = { ...e }; if (msg) copy[f.id] = msg; else delete copy[f.id]; return copy; });
  };

  const startOver = () => {
    if (draftToken) clearDraft(survey.id, draftToken);
    touched.current = false;
    setAnswers(start); setErrors({}); setShowDraftNote(false);
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const problems = validate(survey, answers);
    if (problems.length) {
      setErrors(Object.fromEntries(problems));
      setShake((s) => Object.fromEntries(problems.map(([id]) => [id, (s[id] || 0) + 1])));
      const el = els.current[problems[0][0]];
      if (el) {
        el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) setTimeout(() => el.focus({ preventScroll: true }), 350);
      }
      return;
    }
    setSubmitting(true);
    try {
      const res = await submit(answers);
      if (!res || res.ok === false) { setFormError(res?.error || 'Something went wrong. Please try again.'); setSubmitting(false); return; }
      if (draftToken) clearDraft(survey.id, draftToken);
      onDone(answers);
    } catch {
      setFormError(networkMessage || 'We couldn\'t reach the server. Check your connection and try again.');
      setSubmitting(false);
    }
  };

  const vars = templateVars(survey, recipient);
  const visible = new Set(survey.sections.filter((s) => checkRule(s.showIf, answers)).map((s) => s.id));
  let num = 0;
  let order = 3;

  return (
    <section>
      <ProgressBar survey={survey} answers={answers} visible={visible} />
      {survey.heading && <h1 className="reveal">{fillTemplate(survey.heading, survey, answers, vars)}</h1>}
      {survey.intro && (
        <p className="lede reveal" style={{ animationDelay: '60ms' }}>
          <RichText text={fillTemplate(greetTemplate(survey.intro, vars.name), survey, answers, vars)} />
        </p>
      )}
      {survey.countdown && survey.deadline && <Countdown deadline={survey.deadline} text={survey.countdownText} />}
      {existing && survey.resubmitNotice && <div className="notice info">{survey.resubmitNotice}</div>}
      {picked && rating && answers[rating.id] === picked && (
        <div className="notice info" role="status">You picked {picked} out of 5. Press {survey.submitLabel || 'Submit'} below to finish.</div>
      )}
      {showDraftNote && (
        <div className="notice draft">
          <span>We kept the answers you started earlier on this device.</span>
          <button type="button" className="linkbtn" onClick={startOver}>Start over</button>
        </div>
      )}

      <form onSubmit={onSubmit} noValidate>
        {survey.sections.map((s) => {
          const n = s.numbered ? ++num : undefined;
          const open = visible.has(s.id);
          const card = (
            <SectionCard key={s.id} section={s} number={n} complete={!!s.progressLabel && sectionFraction(s, answers) >= 1}
              delay={!s.showIf?.conds?.length && animate ? (order++) * 60 : undefined}>
              {/* A closed section still renders its fields so it can slide open; the section rule hides it. */}
              {s.fields.filter((f) => checkRule(f.showIf, answers)).map((f) => (
                // A link button's address can use {booking_link}; one that comes out empty is hidden.
                <FieldView key={f.id} field={f.type === 'link' ? { ...f, url: fillUrl(f.url, survey, answers, vars) } : f} value={answers[f.id]} error={errors[f.id]} shake={shake[f.id]}
                  onChange={onChange} onBlurCheck={onBlurCheck} register={register} />
              ))}
            </SectionCard>
          );
          return s.showIf?.conds?.length ? <Collapsible key={s.id} open={open}>{card}</Collapsible> : card;
        })}

        {formError && <div className="notice error" role="alert">{formError}</div>}
        <div className="actions">
          <button className="btn" type="submit" id="submit" disabled={submitting}>
            {submitting ? <><span className="spinner" aria-hidden="true" />Submitting…</> : (survey.submitLabel || 'Submit')}
          </button>
          {draftToken && <span className={'saved' + (savedFlash ? ' on' : '')} aria-live="polite">Progress saved on this device</span>}
        </div>
      </form>
    </section>
  );
}

export function DoneView({ survey, recipient, answers }: { survey: Survey; recipient: Recipient | null; answers: Answers }) {
  const d = survey.done;
  const vars = templateVars(survey, recipient);
  const rows = d.showSummary ? summaryRows(survey, answers, recipient, d.summaryFields) : [];
  // The button's address can use {booking_link}; one that comes out empty is hidden.
  const linkUrl = d.link?.enabled ? fillUrl(d.link.url, survey, answers, vars) : '';
  const showLink = !!linkUrl && checkRule(d.link.showIf, answers);
  return (
    <section>
      <svg className="done-mark" viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="34" /><path d="M22 37l9 9 19-20" /></svg>
      <h1 className="reveal">{fillTemplate(d.heading, survey, answers, vars)}</h1>
      <p className="lede reveal" style={{ animationDelay: '60ms' }}>
        <RichText text={fillTemplate(pickVariant(d.text, answers), survey, answers, vars)} />
      </p>
      {rows.length > 0 && (
        <div className="card reveal" style={{ animationDelay: '120ms' }}>
          <dl className="summary">{rows.map(([k, v]) => <div key={k} className="row"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
      )}
      {showLink && (
        <div className="actions reveal" style={{ animationDelay: '180ms' }}>
          <a className="btn" href={linkUrl} target="_blank" rel="noopener">{d.link.label}</a>
        </div>
      )}
      {d.footer && <p className="hint after">{d.footer}</p>}
    </section>
  );
}
