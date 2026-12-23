import { useEffect, useMemo, useRef, useState } from 'react';
import type { Answers, EmailSettings, Recipient, Survey } from '../survey/types';
import type { SurveySummary } from '../api';
import { ccVars, emailDesign, emailHtml, emailRating, greetTemplate, inputFields, templateVars } from '../survey/core.js';
import { Brand, confetti } from '../components/Bits';
import { DoneView, SurveyForm } from '../components/SurveyForm';
import { EmailPreview, emailBase } from '../components/EmailPreview';
import { pageCache, type PageData } from './pageCache';
import type { AdminCtx } from './AdminApp';
import { StatusPill } from './AdminApp';
import { Check, SectionEditor, TextIn, VariantsEditor, RuleEditor } from './editors';
import { newSection } from './templates';
import { Chip, DatePicker, PlusIcon, SectionLabel, Segmented, toast, useConfirm } from '../components/ui';

type Tab = 'questions' | 'page' | 'done' | 'emails';
const SAMPLE: Recipient = { organization: 'Sample District', name: 'Alex Sample', email: 'alex@example.org', owner: 'Sam Owner', bookingLink: 'https://example.org/book' };
/** What the sample person's email is filled in with, besides the values every template gets. */
const SAMPLE_MAIL = { link: 'https://example.org/?d=sample', sender: 'Sam Owner', ...ccVars([]) };
const aloneOnLine = (body: string, key: string) => body.split('\n').some((l) => l.trim() === key);

const DEFAULT_EMAILS: EmailSettings = {
  confirmation: { enabled: false, toField: '', subject: '', body: { default: '', variants: [] }, includeSummary: true, fromName: 'UniteGPS', replyTo: '' },
  notification: { enabled: false, to: '', subject: '' },
};

/** Starting points for the outreach emails. Nothing is filled in until someone picks one. */
const SUGGESTED: Record<'invite' | 'reminder' | 'fyi', { subject: string; body: string }> = {
  invite: {
    subject: '{title}: a quick form for {organization}',
    body: 'Hi {name},\n\nWe need a few details from {organization}. The form takes about 5 minutes:\n\n{link}\n\nPlease fill it out by {deadline}. This link is just for {organization}, so please keep it within your team.\n\n{cc_line}\n\nLet me know if you have any questions.\n\nThanks,\n{sender}',
  },
  fyi: {
    subject: 'Heads up: {organization} is migrating to yellow.',
    body: 'Hi {cc_name},\n\nCrosswalk is becoming yellow., and we\'re migrating every district to the new app. I wanted to give you a heads up.\n\nI\'ve sent {name} a short form to pick when {organization} migrates and how your team would like to get started. There\'s nothing you need to do right now. You\'ll be included when we get your team set up.\n\nPlease let me know if you have any questions.\n\nThanks,\n{sender}',
  },
  reminder: {
    subject: 'Reminder: {title}',
    body: 'Hi {name},\n\nJust a reminder to fill out this form for {organization} by {deadline}. It takes about 5 minutes:\n\n{link}\n\nPlease let me know if you have any questions.\n\nThanks,\n{sender}',
  },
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
  const confirmDel = useConfirm();

  useEffect(() => {
    const k = 'ed:' + id;
    const apply = (d: PageData) => {
      if (!d.survey) return;
      const s = { ...d.survey, emails: d.survey.emails || DEFAULT_EMAILS };
      setSaved(s); setSurvey(s); setSummary(d.surveys?.find((x) => x.id === id) || null);
      if (d.surveys) ctx.setList(d.surveys);
    };
    const cached = pageCache.get(k);
    if (cached) apply(cached);
    ctx.call<PageData>('page', { id, parts: ['survey', 'list'] })
      .then((d) => { pageCache.set(k, d); if (!dirtyRef.current) apply(d); })
      .catch((e) => { if (!cached) setMessage({ kind: 'error', text: e.message }); });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = useMemo(() => !!survey && !!saved && JSON.stringify(survey) !== JSON.stringify(saved), [survey, saved]);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  useEffect(() => { ctx.setGuard(() => dirtyRef.current); return () => ctx.setGuard(null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
      const r = await ctx.call<{ survey: Survey; surveys: SurveySummary[] }>('save', { survey });
      setSaved(r.survey); setSurvey(r.survey);
      pageCache.survey(id, r.survey);
      setSummary(r.surveys.find((x) => x.id === id) || null); ctx.setList(r.surveys);
      toast('Survey saved.');
    } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }); toast("Couldn't save. Your edits are still here.", 'error'); }
    setSaving(false);
  };

  const emailFields = inputFields(survey).filter((f) => f.type === 'email');
  const hasRating = inputFields(survey).some((f) => f.type === 'rating');
  const design = emailDesign(survey);
  const rating = emailRating(survey);
  const setDesign = (patch: Partial<NonNullable<EmailSettings['design']>>) => {
    const d = { ...emails.design, ...patch, style: 'unitegps' as const };
    // An empty label means the usual wording, so it isn't stored.
    if (!d.linkLabel) delete d.linkLabel;
    if (!d.bookingLabel) delete d.bookingLabel;
    setEmails({ design: d });
  };
  // Missing means on: a survey with a rating alerts the owner unless this is turned off.
  const lowScore = emails.lowScore || { enabled: true, to: '' };

  return (
    <main className={'editor' + (showPreview ? '' : ' no-preview')}>
      <div className="editor-bar">
        <div className="editor-title">
          <input value={survey.title} onChange={(e) => set({ title: e.target.value })} aria-label="Survey title" />
          <StatusPill status={saved?.status || 'draft'} />
          {dirty && <Chip tone="warning">Unsaved changes</Chip>}
        </div>
        <span className="spacer" />
        <label className="status-select">Status
          <select value={survey.status} onChange={(e) => set({ status: e.target.value as Survey['status'] })}>
            <option value="draft">Draft (links don't work yet)</option>
            <option value="open">Open</option>
            <option value="closed">Closed</option>
          </select>
        </label>
        <button type="button" className="btn outline small preview-toggle" onClick={() => setShowPreview(!showPreview)}>{showPreview ? 'Hide' : 'Show'} preview</button>
        <button type="button" className="btn" onClick={save} disabled={!dirty || saving}>{saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}</button>
      </div>
      {message && <div className="notice error editor-msg" role="alert">{message.text}</div>}

      <div className="editor-cols">
        <div className="editor-left">
          <div className="tabs">
            <Segmented<Tab> label="Edit" value={tab}
              items={[{ value: 'questions', label: 'Questions' }, { value: 'page', label: 'Page' }, { value: 'done', label: 'Finish screen' }, { value: 'emails', label: 'Emails' }]}
              onChange={(t) => { setTab(t); setPreviewDone(t === 'done' ? (previewDone || {}) : null); }} />
          </div>

          {tab === 'questions' && (
            <div className="tab-body">
              {survey.sections.map((s, i) => (
                <SectionEditor key={s.id} survey={survey} section={s} first={i === 0} last={i === survey.sections.length - 1}
                  locked={locked} openField={openField} setOpenField={setOpenField}
                  onChange={(ns) => set({ sections: survey.sections.map((x) => (x === s ? ns : x)) })}
                  onMove={(d) => { const arr = survey.sections.slice(); const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; set({ sections: arr }); }}
                  onRemove={async () => {
                    if (s.fields.length) {
                      const answered = s.fields.some((f) => locked.has(f.id));
                      const ok = await confirmDel.ask(`Delete "${s.title || 'this section'}"?`,
                        `Its ${s.fields.length} ${s.fields.length === 1 ? 'question goes' : 'questions go'} too.${answered ? ' Some already have answers; their Sheet columns stay.' : ''} Nothing changes for respondents until you save.`, 'Delete section');
                      if (!ok) return;
                    }
                    set({ sections: survey.sections.filter((x) => x !== s) });
                  }} />
              ))}
              <button type="button" className="btn soft" onClick={() => set({ sections: [...survey.sections, newSection()] })}><PlusIcon />Add section</button>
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
              <div className="ed-field"><label className="ed-label" htmlFor="ed-deadline">Deadline</label>
                <DatePicker id="ed-deadline" value={survey.deadline} onChange={(v) => set({ deadline: v })} placeholder="No deadline" />
                <span className="ed-hint">Optional. Shown as {'{deadline}'} in text.</span></div>
              <Check label="Show a countdown to the deadline" checked={survey.countdown} onChange={(v) => set({ countdown: v })} />
              {survey.countdown && <TextIn label="Countdown wording" value={survey.countdownText} onChange={(v) => set({ countdownText: v })} hint='Shown as "107 days left to choose".' />}
              <TextIn label="Submit button" value={survey.submitLabel} onChange={(v) => set({ submitLabel: v })} />
              <TextIn label="Note when someone has already answered" value={survey.resubmitNotice} onChange={(v) => set({ resubmitNotice: v })} />
              <SectionLabel>Messages</SectionLabel>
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
                hint="Use {organization}, {name}, {owner} (the customer's owner), or {questionId} for an answer." />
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
                <TextIn label="Button link" value={survey.done.link.url} placeholder="https://" hint="Use {booking_link} for the owner's booking page. The button is hidden for a customer with no booking link." onChange={(v) => set({ done: { ...survey.done, link: { ...survey.done.link, url: v } } })} />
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
                    hint="Plain text. Use {organization}, {name}, {owner}, {booking_link}, or {questionId} for an answer." />
                  <Check label="Add a list of their answers at the end" checked={emails.confirmation.includeSummary} onChange={(v) => setEmails({ confirmation: { ...emails.confirmation, includeSummary: v } })} />
                  <TextIn label="From name" value={emails.confirmation.fromName} onChange={(v) => setEmails({ confirmation: { ...emails.confirmation, fromName: v } })} hint="Emails come from your Google account with this name." />
                  <TextIn label="Replies go to" value={emails.confirmation.replyTo} onChange={(v) => setEmails({ confirmation: { ...emails.confirmation, replyTo: v } })} placeholder="support@unitegps.com" />
                </>}
              </div>
              <div className="card">
                <h3>Customers on hold</h3>
                <Check label="Skip customers on hold" checked={survey.followHolds === true} onChange={(v) => set({ followHolds: v ? true : undefined })} />
                <p className="ed-hint">Turn this on for check-ins. With it on, a customer on hold is skipped by this survey's invites, reminders and FYIs, and left out of its links. With it off, this survey ignores holds.</p>
              </div>
              <div className="card">
                <h3>Email design</h3>
                <Segmented<'plain' | 'unitegps'> label="Email design" value={design ? 'unitegps' : 'plain'}
                  items={[{ value: 'plain', label: 'Plain text' }, { value: 'unitegps', label: 'UniteGPS design' }]}
                  onChange={(v) => {
                    if (v === 'unitegps') { if (!design) setDesign({}); return; }
                    const { design: _off, ...rest } = emails;
                    set({ emails: rest });
                  }} />
                <p className="ed-hint">Used for invites and reminders. You still write plain text, and everyone also gets a plain-text copy.</p>
                {design && <>
                  {((emails.invite?.body || '') + (emails.reminder?.body || '')).includes('{booking_link}') && (
                    <TextIn label="Booking button says" value={emails.design?.bookingLabel} placeholder="Book a call" onChange={(v) => setDesign({ bookingLabel: v })} />
                  )}
                  {rating
                    ? <p className="ed-hint">The score buttons come from your question: {rating.label}</p>
                    : <TextIn label="Survey button says" value={emails.design?.linkLabel} placeholder="Open the survey" onChange={(v) => setDesign({ linkLabel: v })} />}
                </>}
              </div>
              {(['invite', 'reminder'] as const).map((kind) => {
                const em = emails[kind];
                const title = kind === 'invite' ? 'Invite' : 'Reminder';
                return (
                  <div className="card" key={kind}>
                    <h3>{title} email</h3>
                    <p className="hint">{kind === 'invite'
                      ? 'Sent from Recipients > Send invites. Each person gets their own link.'
                      : 'Sent from Recipients > Send reminders, only to people who were invited and haven\'t answered.'}</p>
                    {em ? <>
                      <TextIn label="Subject" value={em.subject} onChange={(v) => setEmails({ [kind]: { ...em, subject: v } })} />
                      <TextIn label="Body" multiline value={em.body} onChange={(v) => setEmails({ [kind]: { ...em, body: v } })}
                        hint={kind === 'invite'
                          ? 'Plain text. {link} is required. Also: {name}, {organization}, {deadline}, {title}, {sender} (the From name you pick when sending), and {cc_line}, which becomes "I\'ve also let Laura and Neil know this is coming." when the row has CCs and disappears when it doesn\'t. {owner} and {booking_link} are the customer\'s owner and their booking page; a customer who can\'t fill them in is skipped.'
                          : 'Plain text. {link} is required. Also: {name}, {organization}, {deadline}, {title}, {sender} (the From name you pick when sending), and {owner} and {booking_link} (the customer\'s owner; a customer who can\'t fill them in is skipped).'} />
                      {!em.body.includes('{link}') && <p className="field-msg">Add {'{link}'} so people get their link.</p>}
                      {design && em.body.includes('{link}') && !aloneOnLine(em.body, '{link}') && (
                        <p className="ed-hint">Put {'{link}'} on a line of its own to show the {rating ? 'score buttons' : 'button'}.</p>
                      )}
                      {design && (
                        <EmailPreview title={`${title} email preview`} html={emailHtml(survey, greetTemplate(em.body, SAMPLE.name),
                          { ...templateVars(survey, SAMPLE), ...SAMPLE_MAIL, title: survey.title }, { base: emailBase() })} />
                      )}
                    </> : (
                      <button className="btn soft small" type="button" onClick={() => setEmails({ [kind]: { ...SUGGESTED[kind] } })}>Start from a suggested {kind} email</button>
                    )}
                  </div>
                );
              })}
              <div className="card">
                <h3>FYI email to CCs</h3>
                <p className="hint">Goes to each person in a row's CC column, right after that row's invite goes out. Each CC gets their own email, with no link.</p>
                {emails.fyi ? <>
                  <TextIn label="Subject" value={emails.fyi.subject} onChange={(v) => setEmails({ fyi: { ...emails.fyi!, subject: v } })} />
                  <TextIn label="Body" multiline value={emails.fyi.body} onChange={(v) => setEmails({ fyi: { ...emails.fyi!, body: v } })}
                    hint="Plain text. {cc_name} is the CC's first name. {name} is the main contact who got the link. Also: {organization}, {deadline}, {title}, {sender}, {owner}, {booking_link}." />
                  {(emails.fyi.subject + emails.fyi.body).includes('{link}') && <p className="field-msg">Take {'{link}'} out. Only the main contact gets the link.</p>}
                </> : (
                  <button className="btn soft small" type="button" onClick={() => setEmails({ fyi: { ...SUGGESTED.fyi } })}>Start from a suggested FYI email</button>
                )}
              </div>
              {hasRating && (
                <div className="card">
                  <h3>Low-score alert</h3>
                  <p className="hint">When someone gives a low score, the customer's owner gets an email with every answer. It has no reply-to, so nobody replies to the customer by accident.</p>
                  <Check label="Email the owner when a score is low" checked={lowScore.enabled !== false} onChange={(v) => setEmails({ lowScore: { ...lowScore, enabled: v } })} />
                  {lowScore.enabled !== false && (
                    <TextIn label="If the customer has no owner, send it to" value={lowScore.to} onChange={(v) => setEmails({ lowScore: { ...lowScore, enabled: true, to: v } })}
                      hint={'Left empty, it goes to the "To your team" address below.'} />
                  )}
                </div>
              )}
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
              <SectionLabel>Preview</SectionLabel>
              <span className="spacer" />
              <Segmented<'form' | 'done'> label="Preview" value={previewDone ? 'done' : 'form'}
                items={[{ value: 'form', label: 'Form' }, { value: 'done', label: 'Finish screen' }]}
                onChange={(v) => setPreviewDone(v === 'done' ? (previewDone || {}) : null)} />
              <button type="button" className="btn ghost small" onClick={() => { setPreviewDone(null); setPreviewKey((k) => k + 1); }}>Reset</button>
            </div>
            <Preview key={previewKey} survey={survey} done={previewDone} onDone={(a) => { setPreviewDone(a); confetti(); }} />
          </aside>
        )}
      </div>
      {confirmDel.node}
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

