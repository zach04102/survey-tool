import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, type OwnerOption, type RecipientRow } from '../api';
import type { Survey } from '../survey/types';
import { EMAIL_RE, ccVars, customerKey, emailDesign, emailHtml, fillTemplate, greetTemplate, holdCounts, ownerSkipReason, parseCc, templateVars, tidyEmail } from '../survey/core.js';
import type { AdminCtx } from './AdminApp';
import { CloseIcon, toast } from '../components/ui';
import { EmailPreview, emailBase } from '../components/EmailPreview';
import { ownersInSig, sendSig } from './sendSig';

export type SendKind = 'invite' | 'reminder' | 'fyi';

interface Senders {
  me: { email: string; name: string; google: boolean };
  accounts: Array<{ email: string; name: string; primary: boolean }>;
  sendingEnabled: boolean;
  maxPerSend: number;
  reminderGapDays: number;
  error: string;
}

const SENDER_STORE = 'survey-sender';

const emailText = (t?: { subject: string; body: string }) => (t ? (t.subject || '') + (t.body || '') : '');

/**
 * Mirrors the server's rules so the list here is the list it will check against. With the survey, an email that
 * uses {owner} or {booking_link} skips rows that can't fill it in (invites also check the FYI for rows with CCs).
 */
export function sendPlan(rows: RecipientRow[], kind: SendKind, gapDays = 3, survey?: Survey) {
  const go: RecipientRow[] = [], skip: Array<RecipientRow & { why: string }> = [];
  const mainText = emailText(survey?.emails?.[kind]), fyiText = kind === 'invite' ? emailText(survey?.emails?.fyi) : '';
  for (const r of rows) {
    let why = '';
    // First of all: a customer on hold gets nothing from a survey that follows the hold list.
    if (holdCounts(survey, r.onHold)) why = 'On hold';
    else if (!r.token || !r.link) why = 'No link yet';
    else if (!EMAIL_RE.test(r.email)) why = 'No email';
    else if (r.status === 'Submitted') why = 'Already answered';
    else if (kind === 'fyi' && !r.invited) why = 'Not invited yet';
    else if (kind === 'fyi' && !parseCc(r.cc || '').list.length) why = 'No CCs';
    else if (kind === 'fyi' && r.fyi) why = 'FYI already sent';
    else if (kind === 'invite' && r.invited) why = 'Already invited';
    else if (kind === 'reminder' && !r.invited) why = 'Not invited yet';
    else if (kind === 'reminder' && r.reminded && Date.now() - new Date(r.reminded).getTime() < gapDays * 864e5) why = `Reminded in the last ${gapDays} days`;
    if (!why) why = ownerSkipReason(mainText + (fyiText && parseCc(r.cc || '').list.length ? fyiText : ''), r);
    if (why) skip.push({ ...r, why }); else go.push(r);
  }
  return { go, skip };
}

export function SendDialog({ ctx, survey, rows, owners, kind, onClose, onRows }: {
  ctx: AdminCtx; survey: Survey; rows: RecipientRow[]; owners: OwnerOption[]; kind: SendKind; onClose: () => void; onRows: (rows: RecipientRow[]) => void;
}) {
  const [snd, setSnd] = useState<Senders | null>(null);
  const [loadError, setLoadError] = useState('');
  const [from, setFrom] = useState('');
  const [fromName, setFromName] = useState('');
  const [replyTo, setReplyTo] = useState('');
  // Replies go to each customer's owner: ticked to start with when anyone on the list has an owner.
  const anyOwner = rows.some((r) => r.ownerOk && r.ownerEmail);
  const [replyOwners, setReplyOwners] = useState(anyOwner);
  const [testedSig, setTestedSig] = useState('');
  const [testedAt, setTestedAt] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<'' | 'test' | 'send'>('');
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [result, setResult] = useState<{ sent: number; fyiSent: number; failed: Array<{ organization: string; email: string; error: string; fyi?: boolean }> } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const what = kind === 'fyi' ? 'FYI' : kind;
  const tpl = survey.emails?.[kind];
  const fyiTpl = kind === 'invite' ? survey.emails?.fyi : undefined;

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

  const plan = useMemo(() => sendPlan(rows, kind, snd?.reminderGapDays, survey), [rows, kind, snd, survey]);
  const n = plan.go.length;
  const ccCount = (r: RecipientRow) => parseCc(r.cc || '').list.length;
  const withCc = plan.go.filter((r) => ccCount(r) > 0);
  const fyiCount = kind === 'reminder' ? 0 : withCc.reduce((t, r) => t + ccCount(r), 0);
  const total = kind === 'fyi' ? fyiCount : n + (kind === 'invite' ? fyiCount : 0);
  const toOwners = replyOwners && anyOwner;
  const replyFor = (r?: RecipientRow) => (toOwners && r?.ownerOk && r.ownerEmail ? r.ownerEmail : replyTo.trim());
  const designed = kind !== 'fyi' && !!emailDesign(survey);
  // Like the server's fingerprint: anything that changes the email needs a new test.
  const sig = sendSig({ survey, kind, from, fromName, replyTo, toOwners, owners });
  /** How many of the people getting it reply to each owner, and how many to the other address. */
  const replyCounts = (() => {
    const by = new Map<string, number>();
    let rest = 0;
    for (const r of plan.go) { if (r.ownerOk && r.ownerEmail) by.set(r.owner || r.ownerEmail, (by.get(r.owner || r.ownerEmail) || 0) + 1); else rest++; }
    return { by: [...by.entries()], rest };
  })();
  const tested = testedSig === sig;

  // In a survey that ignores holds, held customers still get the email. Say so; it's information, not a block.
  const heldAnyway = new Set(plan.go.filter((r) => r.onHold && !holdCounts(survey, r.onHold)).map((r) => customerKey(r.organization))).size;
  const sample = withCc[0] || plan.go[0] || rows.find((r) => r.link);
  const sampleCc = sample ? parseCc(sample.cc || '').list : [];
  const vars = (r: RecipientRow, cc?: { name: string; email: string }) => ({ ...templateVars(survey, r), link: cc ? '' : r.link, title: survey.title, sender: fromName.trim(),
    owner: r.ownerOk ? r.owner || '' : '', booking_link: r.ownerOk ? r.bookingLink || '' : '', ...ccVars(sampleCc, cc || null) });
  const fill = (t: string, cc?: { name: string; email: string }) => (sample ? tidyEmail(fillTemplate(t, survey, {}, vars(sample, cc))) : t);
  // Bodies greet like the server: "Hi {name}," with no name is "Hi there,".
  const fillBody = (t: string, cc?: { name: string; email: string }) => fill(sample ? greetTemplate(t, sample.name) : t, cc);
  const html = designed && sample && tpl?.body
    ? emailHtml(survey, greetTemplate(tpl.body, sample.name), vars(sample),
        { base: emailBase(), ownerTitle: sample.ownerOk ? owners.find((o) => customerKey(o.name) === customerKey(sample.owner || ''))?.title : '' })
    : '';
  const people = (k: number) => `${k} ${k === 1 ? 'person' : 'people'}`;

  const blockers: string[] = [];
  if (snd && !snd.me.google) blockers.push('Sign in with Google to send email. The admin key can\'t send.');
  if (snd?.error) blockers.push(snd.error);
  if (snd && !snd.sendingEnabled) blockers.push('Sending is turned off. When you\'re ready, set SENDING_ENABLED to TRUE in the Sheet\'s Settings tab, then reopen this window. Set it back to FALSE when you\'re done.');
  if (survey.status !== 'open') blockers.push('The survey isn\'t open, so links won\'t work yet. Open it in Edit survey first.');
  const tplOk = kind === 'fyi'
    ? !!tpl?.subject?.trim() && !!tpl?.body?.trim() && !(tpl.subject + tpl.body).includes('{link}')
    : !!tpl?.subject?.trim() && !!tpl?.body?.includes('{link}');
  if (!tpl?.subject?.trim() || !tpl?.body?.trim()) blockers.push(`Write the ${what} email first: Edit survey > Emails.`);
  else if (kind === 'fyi' && (tpl.subject + tpl.body).includes('{link}')) blockers.push('Take {link} out of the FYI email. Only the main contact gets the link.');
  else if (kind !== 'fyi' && !tpl.body.includes('{link}')) blockers.push(`The ${what} email needs {link} in it.`);
  const fyiOk = !fyiTpl ? withCc.length === 0 : !!fyiTpl.subject?.trim() && !!fyiTpl.body?.trim() && !(fyiTpl.subject + fyiTpl.body).includes('{link}');
  if (kind === 'invite' && withCc.length && !fyiTpl) blockers.push(`${withCc.length} ${withCc.length === 1 ? 'district has' : 'districts have'} CCs. Write the FYI email first: Edit survey > Emails.`);
  else if (kind === 'invite' && fyiTpl && !fyiOk) blockers.push('Check the FYI email: it needs a subject and body, and no {link}.');
  if (snd && total > snd.maxPerSend) blockers.push(`That's ${total} emails${total !== n ? ' counting the FYIs' : ''}. One send is limited to ${snd.maxPerSend} (MAX_PER_SEND in Settings).`);
  const canTest = !!snd && !snd.error && snd.me.google && !!from && tplOk && (kind !== 'invite' || fyiOk) && !busy;
  const canSend = !!snd && blockers.length === 0 && n > 0 && tested && typed.trim() === String(n) && !busy;

  const senderBody = () => ({ id: survey.id, kind, from, fromName: fromName.trim(), replyTo: replyTo.trim(), ...(toOwners ? { replyOwners: true } : {}) });
  const remember = () => { try { localStorage.setItem(SENDER_STORE, JSON.stringify({ from, fromName: fromName.trim(), replyTo: replyTo.trim() })); } catch { /* fine */ } };

  const sendTest = async () => {
    setBusy('test'); setMessage(null);
    try {
      const r = await ctx.call<{ to: string; fyi?: boolean }>('sendTest', senderBody());
      setTestedSig(sig);
      setTestedAt(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      remember();
      toast(kind === 'invite' && r.fyi ? `Test invite and FYI sent to ${r.to}.` : `Test sent to ${r.to}.`);
    } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }); }
    setBusy('');
  };

  const send = async () => {
    setBusy('send'); setMessage(null);
    try {
      const r = await ctx.call<{ sent: number; fyiSent: number; failed: Array<{ organization: string; email: string; error: string; fyi?: boolean }>; rows: RecipientRow[] }>('send',
        { ...senderBody(), tokens: plan.go.map((x) => x.token), confirm: Number(typed.trim()) });
      onRows(r.rows);
      setResult({ sent: r.sent, fyiSent: r.fyiSent || 0, failed: r.failed });
      toast(kind === 'fyi' ? `Sent ${r.fyiSent} FYI${r.fyiSent === 1 ? '' : 's'}.` : `Sent ${r.sent} ${what}${r.sent === 1 ? '' : 's'}${r.fyiSent ? ` and ${r.fyiSent} FYI${r.fyiSent === 1 ? '' : 's'}` : ''}.`, r.failed.length ? 'error' : 'success');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'test') setTestedSig('');
      setTyped('');
      setMessage({ kind: 'error', text: (e as Error).message + (e instanceof ApiError && e.code === 'changed' ? ' Close this window and reopen it.' : '') });
    }
    setBusy('');
  };

  return (
    <div className="modal-back" onClick={() => { if (!busy) onClose(); }}>
      <div className={'card modal send-dialog' + (designed ? ' designed' : '')} role="dialog" aria-modal="true" aria-labelledby="send-title" ref={box} onClick={(e) => e.stopPropagation()}>
        {/* Stays in view while the rest scrolls, so there is always a way out. */}
        <div className="modal-head">
          <h2 id="send-title">{kind === 'invite' ? 'Send invites' : kind === 'fyi' ? 'Send missing FYIs' : 'Send reminders'}</h2>
          <button className="icon-btn ghost" type="button" aria-label="Close" title="Close" onClick={onClose} disabled={!!busy}><CloseIcon /></button>
        </div>
        <div className="modal-body">

        {result ? <>
          <div className="notice info" role="status">
            {kind === 'fyi' ? `Sent ${result.fyiSent} FYI${result.fyiSent === 1 ? '' : 's'}.` : `Sent to ${people(result.sent)}${result.fyiSent ? `, plus ${result.fyiSent} FYI${result.fyiSent === 1 ? '' : 's'} to their CCs` : ''}.`} Each is logged in the Sheet's Send log tab.
          </div>
          {result.failed.some((f) => !f.fyi) && (
            <div className="notice error">
              {result.failed.filter((f) => !f.fyi).length} invite{result.failed.filter((f) => !f.fyi).length === 1 ? '' : 's'} didn't go out. They're still marked not sent, so they'll be included next time. Their CCs weren't emailed.
              <ul>{result.failed.filter((f) => !f.fyi).map((f) => <li key={f.email}>{f.organization || f.email}: {f.error}</li>)}</ul>
            </div>
          )}
          {result.failed.some((f) => f.fyi) && (
            <div className="notice error">
              {result.failed.filter((f) => f.fyi).length} FYI{result.failed.filter((f) => f.fyi).length === 1 ? '' : 's'} didn't go out. Use Send missing FYIs on the Recipients page to retry. It re-sends to every CC at that district.
              <ul>{result.failed.filter((f) => f.fyi).map((f) => <li key={f.email}>{f.organization}: {f.email}, {f.error}</li>)}</ul>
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
            {anyOwner && (
              <label className="check"><input type="checkbox" checked={replyOwners} onChange={(e) => setReplyOwners(e.target.checked)} disabled={!!busy} /> Send replies to each customer's owner</label>
            )}
            <label className="ed-field"><span className="ed-label">{toOwners ? 'Everyone else\'s replies go to' : 'Replies go to'}</span>
              <input value={replyTo} onChange={(e) => setReplyTo(e.target.value)} disabled={!!busy} className={replyTo && !EMAIL_RE.test(replyTo) ? 'bad' : ''} /></label>
            {toOwners && n > 0 && (
              <p className="ed-hint reply-counts">Replies: {[...replyCounts.by.map(([name, k]) => `${k} to ${name}`), ...(replyCounts.rest ? [`${replyCounts.rest} to ${replyTo.trim() || 'the From address'}`] : [])].join(' · ')}</p>
            )}
            <p className="ed-hint">Only addresses this Google account can send as are listed. To add a shared address like success@, add it under Gmail settings &gt; Accounts &gt; Send mail as, on the account that runs the Sheet.</p>
          </section>

          {tpl?.subject && sample && kind !== 'fyi' && (
            <section className="send-step">
              <h3>What {sample.organization || sample.name} will get</h3>
              <div className="email-preview">
                <div><span>From</span>{fromName.trim() ? `${fromName.trim()} <${from}>` : from}</div>
                {replyFor(sample) && <div><span>Reply to</span>{replyFor(sample)}</div>}
                <div><span>To</span>{sample.email || '(no email)'}</div>
                <div><span>Subject</span><strong>{fill(tpl.subject)}</strong></div>
                {!html && <pre>{fillBody(tpl.body)}</pre>}
              </div>
              {html && <>
                <EmailPreview html={html} title={`The ${what} email`} />
                <details><summary className="hint">Plain-text version</summary>
                  <div className="email-preview plain-copy"><pre>{fillBody(tpl.body)}</pre></div>
                </details>
              </>}
            </section>
          )}
          {sample && sampleCc.length > 0 && (kind === 'fyi' ? tpl : fyiTpl)?.subject && (
            <section className="send-step">
              <h3>What their CCs will get</h3>
              <p className="hint">Each CC gets their own copy, right after the invite goes out. No link.</p>
              <div className="email-preview">
                <div><span>From</span>{fromName.trim() ? `${fromName.trim()} <${from}>` : from}</div>
                {replyFor(sample) && <div><span>Reply to</span>{replyFor(sample)}</div>}
                <div><span>To</span>{sampleCc[0].email}{sampleCc.length > 1 ? ` (and ${sampleCc.length - 1} more, separately)` : ''}</div>
                <div><span>Subject</span><strong>{fill((kind === 'fyi' ? tpl : fyiTpl)!.subject, sampleCc[0])}</strong></div>
                <pre>{fillBody((kind === 'fyi' ? tpl : fyiTpl)!.body, sampleCc[0])}</pre>
              </div>
            </section>
          )}

          <section className="send-step">
            <h3>Who gets it: {kind === 'fyi' ? `${fyiCount} CC${fyiCount === 1 ? '' : 's'} at ${n} ${n === 1 ? 'district' : 'districts'}` : people(n)}{kind === 'invite' && fyiCount > 0 ? `, plus ${fyiCount} FYI${fyiCount === 1 ? '' : 's'} to CCs` : ''}</h3>
            {heldAnyway > 0 && (
              <div className="notice info" role="note">
                {heldAnyway === 1 ? '1 customer here is on hold.' : `${heldAnyway} customers here are on hold.`} This survey doesn't follow the hold list, so they'll get this email.
              </div>
            )}
            {n > 0 ? (
              <ul className="send-list">{plan.go.map((r) => <li key={r.token}><strong>{r.organization || r.name}</strong> <span className="hint">{kind === 'fyi' ? '' : `${r.name && r.organization ? r.name + ' · ' : ''}${r.email}`}{kind !== 'reminder' && ccCount(r) > 0 ? `${kind === 'fyi' ? '' : ' · '}CC: ${parseCc(r.cc || '').list.map((p) => p.name || p.email).join(', ')}` : ''}</span></li>)}</ul>
            ) : <p className="hint">Nobody right now.</p>}
            {plan.skip.length > 0 && (
              <details><summary className="hint">{plan.skip.length} skipped</summary>
                <ul className="send-list">{plan.skip.map((r) => <li key={r.token || r.email + r.organization}>{r.organization || r.name || r.email} <span className="hint">· {r.why}</span></li>)}</ul>
              </details>
            )}
          </section>

          <section className="send-step">
            <h3>1. Send yourself a test</h3>
            <p className="hint">Required before every send. It goes only to {snd.me.email || 'you'}{kind === 'invite' && fyiCount > 0 ? ', and includes a test of the FYI email' : ''}. Changing the email or the sender needs a new test{ownersInSig(survey, kind, toOwners) || designed ? ', and so does changing the Owners tab' : ''}.</p>
            <button className="btn outline small" type="button" onClick={sendTest} disabled={!canTest}>{busy === 'test' ? 'Sending test…' : tested ? 'Send another test' : 'Send me a test'}</button>
            {tested && <p className="hint">Test sent at {testedAt}. Check your inbox before sending. You can close this window without sending. Next time you open it, you'll send yourself a new test first.</p>}
          </section>

          <section className="send-step">
            <h3>2. Confirm</h3>
            <label className="ed-field"><span className="ed-label">Type {n} to confirm you're sending to {kind === 'fyi' ? `the CCs at ${n} ${n === 1 ? 'district' : 'districts'}` : people(n)}</span>
              <input inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} disabled={!tested || !!busy || n === 0} autoComplete="off" /></label>
          </section>

          {message && <div className={'notice ' + message.kind} role="alert">{message.text}</div>}
          <div className="actions">
            <button className="btn outline" type="button" onClick={onClose} disabled={!!busy}>Close</button>
            <button className="btn" type="button" onClick={send} disabled={!canSend}>{busy === 'send' ? 'Sending…' : kind === 'fyi' ? `Send ${fyiCount} FYI${fyiCount === 1 ? '' : 's'}` : `Send to ${people(n)}${kind === 'invite' && fyiCount ? ` + ${fyiCount} FYI${fyiCount === 1 ? '' : 's'}` : ''}`}</button>
          </div>
        </>}
        </div>
      </div>
    </div>
  );
}
