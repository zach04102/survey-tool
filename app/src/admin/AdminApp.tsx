import { useCallback, useEffect, useRef, useState } from 'react';
import { admin, AuthError, GOOGLE_PREFIX, loadAdminConfig, type AdminConfig, type SurveySummary } from '../api';
import type { Survey } from '../survey/types';
import { slugify } from '../survey/core.js';
import { pageCache } from './pageCache';
import { blankSurvey, copySurvey } from './templates';
import { importSurvey, ImportError } from './importSurvey';
import { Editor } from './Editor';
import { Recipients } from './Recipients';
import { Responses } from './Responses';
import { Chip, CountBadge, Dialog, EditIcon, InboxIcon, ListIcon, MoonIcon, PeopleIcon, PlusIcon, SheetIcon, SignOutIcon, SunIcon } from '../components/ui';
import { getPref, resolved, setPref } from '../theme';
import './admin.css';
import './phone.css';

const KEY_STORE = 'survey-admin-key';
function storedKey(): string {
  try { return localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE) || ''; } catch { return ''; }
}
/** Google sign-ins last about an hour, so they're kept for this tab only. */
function storeKey(key: string, remember: boolean) {
  if (key.startsWith(GOOGLE_PREFIX)) remember = false;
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
  /** Share a fresh survey list with the sidebar and home page. */
  setList: (surveys: SurveySummary[]) => void;
  /** A screen with unsaved edits registers a check; leaving it then asks first. */
  setGuard: (dirty: (() => boolean) | null) => void;
}

const BASE = import.meta.env.BASE_URL;

export default function AdminApp({ route }: { route: string }) {
  const [key, setKey] = useState(storedKey);
  const [checked, setChecked] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [meta, setMeta] = useState({ sheetUrl: '', pageUrl: '' });
  const [firstList, setFirstList] = useState<SurveySummary[] | null>(null);

  useEffect(() => { document.title = 'Surveys · admin'; }, []);

  const [expired, setExpired] = useState(false);
  const signOut = useCallback((byUser?: unknown) => {
    const wasGoogle = storedKey().startsWith(GOOGLE_PREFIX);
    if (byUser === true) { try { window.google?.accounts.id.disableAutoSelect(); } catch { /* not loaded */ } }
    else if (wasGoogle) setExpired(true);
    storeKey('', false); setKey(''); setChecked(false); pageCache.clear();
  }, []);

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

  const [list, setList] = useState<SurveySummary[] | null>(null);
  const guard = useRef<(() => boolean) | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  // Leaving a screen with unsaved edits by the back button or a typed link: ask first.
  const lastRoute = useRef(route);
  useEffect(() => {
    if (route === lastRoute.current) return;
    if (guard.current?.() && pending === null) {
      const to = route;
      history.replaceState(null, '', '#/admin' + lastRoute.current);
      setPending(to);
      return;
    }
    lastRoute.current = route;
  }, [route]); // eslint-disable-line react-hooks/exhaustive-deps

  if (key && !checked && loadError) {
    return (
      <div className="admin gate"><div className="card">
        <img className="logo full gate-logo" src={`${BASE}brand/yellow-wordmark.svg`} alt="yellow." />
        <img className="logo reversed gate-logo" src={`${BASE}brand/yellow-wordmark-reversed.svg`} alt="" aria-hidden="true" />
        <h1>Survey admin</h1>
        <div className="notice error">We couldn't reach the survey Sheet. {loadError}</div>
        <div className="actions">
          <button className="btn" type="button" onClick={() => { setLoadError(''); setKey(''); setTimeout(() => setKey(storedKey()), 0); }}>Try again</button>
          <button className="btn outline" type="button" onClick={() => signOut(true)}>Sign out</button>
        </div>
      </div></div>
    );
  }
  if (!key || !checked) return <KeyGate onKey={(k, remember) => { storeKey(k, remember); setExpired(false); setKey(k); }} checking={!!key && !checked} expired={expired} />;

  const go = (r: string) => {
    if (guard.current?.()) { setPending(r); return; }
    location.hash = '#/admin' + r;
  };
  const ctx: AdminCtx = {
    key, call, go, ...meta,
    setList: (l) => { setList(l); pageCache.surveys(l); },
    setGuard: (g) => { guard.current = g; },
  };
  const surveys = list || firstList;
  const m = /^\/s\/([a-z0-9-]+)\/(edit|recipients|responses)$/.exec(route);
  const current = m ? surveys?.find((x) => x.id === m[1]) : undefined;
  let body: React.ReactNode;
  let pageName = 'Surveys';
  if (m && m[2] === 'edit') { body = <Editor ctx={ctx} id={m[1]} />; pageName = 'Edit survey'; }
  else if (m && m[2] === 'recipients') { body = <Recipients ctx={ctx} id={m[1]} />; pageName = 'Recipients'; }
  else if (m && m[2] === 'responses') { body = <Responses ctx={ctx} id={m[1]} />; pageName = 'Responses'; }
  else body = <SurveyList ctx={ctx} initial={firstList} onUsed={() => setFirstList(null)} />;

  const nav = (r: string, label: string, icon: React.ReactNode, extra?: React.ReactNode) => {
    const on = route === r || (r === '' && !m);
    return (
      <a href={'#/admin' + r} className={'nav-item' + (on ? ' on' : '')} aria-current={on ? 'page' : undefined}
        onClick={(e) => { e.preventDefault(); go(r); }}>
        {icon}<span>{label}</span>{extra}
      </a>
    );
  };

  return (
    <div className="admin shell">
      <aside className="sidebar">
        <a href="#/admin" className="sidebar-logo" onClick={(e) => { e.preventDefault(); go(''); }} aria-label="yellow. surveys, home">
          <img src={`${BASE}brand/yellow-wordmark-reversed.svg`} alt="yellow." height={26} />
        </a>
        <nav className="sidebar-nav" aria-label="Main">
          <div className="nav-group">Surveys</div>
          {nav('', 'All surveys', <ListIcon />)}
          {m && <>
            <div className="nav-group" title={current?.title || m[1]}>{current?.title || m[1]}</div>
            {nav(`/s/${m[1]}/edit`, 'Questions & settings', <EditIcon />)}
            {nav(`/s/${m[1]}/recipients`, 'Recipients', <PeopleIcon />,
              current && <CountBadge onDark n={Math.max(0, current.recipients - current.responses)} label={`${Math.max(0, current.recipients - current.responses)} still to answer`} />)}
            {nav(`/s/${m[1]}/responses`, 'Responses', <InboxIcon />, current && <span className="nav-num">{current.responses}</span>)}
          </>}
        </nav>
        <div className="sidebar-foot">
          {meta.sheetUrl && <a className="nav-item" href={meta.sheetUrl} target="_blank" rel="noopener" aria-label="Open the Sheet" title="Open the Sheet"><SheetIcon /><span>Open the Sheet</span></a>}
          <button type="button" className="nav-item" aria-label="Sign out" title="Sign out" onClick={() => signOut(true)}><SignOutIcon /><span>Sign out</span></button>
        </div>
      </aside>
      <div className="shell-main">
        <header className="topbar">
          <span className="topbar-title">{pageName}</span>
          <span className="spacer" />
          <ThemeToggle />
        </header>
        {body}
      </div>
      {pending !== null && (
        <Dialog title="Discard unsaved changes?" onClose={() => setPending(null)} actions={<>
          <button type="button" className="btn outline" onClick={() => setPending(null)}>Keep editing</button>
          <button type="button" className="btn danger" onClick={() => { const to = pending; guard.current = null; setPending(null); lastRoute.current = to; location.hash = '#/admin' + to; }}>Discard</button>
        </>}><p className="hint">Your edits on this page haven't been saved.</p></Dialog>
      )}
    </div>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = useState(resolved(getPref()));
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" className="icon-btn ghost" aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}
      onClick={() => { setPref(next); setTheme(next); }}>{theme === 'dark' ? <SunIcon /> : <MoonIcon />}</button>
  );
}

declare global {
  interface Window {
    google?: { accounts: { id: {
      initialize: (o: Record<string, unknown>) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
      prompt: () => void;
      disableAutoSelect: () => void;
    } } };
  }
}

let gsiLoading: Promise<void> | null = null;
function loadGsi(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  gsiLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { gsiLoading = null; reject(new Error('Google sign-in didn\'t load.')); };
    document.head.appendChild(s);
  });
  return gsiLoading;
}

/** Sign-in: Google (unitegps.com accounts on the backend's list) and, while it's allowed, the admin key. */
function KeyGate({ onKey, checking, expired }: { onKey: (key: string, remember: boolean) => void; checking: boolean; expired: boolean }) {
  const [cfg, setCfg] = useState<AdminConfig | null>(null);
  const [cfgError, setCfgError] = useState('');
  const [gsiError, setGsiError] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [val, setVal] = useState('');
  const [remember, setRemember] = useState(true);
  const [tried, setTried] = useState(false);
  const btnRef = useRef<HTMLDivElement>(null);
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;

  useEffect(() => { loadAdminConfig().then(setCfg).catch(() => setCfgError('We couldn\'t reach the survey Sheet. Refresh to try again.')); }, []);

  useEffect(() => {
    if (!cfg?.clientId || checking) return;
    let gone = false;
    loadGsi().then(() => {
      if (gone || !btnRef.current || !window.google) return;
      const id = window.google.accounts.id;
      id.initialize({
        client_id: cfg.clientId,
        hd: cfg.domain || undefined,
        auto_select: true,
        callback: (r: { credential?: string }) => { if (r.credential) onKeyRef.current(GOOGLE_PREFIX + r.credential, false); },
      });
      btnRef.current.innerHTML = '';
      // Google draws this button itself (an iframe), so match it to the card: full width, logo beside the text,
      // dark fill on the dark theme and a plain outline on the light one.
      const dark = resolved(getPref()) === 'dark';
      id.renderButton(btnRef.current, {
        type: 'standard', theme: dark ? 'filled_black' : 'outline', size: 'large', text: 'signin_with',
        shape: 'rectangular', logo_alignment: 'center', width: Math.min(400, Math.floor(btnRef.current.offsetWidth)),
      });
      id.prompt();
    }).catch((e) => setGsiError(e.message));
    return () => { gone = true; };
  }, [cfg, checking]);

  const google = !!cfg?.clientId;
  const keyForm = cfg?.allowKey && (!google || showKey);
  return (
    <div className="admin gate">
      <form className="card" onSubmit={(e) => { e.preventDefault(); setTried(true); onKey(val.trim(), remember); }}>
        <img className="logo full gate-logo" src={`${BASE}brand/yellow-wordmark.svg`} alt="yellow." />
        <img className="logo reversed gate-logo" src={`${BASE}brand/yellow-wordmark-reversed.svg`} alt="" aria-hidden="true" />
        <h1>Survey admin</h1>
        {checking ? <p className="hint">Checking your sign-in…</p> : <>
          {cfgError && <div className="notice error">{cfgError}</div>}
          {!cfg && !cfgError && <p className="hint">Loading…</p>}
          {expired && <p className="field-msg">Your sign-in expired or that account isn't allowed. Sign in again.</p>}
          {google && <>
            <p className="hint">Sign in with your {cfg!.domain || 'work'} Google account.</p>
            <div ref={btnRef} className="gsi-button" />
            {gsiError && <div className="notice error">{gsiError}</div>}
            {cfg!.allowKey && !showKey && (
              <p className="hint"><button type="button" className="link-btn" onClick={() => setShowKey(true)}>Use the admin key instead</button></p>
            )}
          </>}
          {cfg && !google && !cfg.allowKey && <div className="notice error">Sign-in isn't set up. Add GOOGLE_CLIENT_ID in the Sheet's Settings tab.</div>}
          {keyForm && <>
            <p className="hint">Enter the admin key. In the Sheet: Survey tool &gt; Show admin key.</p>
            <div className="field"><label className="q" htmlFor="key">Admin key</label>
              <input id="key" type="password" autoComplete="current-password" value={val} onChange={(e) => setVal(e.target.value)} autoFocus={!google} /></div>
            <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember on this device</label>
            {tried && <p className="field-msg">That key didn't work. Check it and try again.</p>}
            <div className="actions"><button className="btn" type="submit" disabled={!val.trim()}>Sign in</button></div>
          </>}
        </>}
      </form>
    </div>
  );
}

const STATUS_LABEL: Record<Survey['status'], string> = { draft: 'Draft', open: 'Open', closed: 'Closed' };
const STATUS_HINT: Record<Survey['status'], string> = { draft: "Links don't open yet", open: 'Taking answers', closed: 'Links show the closed message' };
/** Open is the only live state, so it's the only one with color. Draft and Closed are quiet. */
export function StatusPill({ status }: { status: Survey['status'] }) {
  return <Chip tone={status === 'open' ? 'success' : 'quiet'} title={STATUS_HINT[status]}>{STATUS_LABEL[status] || status}</Chip>;
}

function SurveyList({ ctx, initial, onUsed }: { ctx: AdminCtx; initial: SurveySummary[] | null; onUsed: () => void }) {
  const [surveys, setSurveys] = useState<SurveySummary[] | null>(initial);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    // Right after sign-in the list is already loaded; otherwise fetch a fresh one.
    if (initial) { ctx.setList(initial); onUsed(); return; }
    const cached = pageCache.get('list')?.surveys;
    if (cached) setSurveys(cached);
    ctx.call<{ surveys: SurveySummary[] }>('list').then((r) => { pageCache.set('list', { surveys: r.surveys }); setSurveys(r.surveys); ctx.setList(r.surveys); })
      .catch((e) => { if (!cached) setError(e.message); });
  }, [ctx.key]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="admin-main">
      <div className="admin-head">
        <h1>Surveys</h1>
        <span className="spacer" />
        <button className="btn" type="button" onClick={() => setCreating(true)}><PlusIcon />New survey</button>
      </div>
      {error && <div className="notice error">{error}</div>}
      {!surveys && !error && <div className="skel card" />}
      {surveys && surveys.length > 0 && <Kpis surveys={surveys} />}
      {surveys && surveys.length === 0 && <div className="empty-state"><strong>No surveys yet</strong><span>Make your first one with New survey.</span></div>}
      {surveys && surveys.length > 0 && (
        <div className="survey-list">
          {surveys.map((s) => (
            <div className="card survey-row" key={s.id}>
              <div className="survey-row-main">
                <a className="survey-title" href={`#/admin/s/${s.id}/edit`}>{s.title || s.id}</a>
                <div className="survey-meta">
                  <StatusPill status={s.status} />
                  <span>{s.recipients} {s.recipients === 1 ? 'recipient' : 'recipients'} · {s.responses} {s.responses === 1 ? 'response' : 'responses'}</span>
                </div>
                {s.recipients > 0 && (
                  <div className="rate-line">
                    <div className="rate-bar"><span style={{ width: `${Math.min(100, Math.round((s.responses / s.recipients) * 100))}%` }} /></div>
                    <em>{Math.round((s.responses / s.recipients) * 100)}% answered</em>
                  </div>
                )}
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

/** Summary tiles: monochrome unless a number needs attention. */
function Kpis({ surveys }: { surveys: SurveySummary[] }) {
  const open = surveys.filter((s) => s.status === 'open');
  const responses = surveys.reduce((n, s) => n + s.responses, 0);
  const waiting = open.reduce((n, s) => n + Math.max(0, s.recipients - s.responses), 0);
  return (
    <div className="kpis">
      <div className="kpi"><span className="kpi-label">Open surveys</span><span className="kpi-num">{open.length}</span><span className="kpi-sub">of {surveys.length}</span></div>
      <div className="kpi"><span className="kpi-label">Responses</span><span className="kpi-num">{responses.toLocaleString()}</span><span className="kpi-sub">across all surveys</span></div>
      <div className="kpi"><span className="kpi-label">Still to answer</span><span className="kpi-num">{waiting.toLocaleString()}</span><span className="kpi-sub">in open surveys</span></div>
    </div>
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
          <button className="btn outline" type="button" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
