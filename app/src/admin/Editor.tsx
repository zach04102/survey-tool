import { useEffect, useMemo, useRef, useState } from 'react';
import type { Answers, EmailSettings, Recipient, Survey } from '../survey/types';
import type { SurveySummary } from '../api';
import { inputFields } from '../survey/core.js';
import { Brand, confetti } from '../components/Bits';
import { DoneView, SurveyForm } from '../components/SurveyForm';
import type { AdminCtx } from './AdminApp';
import { StatusPill } from './AdminApp';
import { Check, SectionEditor, TextIn, VariantsEditor, RuleEditor } from './editors';
import { newSection } from './templates';

type Tab = 'questions' | 'page' | 'done' | 'emails';
const SAMPLE: Recipient = { organization: 'Sample District', name: 'Alex Sample', email: 'alex@example.org' };

const DEFAULT_EMAILS: EmailSettings = {
  confirmation: { enabled: false, toField: '', subject: '', body: { default: '', variants: [] }, includeSummary: true, fromName: 'UniteGPS', replyTo: '' },
  notification: { enabled: false, to: '', subject: '' },
};

export function Editor({ ctx, id }: { ctx: AdminCtx; id: string }) {
  const [saved, setSaved] = useState<Survey | null>(null);
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [summary, setSummary] = useState<SurveySummary | null>(null);
  const [tab, setTab] = useState<Tab>('questions');
  const [openField, setOpenField] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [previewDone, setPreviewDone] = useState<Answers | null>(null);
  const [previewKey, setPreviewKey] = useState(0);
  const [showPreview, setShowPreview] = useState(true);

  useEffect(() => {
    Promise.all([ctx.call<{ survey: Survey }>('get', { id }), ctx.call<{ surveys: SurveySummary[] }>('list')])
      .then(([g, l]) => {
        const s = { ...g.survey, emails: g.survey.emails || DEFAULT_EMAILS };
        setSaved(s); setSurvey(s); setSummary(l.surveys.find((x) => x.id === id) || null);
      })
      .catch((e) => setMessage({ kind: 'error', text: e.message }));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = useMemo(() => !!survey && !!saved && JSON.stringify(survey) !== JSON.stringify(saved), [survey, saved]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Question ids can't change once answers are saved under them.
  const locked = useMemo(() => new Set(summary && summary.responses > 0 && saved ? inputFields(saved).map((f) => f.id) : []), [summary, saved]);

  if (!survey) return <main className="admin-main">{message ? <div className="notice error">{message.text}</div> : <div className="skel card" />}</main>;

  const set = (patch: Partial<Survey>) => { setSurvey({ ...survey, ...patch }); setMessage(null); };
  const emails = survey.emails || DEFAULT_EMAILS;
  const setEmails = (patch: Partial<EmailSettings>) => set({ emails: { ...emails, ...patch } });

  const save = async () => {
    setSaving(true); setMessage(null);
    try {
      const r = await ctx.call<{ survey: Survey }>('save', { survey });
      setSaved(r.survey); setSurvey(r.survey);
      setMessage({ kind: 'ok', text: 'Saved.' });
    } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }); }
    setSaving(false);
  };

  const emailFields = inputFields(survey).filter((f) => f.type === 'email');

  return (
    <main className={'editor' + (showPreview ? '' : ' no-preview')}>
      <div className="editor-bar">
        <div className="editor-title">
          <input value={survey.title} onChange={(e) => set({ title: e.target.value })} aria-label="Survey title" />
          <StatusPill status={saved?.status || 'draft'} />
        </div>
        <nav className="editor-links">
          <a href={`#/admin/s/${id}/recipients`}>Recipients{summary ? ` (${summary.recipients})` : ''}</a>
          <a href={`#/admin/s/${id}/responses`}>Responses{summary ? ` (${summary.responses})` : ''}</a>
        </nav>
        <span className="spacer" />
        <label className="status-select">Status
          <select value={survey.status} onChange={(e) => set({ status: e.target.value as Survey['status'] })}>
            <option value="draft">Draft (links don't work yet)</option>
            <option value="open">Open</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        <button type="button" className="btn secondary small preview-toggle" onClick={() => setShowPreview(!showPreview)}>{showPreview ? 'Hide' : 'Show'} preview</button>
        <button type="button" className="btn" onClick={save} disabled={!dirty || saving}>{saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}</button>
      </div>
      {message && <div className={'notice ' + (message.kind === 'error' ? 'error' : 'info') + ' editor-msg'} role="status">{message.text}</div>}

      <div className="editor-cols">
        <div className="editor-left">
          <div className="tabs" role="tablist">
            {([['questions', 'Questions'], ['page', 'Page'], ['done', 'Finish screen'], ['emails', 'Emails']] as Array<[Tab, string]>).map(([t, l]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => { setTab(t); setPreviewDone(t === 'done' ? (previewDone || {}) : null); }}>{l}</button>
            ))}
          </div>

          {tab === 'questions' && (
            <div className="tab-body">
              {survey.sections.map((s, i) => (
                <SectionEditor key={s.id} survey={survey} section={s} first={i === 0} last={i === survey.sections.length - 1}
                  locked={locked} openField={openField} setOpenField={setOpenField}
                  onChange={(ns) => set({ sections: survey.sections.map((x) => (x === s ? ns : x)) })}
                  onMove={(d) => { const arr = survey.sections.slice(); const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; set({ sections: arr }); }}
                  onRemove={() => {
                    if (s.fields.some((f) => locked.has(f.id)) && !confirm('This section has questions with saved answers. Delete it anyway? Their Sheet columns stay.')) return;
                    if (s.fields.length && !confirm(`Delete "${s.title || 'this section'}" and its ${s.fields.length} question(s)?`)) return;
                    set({ sections: survey.sections.filter((x) => x !== s) });
                  }} />
              ))}
              <button type="button" className="btn secondary" onClick={() => set({ sections: [...survey.sections, newSection()] })}>+ Add section</button>
            </div>
          )}

          {tab === 'page' && (
            <div className="tab-body card">
              <TextIn label="Header" value={survey.brand} onChange={(v) => set({ brand: v })} hint="Type yellow. to show the official yellow. logo. Anything else shows as a plain title; leave empty for none." />
              <TextIn label="Heading" value={survey.heading} onChange={(v) => set({ heading: v })} />
              <TextIn label="Intro" multiline value={survey.intro} onChange={(v) => set({ intro: v })}
                hint="Use **bold**, {organization}, {name}, {deadline}, or {questionId} for an answer." />
              <TextIn label="What recipients' organizations are called" value={survey.orgLabel} onChange={(v) => set({ orgLabel: v })}
                hint="Like District. Used for the Sheet column and the summary." />
              <label className="ed-field"><span className="ed-label">Deadline</span>
                <input type="date" value={survey.deadline} onChange={(e) => set({ deadline: e.target.value })} />
                <span className="ed-hint">Optional. Shown as {'{deadline}'} in text.</span></label>
              <Check label="Show a countdown to the deadline" checked={survey.countdown} onChange={(v) => set({ countdown: v })} />
              {survey.countdown && <TextIn label="Countdown wording" value={survey.countdownText} onChange={(v) => set({ countdownText: v })} hint='Shown as "107 days left to choose".' />}
              <TextIn label="Submit button" value={survey.submitLabel} onChange={(v) => set({ submitLabel: v })} />
              <TextIn label="Note when someone has already answered" value={survey.resubmitNotice} onChange={(v) => set({ resubmitNotice: v })} />
              <h3>Messages</h3>
              <TextIn label="Closed: heading" value={survey.messages.closed.heading} onChange={(v) => set({ messages: { ...survey.messages, closed: { ...survey.messages.closed, heading: v } } })} />
              <TextIn label="Closed: text" value={survey.messages.closed.text} onChange={(v) => set({ messages: { ...survey.messages, closed: { ...survey.messages.closed, text: v } } })} />
              <TextIn label="Bad link: heading" value={survey.messages.invalid.heading} onChange={(v) => set({ messages: { ...survey.messages, invalid: { ...survey.messages.invalid, heading: v } } })} />
              <TextIn label="Bad link: text" value={survey.messages.invalid.text} onChange={(v) => set({ messages: { ...survey.messages, invalid: { ...survey.messages.invalid, text: v } } })} />
            </div>
          )}

          {tab === 'done' && (
            <div className="tab-body card">
              <TextIn label="Heading" value={survey.done.heading} onChange={(v) => set({ done: { ...survey.done, heading: v } })} />
              <VariantsEditor survey={survey} label="Message" value={survey.done.text} onChange={(t) => set({ done: { ...survey.done, text: t } })}
                hint="Use {organization}, {name}, or {questionId} for an answer." />
              <Check label="Show a summary of their answers" checked={survey.done.showSummary} onChange={(v) => set({ done: { ...survey.done, showSummary: v } })} />
              {survey.done.showSummary && (
                <div className="ed-field">
                  <span className="ed-label">Answers in the summary</span>
                  <span className="ed-hint">None ticked = every answered question.</span>
                  <div className="check-grid">
                    {inputFields(survey).map((f) => (
                      <Check key={f.id} label={f.short || f.label} checked={survey.done.summaryFields.includes(f.id)}
                        onChange={(v) => set({ done: { ...survey.done, summaryFields: v ? [...survey.done.summaryFields, f.id] : survey.done.summaryFields.filter((x) => x !== f.id) } })} />
                    ))}
                  </div>
                </div>
              )}
              <Check label="Show a button" checked={survey.done.link.enabled} onChange={(v) => set({ done: { ...survey.done, link: { ...survey.done.link, enabled: v } } })} />
              {survey.done.link.enabled && <>
                <TextIn label="Button text" value={survey.done.link.label} onChange={(v) => set({ done: { ...survey.done, link: { ...survey.done.link, label: v } } })} />
                <TextIn label="Button link" value={survey.done.link.url} placeholder="https://" onChange={(v) => set({ done: { ...survey.done, link: { ...survey.done.link, url: v } } })} />
                <RuleEditor survey={survey} rule={survey.done.link.showIf} label="Show the button only if" onChange={(r) => set({ done: { ...survey.done, link: { ...survey.done.link, showIf: r } } })} />
              </>}
              <TextIn label="Small print" value={survey.done.footer} onChange={(v) => set({ done: { ...survey.done, footer: v } })} />
            </div>
          )}

          {tab === 'emails' && (
            <div className="tab-body">
              <div className="card">
                <h3>To the person who answered</h3>
                <Check label="Send a confirmation email" checked={emails.confirmation.enabled} onChange={(v) => setEmails({ confirmation: { ...emails.confirmation, enabled: v } })} />
                {emails.confirmation.enabled && <>
                  <label className="ed-field"><span className="ed-label">Send to the address in</span>
                    <select value={emails.confirmation.toField} onChange={(e) => setEmails({ confirmation: { ...emails.confirmation, toField: e.target.value } })}>
                      <option value="">Their email on the recipient list</option>
                      {emailFields.map((f) => <option key={f.id} value={f.id}>Question: {f.short || f.label}</option>)}
                    </select></label>
                  <TextIn label="Subject" value={emails.confirmation.subject} onChange={(v) => setEmails({ confirmation: { ...emails.confirmation, subject: v } })} />
                  <VariantsEditor survey={survey} label="Body" value={emails.confirmation.body} onChange={(b) => setEmails({ confirmation: { ...emails.confirmation, body: b } })}
                    hint="Plain text. Use {organization}, {name}, or {questionId} for an answer." />
                  <Check label="Add a list of their answers at the end" checked={emails.confirmation.includeSummary} onChange={(v) => setEmails({ confirmation: { ...emails.confirmation, includeSummary: v } })} />
                  <TextIn label="From name" value={emails.confirmation.fromName} onChange={(v) => setEmails({ confirmation: { ...emails.confirmation, fromName: v } })} hint="Emails come from your Google account with this name." />
                  <TextIn label="Replies go to" value={emails.confirmation.replyTo} onChange={(v) => setEmails({ confirmation: { ...emails.confirmation, replyTo: v } })} placeholder="support@unitegps.com" />
                </>}
              </div>
              <div className="card">
                <h3>To your team</h3>
                <Check label="Email us each time someone answers" checked={emails.notification.enabled} onChange={(v) => setEmails({ notification: { ...emails.notification, enabled: v } })} />
                {emails.notification.enabled && <>
                  <TextIn label="Send to" value={emails.notification.to} onChange={(v) => setEmails({ notification: { ...emails.notification, to: v } })} hint="Separate addresses with commas." />
                  <TextIn label="Subject" value={emails.notification.subject} onChange={(v) => setEmails({ notification: { ...emails.notification, subject: v } })} hint="The email lists every answer and links to the Sheet." />
                </>}
              </div>
            </div>
          )}
        </div>

        {showPreview && (
          <aside className="editor-preview" aria-label="Preview">
            <div className="preview-bar">
              <span>Preview</span>
              <span className="spacer" />
              <button type="button" className={'linkbtn small' + (!previewDone ? ' on' : '')} onClick={() => setPreviewDone(null)}>Form</button>
              <button type="button" className={'linkbtn small' + (previewDone ? ' on' : '')} onClick={() => setPreviewDone(previewDone || {})}>Finish screen</button>
              <button type="button" className="linkbtn small" onClick={() => { setPreviewDone(null); setPreviewKey((k) => k + 1); }}>Reset</button>
            </div>
            <Preview key={previewKey} survey={survey} done={previewDone} onDone={(a) => { setPreviewDone(a); confetti(); }} />
          </aside>
        )}
      </div>
    </main>
  );
}

/** The respondent page, drawn from the survey being edited. Submitting goes to the finish screen; nothing is saved. */
function Preview({ survey, done, onDone }: { survey: Survey; done: Answers | null; onDone: (a: Answers) => void }) {
  const last = useRef<Answers>({});
  return (
    <div className="preview-frame">
      <div className="wrap">
        <Brand text={survey.brand} />
        {done
          ? <DoneView survey={survey} recipient={SAMPLE} answers={Object.keys(done).length ? done : last.current} />
          : <SurveyForm survey={survey} recipient={SAMPLE} existing={null}
              submit={async (a) => { last.current = a; return { ok: true }; }}
              onDone={(a) => { last.current = a; onDone(a); }} />}
      </div>
    </div>
  );
}

