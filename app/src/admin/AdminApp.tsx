import { useCallback, useEffect, useState } from 'react';
import { admin, AuthError, type SurveySummary } from '../api';
import type { Survey } from '../survey/types';
import { slugify } from '../survey/core.js';
import { blankSurvey, copySurvey } from './templates';
import { importSurvey, ImportError } from './importSurvey';
import { Editor } from './Editor';
import { Recipients } from './Recipients';
import { Responses } from './Responses';
import './admin.css';

const KEY_STORE = 'survey-admin-key';
function storedKey(): string {
  try { return localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE) || ''; } catch { return ''; }
}
function storeKey(key: string, remember: boolean) {
  try {
    localStorage.removeItem(KEY_STORE); sessionStorage.removeItem(KEY_STORE);
    if (key) (remember ? localStorage : sessionStorage).setItem(KEY_STORE, key);
  } catch { /* storage blocked: key lasts for this page only */ }
}

export interface AdminCtx {
  key: string;
  call: <T extends object>(op: string, extra?: Record<string, unknown>) => Promise<T>;
  go: (route: string) => void;
  sheetUrl: string;
  pageUrl: string;
}

export default function AdminApp({ route }: { route: string }) {
  const [key, setKey] = useState(storedKey);
  const [checked, setChecked] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [meta, setMeta] = useState({ sheetUrl: '', pageUrl: '' });
  const [firstList, setFirstList] = useState<SurveySummary[] | null>(null);

  useEffect(() => { document.title = 'Surveys · admin'; }, []);

  const signOut = useCallback(() => { storeKey('', false); setKey(''); setChecked(false); }, []);

  const call = useCallback(async <T extends object>(op: string, extra: Record<string, unknown> = {}) => {
    try { return await admin<T>(key, op, extra); }
    catch (e) { if (e instanceof AuthError) signOut(); throw e; }
  }, [key, signOut]);

  useEffect(() => {
    if (!key) return;
    admin<{ sheetUrl: string; pageUrl: string; surveys: SurveySummary[] }>(key, 'list')
      .then((r) => { setMeta({ sheetUrl: r.sheetUrl, pageUrl: r.pageUrl }); setFirstList(r.surveys); setChecked(true); })
      .catch((e) => { if (e instanceof AuthError) signOut(); else setLoadError(e.message); });
  }, [key, signOut]);

  if (key && !checked && loadError) {
    return (
      <div className="admin gate"><div className="card">
        <h1>Survey admin</h1>
        <div className="notice error">{loadError}</div>
        <div className="actions">
          <button className="btn" type="button" onClick={() => { setLoadError(''); setKey(''); setTimeout(() => setKey(storedKey()), 0); }}>Try again</button>
          <button className="btn secondary" type="button" onClick={signOut}>Sign out</button>
        </div>
      </div></div>
    );
  }
  if (!key || !checked) return <KeyGate onKey={(k, remember) => { storeKey(k, remember); setKey(k); }} checking={!!key && !checked} />;

  const ctx: AdminCtx = { key, call, go: (r) => { location.hash = '#/admin' + r; }, ...meta };
  const m = /^\/s\/([a-z0-9-]+)\/(edit|recipients|responses)$/.exec(route);
  let body: React.ReactNode;
  if (m && m[2] === 'edit') body = <Editor ctx={ctx} id={m[1]} />;
  else if (m && m[2] === 'recipients') body = <Recipients ctx={ctx} id={m[1]} />;
  else if (m && m[2] === 'responses') body = <Responses ctx={ctx} id={m[1]} />;
  else body = <SurveyList ctx={ctx} initial={firstList} onUsed={() => setFirstList(null)} />;

  return (
    <div className="admin">
      <header className="admin-top">
        <a href="#/admin" className="admin-home" aria-label="Surveys">
          <img className="logo full" src={`${import.meta.env.BASE_URL}brand/yellow-wordmark.svg`} alt="yellow." height={24} />
          <img className="logo reversed" src={`${import.meta.env.BASE_URL}brand/yellow-wordmark-reversed.svg`} alt="" aria-hidden="true" height={24} />
          <span>Surveys</span>
        </a>
        <span className="spacer" />
        {meta.sheetUrl && <a href={meta.sheetUrl} target="_blank" rel="noopener">Open Sheet</a>}
        <button type="button" className="linkbtn" onClick={signOut}>Sign out</button>
      </header>
      {body}
    </div>
  );
}

function KeyGate({ onKey, checking }: { onKey: (key: string, remember: boolean) => void; checking: boolean }) {
  const [val, setVal] = useState('');
  const [remember, setRemember] = useState(true);
  const [tried, setTried] = useState(false);
  return (
    <div className="admin gate">
      <form className="card" onSubmit={(e) => { e.preventDefault(); setTried(true); onKey(val.trim(), remember); }}>
        <h1>Survey admin</h1>
        {checking ? <p className="hint">Checking your key…</p> : <>
          <p className="hint">Enter the admin key. In the Sheet: Survey tool &gt; Show admin key.</p>
          <div className="field"><label className="q" htmlFor="key">Admin key</label>
            <input id="key" type="password" autoComplete="current-password" value={val} onChange={(e) => setVal(e.target.value)} autoFocus /></div>
          <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember on this device</label>
          {tried && <p className="field-msg">That key didn't work. Check it and try again.</p>}
          <div className="actions"><button className="btn" type="submit" disabled={!val.trim()}>Sign in</button></div>
        </>}
      </form>
    </div>
  );
}

const STATUS_LABEL: Record<Survey['status'], string> = { draft: 'Draft', open: 'Open', closed: 'Closed' };
export function StatusPill({ status }: { status: Survey['status'] }) {
  return <span className={'pill ' + status}>{STATUS_LABEL[status] || status}</span>;
}

function SurveyList({ ctx, initial, onUsed }: { ctx: AdminCtx; initial: SurveySummary[] | null; onUsed: () => void }) {
  const [surveys, setSurveys] = useState<SurveySummary[] | null>(initial);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    // Right after sign-in the list is already loaded; otherwise fetch a fresh one.
    if (initial) { onUsed(); return; }
    ctx.call<{ surveys: SurveySummary[] }>('list').then((r) => setSurveys(r.surveys)).catch((e) => setError(e.message));
  }, [ctx.key]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="admin-main">
      <div className="admin-head">
        <h1>Surveys</h1>
        <span className="spacer" />
        <button className="btn" type="button" onClick={() => setCreating(true)}>New survey</button>
      </div>
      {error && <div className="notice error">{error}</div>}
      {!surveys && !error && <div className="skel card" />}
      {surveys && surveys.length === 0 && <p className="hint">No surveys yet. Make your first one.</p>}
      {surveys && surveys.length > 0 && (
        <div className="survey-list">
          {surveys.map((s) => (
            <div className="card survey-row" key={s.id}>
              <div className="survey-row-main">
                <a className="survey-title" href={`#/admin/s/${s.id}/edit`}>{s.title || s.id}</a>
                <div className="hint">
                  <StatusPill status={s.status} /> {s.recipients} {s.recipients === 1 ? 'recipient' : 'recipients'} · {s.responses} {s.responses === 1 ? 'response' : 'responses'}
                  {s.recipients > 0 && <span className="rate"> ({Math.round((s.responses / s.recipients) * 100)}%)</span>}
                </div>
              </div>
              <nav className="survey-row-links">
                <a href={`#/admin/s/${s.id}/edit`}>Edit</a>
                <a href={`#/admin/s/${s.id}/recipients`}>Recipients</a>
                <a href={`#/admin/s/${s.id}/responses`}>Responses</a>
              </nav>
            </div>
          ))}
        </div>
      )}
      {creating && surveys && <NewSurvey ctx={ctx} existing={surveys} onClose={() => setCreating(false)} />}
    </main>
  );
}

function NewSurvey({ ctx, existing, onClose }: { ctx: AdminCtx; existing: SurveySummary[]; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState('');
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const taken = new Set(existing.map((s) => s.id));
  const pasting = from === '__paste__';

  // Title: typed, or taken from the pasted survey.
  let pastedTitle = '';
  if (pasting) { const m = /"title"\s*:\s*"([^"]+)"/.exec(pasted); if (m) pastedTitle = m[1]; }
  const finalTitle = title.trim() || pastedTitle;
  let id = slugify(finalTitle);
  for (let n = 2; taken.has(id); n++) id = `${slugify(finalTitle).slice(0, 36)}-${n}`;

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setProblems([]);
    try {
      let survey: Survey;
      if (pasting) survey = importSurvey(pasted, id, finalTitle);
      else if (from) survey = copySurvey((await ctx.call<{ survey: Survey }>('get', { id: from })).survey, id, finalTitle);
      else survey = blankSurvey(id, finalTitle);
      await ctx.call('save', { survey });
      ctx.go(`/s/${id}/edit`);
    } catch (err) {
      setProblems(err instanceof ImportError ? err.problems : [(err as Error).message]);
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <form className={'card modal' + (pasting ? ' wide' : '')} onClick={(e) => e.stopPropagation()} onSubmit={create}>
        <h2>New survey</h2>
        <div className="field"><label className="q" htmlFor="ns-from">Start from</label>
          <select id="ns-from" value={from} onChange={(e) => { setFrom(e.target.value); setProblems([]); }}>
            <option value="">A blank survey</option>
            <option value="__paste__">A survey I paste in (written by Claude)</option>
            {existing.map((s) => <option key={s.id} value={s.id}>A copy of {s.title || s.id}</option>)}
          </select></div>
        {pasting && (
          <div className="field"><label className="q" htmlFor="ns-paste">Paste the survey</label>
            <p className="hint">Ask Claude to write a survey for the survey tool, then paste the whole block it gives you. You'll check it in the builder before anyone sees it.</p>
            <textarea id="ns-paste" className="mono" rows={10} value={pasted} onChange={(e) => { setPasted(e.target.value); setProblems([]); }} placeholder={'```json\n{ "title": "...", "sections": [ ... ] }\n```'} autoFocus /></div>
        )}
        <div className="field"><label className={'q' + (pasting ? '' : ' req')} htmlFor="ns-title">Title</label>
          <input id="ns-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!pasting}
            placeholder={pastedTitle || 'e.g. Parent app feedback'} />
          {finalTitle && <p className="hint">Saved as <code>{id}</code>. This id can't change later.{pasting && !title.trim() ? ' Title taken from the pasted survey.' : ''}</p>}</div>
        {problems.length > 0 && (
          <div className="notice error">
            {problems.length === 1 ? problems[0] : <>Fix these, or ask Claude to correct them:<ul>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul></>}
          </div>
        )}
        <div className="actions">
          <button className="btn" type="submit" disabled={!finalTitle || busy || (pasting && !pasted.trim())}>{busy ? 'Creating…' : 'Create'}</button>
          <button className="btn secondary" type="button" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
