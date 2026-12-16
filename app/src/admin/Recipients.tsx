import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecipientRow, SurveySummary } from '../api';
import type { Survey } from '../survey/types';
import type { AdminCtx } from './AdminApp';
import { StatusPill } from './AdminApp';
import { pageCache, type PageData } from './pageCache';
import { SendDialog, sendPlan, type SendKind } from './SendDialog';
import { parseCc } from '../survey/core.js';
import { Peek, PerPage, ResponseCard, summarizer, usePerPage, type Summary } from './responseView';
import { CopyButton, copyText, Pagination, PlusIcon, RowMenu, ShowingLine, toast, useConfirm, Chip } from '../components/ui';


type Row = Pick<RecipientRow, 'token' | 'organization' | 'name' | 'email'> & Partial<RecipientRow> & { key: string; cc: string };
let n = 0;
const blank = (): Row => ({ key: 'new' + n++, token: '', organization: '', name: '', email: '', cc: '' });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Rows pasted from a spreadsheet, tab-separated: Organization, Name, Email, then an optional CC column
 * ("Name <email>; Name <email>"). Comma-separated works too when there's no CC. A header row is skipped.
 */
function parsePaste(text: string): Row[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .map((l) => (l.includes('\t') ? l.split('\t') : l.split(',')).map((x) => x.trim()))
    .filter((c) => !/^(organization|district|name|email)$/i.test(c[0] || ''))
    .map((c) => {
      // Find the email wherever it is; the rest fill Organization, then Name.
      const ei = c.findIndex((x) => EMAIL_RE.test(x));
      const email = ei >= 0 ? c[ei] : '';
      // Anything after the email that holds addresses is the CC column.
      const cc = c.filter((x, i) => i > ei && ei >= 0 && x.includes('@')).join('; ');
      const rest = c.filter((x, i) => i !== ei && !(i > ei && ei >= 0 && x.includes('@')));
      return { ...blank(), organization: rest[0] || '', name: rest[1] || '', email, cc };
    });
}

export function Recipients({ ctx, id }: { ctx: AdminCtx; id: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [savedJson, setSavedJson] = useState('');
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [info, setInfo] = useState<SurveySummary | null>(null);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [copied, setCopied] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [sending, setSending] = useState<SendKind | null>(null);
  const [answers, setAnswers] = useState<Map<string, Summary>>(new Map());
  const [per, setPer] = usePerPage('recipients', 25);
  const [fullRows, setFullRows] = useState<RecipientRow[]>([]);
  const confirmDel = useConfirm();
  const dirtyRef = useRef(false);

  const load = (r: RecipientRow[]) => {
    setFullRows(r);
    pageCache.patch('rec:' + id, { rows: r });
    // Rows without a link yet have no token, so they need their own key.
    const rs = r.map((x, i) => ({ ...x, cc: x.cc || '', key: x.token || 'row' + i + '-' + n++ }));
    setRows(rs); setSavedJson(JSON.stringify(rs.map(strip)));
  };
  useEffect(() => {
    const k = 'rec:' + id;
    const apply = (d: PageData) => {
      load(d.rows || []); setSurvey(d.survey || null);
      if (d.table) {
        const sum = summarizer(d.survey || null, d.table);
        setAnswers(new Map(d.table.rows.map((r) => { const x = sum(r); return [x.token, x] as [string, Summary]; }).filter(([t]) => t)));
      }
      setInfo(d.surveys?.find((s) => s.id === id) || null);
      if (d.surveys) ctx.setList(d.surveys);
    };
    const cached = pageCache.get(k);
    if (cached) apply(cached);
    ctx.call<PageData>('page', { id, parts: ['recipients', 'survey', 'responses', 'list'] })
      .then((d) => { pageCache.set(k, d); if (!dirtyRef.current) apply(d); })
      .catch((e) => { if (!cached) setMessage({ kind: 'error', text: e.message }); });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const strip = (r: Row) => ({ token: r.token, organization: r.organization, name: r.name, email: r.email, cc: r.cc.trim() });
  const dirty = useMemo(() => rows !== null && JSON.stringify(rows.map(strip).filter((r) => r.token || r.organization || r.name || r.email)) !== savedJson, [rows, savedJson]);
  const orgLabel = survey?.orgLabel || 'Organization';
  dirtyRef.current = dirty;
  useEffect(() => { ctx.setGuard(() => dirtyRef.current); return () => ctx.setGuard(null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!rows) return <main className="admin-main">{message ? <div className="notice error">{message.text}</div> : <div className="skel card" />}</main>;

  const upd = (key: string, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const save = async () => {
    const bad = rows.filter((r) => r.email && !EMAIL_RE.test(r.email));
    if (bad.length) { setMessage({ kind: 'error', text: `Check the email for ${bad[0].organization || bad[0].name || 'a row'}.` }); return; }
    const badCc = rows.find((r) => parseCc(r.cc).bad.length);
    if (badCc) { setMessage({ kind: 'error', text: `Check the CC for ${badCc.organization || badCc.name || 'a row'}: "${parseCc(badCc.cc).bad[0]}" isn't an email.` }); return; }
    setBusy(true); setMessage(null);
    try {
      const r = await ctx.call<{ rows: RecipientRow[]; surveys: SurveySummary[] }>('saveRecipients', { id, rows: rows.map(strip) });
      load(r.rows);
      setInfo(r.surveys.find((s) => s.id === id) || null); ctx.setList(r.surveys);
      setMessage(null);
      toast(`Saved. ${r.rows.length} ${r.rows.length === 1 ? 'person has a link' : 'people have links'}.`);
    } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }); toast("Couldn't save. Your rows are still here.", 'error'); }
    setBusy(false);
  };
  const copy = async (text: string, what: string) => {
    if (await copyText(text)) { setCopied(what); setTimeout(() => setCopied(''), 1500); toast(what === 'all' ? 'All links copied. Paste them into a spreadsheet.' : 'Link copied.'); }
  };
  const remove = async (r: Row) => {
    if (r.status === 'Submitted' && !(await confirmDel.ask(`Remove ${r.organization || r.name}?`, 'They already answered. Their link stops working when you save; their answers stay in the Sheet.', 'Remove'))) return;
    setRows(rows.filter((x) => x.key !== r.key));
  };
  const pendingFyi = sendPlan(fullRows, 'fyi').go.length;
  const allLinks = () => [[orgLabel, 'Name', 'Email', 'Link'].join('\t'), ...rows.filter((r) => r.link).map((r) => [r.organization, r.name, r.email, r.link].join('\t'))].join('\n');
  const q = filter.trim().toLowerCase();
  const shown = q ? rows.filter((r) => [r.organization, r.name, r.email, r.cc].some((x) => x.toLowerCase().includes(q))) : rows;
  const submitted = rows.filter((r) => r.status === 'Submitted').length;
  const size = per || shown.length || 1;
  const pages = Math.max(1, Math.ceil(shown.length / size));
  const cur = Math.min(page, pages);
  const slice = shown.slice((cur - 1) * size, cur * size);

  return (
    <main className="admin-main wide">
      <div className="admin-head">
        <div>
          <h1>Recipients</h1>
          <p className="hint head-meta">{info && <StatusPill status={info.status} />}<span>{survey?.title || id} · {rows.filter((r) => r.token).length} with links · {submitted} answered</span></p>
          {dirty && <Chip tone="warning">Unsaved changes</Chip>}
        </div>
        <span className="spacer" />
        <button className="btn outline" type="button" onClick={() => setSending('invite')} disabled={dirty || !rows.some((r) => r.link)}
          title={dirty ? 'Save your changes first' : `${sendPlan(fullRows, 'invite').go.length} not invited yet`}>Send invites</button>
        <button className="btn outline" type="button" onClick={() => setSending('reminder')} disabled={dirty || !rows.some((r) => r.invited)}
          title={dirty ? 'Save your changes first' : 'Only people who were invited and haven\'t answered'}>Send reminders</button>
        {pendingFyi > 0 && <button className="btn outline" type="button" onClick={() => setSending('fyi')} disabled={dirty}
          title="Invited districts whose CCs haven't all gotten their FYI, e.g. a failed send or CCs added later">Send missing FYIs ({pendingFyi})</button>}
        <button className="btn outline" type="button" onClick={() => copy(allLinks(), 'all')} disabled={!rows.some((r) => r.link) || dirty}>{copied === 'all' ? 'Copied' : 'Copy all links'}</button>
        <button className="btn" type="button" onClick={save} disabled={!dirty || busy}>{busy ? 'Saving…' : dirty ? 'Save and make links' : 'Saved'}</button>
      </div>
      {survey?.status === 'draft' && <div className="notice info">Links won't open until the survey is set to Open in Questions &amp; settings.</div>}
      {message && <div className={'notice ' + (message.kind === 'error' ? 'error' : 'info')} role="status">{message.text}</div>}

      <details className="card paste">
        <summary>Paste from a spreadsheet</summary>
        <p className="hint">Copy rows with {orgLabel}, Name and Email columns from a spreadsheet and paste them here. A fourth CC column is optional (Name &lt;email&gt;; Name &lt;email&gt;). Everyone is added to the list below; nothing is saved until you click Save.</p>
        <textarea rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={`${orgLabel}\tName\tEmail\tCC`} />
        <div className="actions">
          <button className="btn soft small" type="button" disabled={!paste.trim()} onClick={() => {
            const add = parsePaste(paste);
            const have = new Set(rows.map((r) => r.email.toLowerCase()).filter(Boolean));
            const fresh = add.filter((r) => !r.email || !have.has(r.email.toLowerCase()));
            setRows([...rows.filter((r) => r.token || r.organization || r.name || r.email), ...fresh]);
            setPaste('');
            toast(`Added ${fresh.length} ${fresh.length === 1 ? 'row' : 'rows'}${add.length > fresh.length ? ` (skipped ${add.length - fresh.length} already on the list)` : ''}. Save to make their links.`, 'info');
          }}>Add these rows</button>
        </div>
      </details>

      <ShowingLine from={shown.length ? (cur - 1) * size + 1 : 0} to={(cur - 1) * size + slice.length} total={shown.length} noun={['person', 'people']}>
        <span className="spacer" />
        {rows.length > 8 && <input className="filter" type="search" placeholder="Filter by name, email or organization" aria-label="Filter" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} />}
        <PerPage value={per} onChange={(v) => { setPer(v); setPage(1); }} />
      </ShowingLine>

      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>{orgLabel}</th><th>Name</th><th>Email</th><th title="Get a heads-up email with no link when the invite goes out">CC (FYI)</th><th>Status</th><th>Link</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {slice.map((r) => (
              <tr key={r.key}>
                <td><input value={r.organization} onChange={(e) => upd(r.key, { organization: e.target.value })} aria-label={orgLabel} /></td>
                <td><input value={r.name} onChange={(e) => upd(r.key, { name: e.target.value })} aria-label="Name" /></td>
                <td><input value={r.email} onChange={(e) => upd(r.key, { email: e.target.value })} aria-label="Email" className={r.email && !EMAIL_RE.test(r.email) ? 'bad' : ''} /></td>
                <td><input value={r.cc} onChange={(e) => upd(r.key, { cc: e.target.value })} aria-label="CC" placeholder="Name <email>; …"
                  className={parseCc(r.cc).bad.length ? 'bad' : ''} title={r.fyi ? `FYI sent ${r.fyi}` : r.cc} /></td>
                <td><Peek label={`${r.organization || r.name}: status details`} content={
                  r.status === 'Submitted' && answers.get(r.token) ? <ResponseCard s={answers.get(r.token)!} compact /> : <StatusCard r={r} />
                }>{r.status === 'Submitted' ? <Chip tone="success">Answered</Chip>
                  : r.reminded ? <Chip tone="warning">Reminded</Chip>
                  : r.invited ? <Chip tone="info">Invited</Chip>
                  : r.token ? <Chip>Not sent</Chip> : <Chip tone="info">No link yet</Chip>}</Peek></td>
                <td>{r.link ? <CopyButton value={r.link} text="Copy link" what={`link for ${r.organization || r.name}`} /> : <span className="hint cell-hint">After saving</span>}</td>
                <td className="cell-menu"><RowMenu label={`Actions for ${r.organization || r.name || 'this row'}`} items={[
                  ...(r.link ? [{ label: 'Open their link', onClick: () => window.open(r.link, '_blank', 'noopener') }] : []),
                  { label: 'Remove', danger: true, onClick: () => remove(r) },
                ]} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <div className="empty-state inset">{rows.length ? <><strong>No matches</strong><span>Nobody matches "{filter}".</span></> : <><strong>No recipients yet</strong><span>Paste rows from a spreadsheet, or add people one at a time.</span></>}</div>}
      </div>
      <div className="table-foot">
        <button className="btn soft small" type="button" onClick={() => { setRows([...rows, blank()]); setFilter(''); setPage(per ? Math.ceil((rows.length + 1) / per) : 1); }}><PlusIcon />Add person</button>
        <span className="spacer" />
        <Pagination page={cur} pages={pages} onPage={setPage} />
      </div>
      {confirmDel.node}
      {sending && survey && (
        <SendDialog ctx={ctx} survey={survey} rows={fullRows} kind={sending} onClose={() => setSending(null)} onRows={(r) => load(r)} />
      )}
    </main>
  );
}

/** Hover card for someone who hasn't answered: where they are in the outreach. */
function StatusCard({ r }: { r: Row }) {
  const cc = parseCc(r.cc).list;
  const lines: Array<[string, string]> = [
    ['Invited', r.invited || (r.token ? 'Not yet' : 'No link yet. Save the list to make one.')],
    ...(r.reminded ? [['Reminded', r.reminded] as [string, string]] : []),
    ...(cc.length ? [['CC (FYI)', cc.map((p) => p.name || p.email).join(', ') + (r.fyi ? ` · sent ${r.fyi}` : '')] as [string, string]] : []),
  ];
  return (
    <div className="resp-card compact">
      <div className="resp-head"><strong>{r.organization || r.name}</strong><span className="hint">No answer yet</span></div>
      <dl className="resp-facts">{lines.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </div>
  );
}
