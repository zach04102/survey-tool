import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, type RecipientRow } from '../api';
import type { Survey } from '../survey/types';
import { EMAIL_RE, fillTemplate, templateVars } from '../survey/core.js';
import type { AdminCtx } from './AdminApp';
import { toast } from '../components/ui';

export type SendKind = 'invite' | 'reminder';

interface Senders {
  me: { email: string; name: string; google: boolean };
  accounts: Array<{ email: string; name: string; primary: boolean }>;
  sendingEnabled: boolean;
  maxPerSend: number;
  reminderGapDays: number;
  error: string;
}

const SENDER_STORE = 'survey-sender';

/** Mirrors the server's rules so the list here is the list it will check against. */
export function sendPlan(rows: RecipientRow[], kind: SendKind, gapDays = 3) {
  const go: RecipientRow[] = [], skip: Array<RecipientRow & { why: string }> = [];
  for (const r of rows) {
    let why = '';
    if (!r.token || !r.link) why = 'No link yet';
    else if (!EMAIL_RE.test(r.email)) why = 'No email';
    else if (r.status === 'Submitted') why = 'Already answered';
    else if (kind === 'invite' && r.invited) why = 'Already invited';
    else if (kind === 'reminder' && !r.invited) why = 'Not invited yet';
    else if (kind === 'reminder' && r.reminded && Date.now() - new Date(r.reminded).getTime() < gapDays * 864e5) why = `Reminded in the last ${gapDays} days`;
    if (why) skip.push({ ...r, why }); else go.push(r);
  }
  return { go, skip };
}

export function SendDialog({ ctx, survey, rows, kind, onClose, onRows }: {
  ctx: AdminCtx; survey: Survey; rows: RecipientRow[]; kind: SendKind; onClose: () => void; onRows: (rows: RecipientRow[]) => void;
}) {
  const [snd, setSnd] = useState<Senders | null>(null);
  const [loadError, setLoadError] = useState('');
  const [from, setFrom] = useState('');
  const [fromName, setFromName] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [testedSig, setTestedSig] = useState('');
  const [testedAt, setTestedAt] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<'' | 'test' | 'send'>('');
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [result, setResult] = useState<{ sent: number; failed: Array<{ organization: string; email: string; error: string }> } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const what = kind === 'invite' ? 'invite' : 'reminder';
  const tpl = survey.emails?.[kind];

  useEffect(() => {
    ctx.call<Senders & { ok: true }>('senders').then((s) => {
      setSnd(s);
      let saved: { from?: string; fromName?: string; replyTo?: string } = {};
      try { saved = JSON.parse(localStorage.getItem(SENDER_STORE) || '{}'); } catch { /* none saved */ }
      const emails = s.accounts.map((a) => a.email);
      const f = saved.from && emails.includes(saved.from) ? saved.from
        : emails.includes(s.me.email) ? s.me.email : (s.accounts.find((a) => a.primary)?.email || emails[0] || '');
      setFrom(f);
      setFromName(saved.from === f && saved.fromName ? saved.fromName : f === s.me.email ? s.me.name : (s.accounts.find((a) => a.email === f)?.name || ''));
      setReplyTo(saved.from === f && saved.replyTo !== undefined ? saved.replyTo : s.me.email);
    }).catch((e) => setLoadError(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [busy, onClose]);

  const plan = useMemo(() => sendPlan(rows, kind, snd?.reminderGapDays), [rows, kind, snd]);
  const n = plan.go.length;
  const sig = JSON.stringify([from, fromName.trim(), replyTo.trim(), tpl?.subject, tpl?.body]);
  const tested = testedSig === sig;

  const sample = plan.go[0] || rows.find((r) => r.link);
  const fill = (t: string) => sample ? fillTemplate(t, survey, {}, { ...templateVars(survey, sample), link: sample.link, title: survey.title, sender: fromName.trim() }) : t;

  const blockers: string[] = [];
  if (snd && !snd.me.google) blockers.push('Sign in with Google to send email. The admin key can\'t send.');
  if (snd?.error) blockers.push(snd.error);
  if (snd && !snd.sendingEnabled) blockers.push('Sending is turned off. When you\'re ready, set SENDING_ENABLED to TRUE in the Sheet\'s Settings tab, then reopen this window. Set it back to FALSE when you\'re done.');
  if (survey.status !== 'open') blockers.push('The survey isn\'t open, so links won\'t work yet. Open it in Edit survey first.');
  if (!tpl?.subject?.trim() || !tpl?.body?.trim()) blockers.push(`Write the ${what} email first: Edit survey > Emails.`);
  else if (!tpl.body.includes('{link}')) blockers.push(`The ${what} email needs {link} in it.`);
  if (snd && n > snd.maxPerSend) blockers.push(`That's ${n} emails. One send is limited to ${snd.maxPerSend} (MAX_PER_SEND in Settings).`);
  const canTest = !!snd && !snd.error && snd.me.google && !!from && !!tpl?.body?.includes('{link}') && !busy;
  const canSend = !!snd && blockers.length === 0 && n > 0 && tested && typed.trim() === String(n) && !busy;

  const senderBody = () => ({ id: survey.id, kind, from, fromName: fromName.trim(), replyTo: replyTo.trim() });
  const remember = () => { try { localStorage.setItem(SENDER_STORE, JSON.stringify({ from, fromName: fromName.trim(), replyTo: replyTo.trim() })); } catch { /* fine */ } };

  const sendTest = async () => {
    setBusy('test'); setMessage(null);
    try {
      const r = await ctx.call<{ to: string }>('sendTest', senderBody());
      setTestedSig(sig);
      setTestedAt(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      remember();
      toast(`Test sent to ${r.to}.`);
    } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }); }
    setBusy('');
  };

  const send = async () => {
    setBusy('send'); setMessage(null);
    try {
      const r = await ctx.call<{ sent: number; failed: Array<{ organization: string; email: string; error: string }>; rows: RecipientRow[] }>('send',
        { ...senderBody(), tokens: plan.go.map((x) => x.token), confirm: Number(typed.trim()) });
      onRows(r.rows);
      setResult({ sent: r.sent, failed: r.failed });
      toast(`Sent ${r.sent} ${what}${r.sent === 1 ? '' : 's'}.`, r.failed.length ? 'error' : 'success');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'test') setTestedSig('');
      setTyped('');
      setMessage({ kind: 'error', text: (e as Error).message + (e instanceof ApiError && e.code === 'changed' ? ' Close this window and reopen it.' : '') });
    }
    setBusy('');
  };

  return (
    <div className="modal-back" onClick={() => { if (!busy) onClose(); }}>
      <div className="card modal send-dialog" role="dialog" aria-modal="true" aria-labelledby="send-title" ref={box} onClick={(e) => e.stopPropagation()}>
        <h2 id="send-title">{kind === 'invite' ? 'Send invites' : 'Send reminders'}</h2>

        {result ? <>
          <div className="notice info" role="status">
            Sent to {result.sent} {result.sent === 1 ? 'person' : 'people'}. Each is logged in the Sheet's Send log tab.
          </div>
          {result.failed.length > 0 && (
            <div className="notice error">
              {result.failed.length} didn't go out. They're still marked not sent, so they'll be included next time.
              <ul>{result.failed.map((f) => <li key={f.email}>{f.organization || f.email}: {f.error}</li>)}</ul>
            </div>
          )}
          <div className="actions"><button className="btn" type="button" onClick={onClose}>Done</button></div>
        </> : !snd ? (
          loadError ? <div className="notice error">{loadError}</div> : <div className="skel card" />
        ) : <>
          {blockers.map((b) => <div key={b} className="notice error">{b}</div>)}

          <section className="send-step">
            <h3>From</h3>
            <div className="ed-grid two">
              <label className="ed-field"><span className="ed-label">Address</span>
                <select value={from} onChange={(e) => setFrom(e.target.value)} disabled={!!busy}>
                  {snd.accounts.map((a) => <option key={a.email} value={a.email}>{a.email}</option>)}
                </select></label>
              <label className="ed-field"><span className="ed-label">Name</span>
                <input value={fromName} onChange={(e) => setFromName(e.target.value)} disabled={!!busy} /></label>
            </div>
            <label className="ed-field"><span className="ed-label">Replies go to</span>
              <input value={replyTo} onChange={(e) => setReplyTo(e.target.value)} disabled={!!busy} className={replyTo && !EMAIL_RE.test(replyTo) ? 'bad' : ''} /></label>
            <p className="ed-hint">Only addresses this Google account can send as are listed. To add a shared address like success@, add it under Gmail settings &gt; Accounts &gt; Send mail as, on the account that runs the Sheet.</p>
          </section>

          {tpl?.subject && sample && (
            <section className="send-step">
              <h3>What {sample.organization || sample.name} will get</h3>
              <div className="email-preview">
                <div><span>From</span>{fromName.trim() ? `${fromName.trim()} <${from}>` : from}</div>
                {replyTo.trim() && <div><span>Reply to</span>{replyTo.trim()}</div>}
                <div><span>To</span>{sample.email || '(no email)'}</div>
                <div><span>Subject</span><strong>{fill(tpl.subject)}</strong></div>
                <pre>{fill(tpl.body)}</pre>
              </div>
            </section>
          )}

          <section className="send-step">
            <h3>Who gets it: {n} {n === 1 ? 'person' : 'people'}</h3>
            {n > 0 ? (
              <ul className="send-list">{plan.go.map((r) => <li key={r.token}><strong>{r.organization || r.name}</strong> <span className="hint">{r.name && r.organization ? r.name + ' · ' : ''}{r.email}</span></li>)}</ul>
            ) : <p className="hint">Nobody right now.</p>}
            {plan.skip.length > 0 && (
              <details><summary className="hint">{plan.skip.length} skipped</summary>
                <ul className="send-list">{plan.skip.map((r) => <li key={r.token || r.email + r.organization}>{r.organization || r.name || r.email} <span className="hint">· {r.why}</span></li>)}</ul>
              </details>
            )}
          </section>

          <section className="send-step">
            <h3>1. Send yourself a test</h3>
            <p className="hint">Required before every send. It goes only to {snd.me.email || 'you'}. Changing the email or the sender needs a new test.</p>
            <button className="btn outline small" type="button" onClick={sendTest} disabled={!canTest}>{busy === 'test' ? 'Sending test…' : tested ? 'Send another test' : 'Send me a test'}</button>
            {tested && <p className="hint">Test sent at {testedAt}. Check your inbox before sending.</p>}
          </section>

          <section className="send-step">
            <h3>2. Confirm</h3>
            <label className="ed-field"><span className="ed-label">Type {n} to confirm you're sending to {n} {n === 1 ? 'person' : 'people'}</span>
              <input inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} disabled={!tested || !!busy || n === 0} autoComplete="off" /></label>
          </section>

          {message && <div className={'notice ' + message.kind} role="alert">{message.text}</div>}
          <div className="actions">
            <button className="btn ghost" type="button" onClick={onClose} disabled={!!busy}>Cancel</button>
            <button className="btn" type="button" onClick={send} disabled={!canSend}>{busy === 'send' ? 'Sending…' : `Send to ${n} ${n === 1 ? 'person' : 'people'}`}</button>
          </div>
        </>}
      </div>
    </div>
  );
}
