import { useEffect, useMemo, useState } from 'react';
import type { RecipientRow, SurveySummary } from '../api';
import type { Survey } from '../survey/types';
import type { AdminCtx } from './AdminApp';
import { StatusPill } from './AdminApp';
import { Remove } from './editors';

type Row = Pick<RecipientRow, 'token' | 'organization' | 'name' | 'email'> & Partial<RecipientRow> & { key: string };
let n = 0;
const blank = (): Row => ({ key: 'new' + n++, token: '', organization: '', name: '', email: '' });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Rows pasted from a spreadsheet: tab- or comma-separated, in the order Organization, Name, Email. A header row is skipped. */
function parsePaste(text: string): Row[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .map((l) => (l.includes('\t') ? l.split('\t') : l.split(',')).map((x) => x.trim()))
    .filter((c) => !/^(organization|district|name|email)$/i.test(c[0] || ''))
    .map((c) => {
      // Find the email wherever it is; the rest fill Organization, then Name.
      const ei = c.findIndex((x) => EMAIL_RE.test(x));
      const email = ei >= 0 ? c[ei] : '';
      const rest = c.filter((_, i) => i !== ei);
      return { ...blank(), organization: rest[0] || '', name: rest[1] || '', email };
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

  const load = (r: RecipientRow[]) => {
    const rs = r.map((x) => ({ ...x, key: x.token }));
    setRows(rs); setSavedJson(JSON.stringify(rs.map(strip)));
  };
  useEffect(() => {
    Promise.all([ctx.call<{ rows: RecipientRow[] }>('recipients', { id }), ctx.call<{ survey: Survey }>('get', { id }), ctx.call<{ surveys: SurveySummary[] }>('list')])
      .then(([r, g, l]) => { load(r.rows); setSurvey(g.survey); setInfo(l.surveys.find((s) => s.id === id) || null); })
      .catch((e) => setMessage({ kind: 'error', text: e.message }));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const strip = (r: Row) => ({ token: r.token, organization: r.organization, name: r.name, email: r.email });
  const dirty = useMemo(() => rows !== null && JSON.stringify(rows.map(strip).filter((r) => r.token || r.organization || r.name || r.email)) !== savedJson, [rows, savedJson]);
  const orgLabel = survey?.orgLabel || 'Organization';

  if (!rows) return <main className="admin-main">{message ? <div className="notice error">{message.text}</div> : <div className="skel card" />}</main>;

  const upd = (key: string, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const save = async () => {
    const bad = rows.filter((r) => r.email && !EMAIL_RE.test(r.email));
    if (bad.length) { setMessage({ kind: 'error', text: `Check the email for ${bad[0].organization || bad[0].name || 'a row'}.` }); return; }
    setBusy(true); setMessage(null);
    try {
      const r = await ctx.call<{ rows: RecipientRow[] }>('saveRecipients', { id, rows: rows.map(strip) });
      load(r.rows);
      setMessage({ kind: 'ok', text: `Saved. ${r.rows.length} ${r.rows.length === 1 ? 'person has a link' : 'people have links'}.` });
    } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }); }
    setBusy(false);
  };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1500); }
    catch { setMessage({ kind: 'error', text: 'Your browser blocked copying. Select the link and copy it instead.' }); }
  };
  const allLinks = () => [[orgLabel, 'Name', 'Email', 'Link'].join('\t'), ...rows.filter((r) => r.link).map((r) => [r.organization, r.name, r.email, r.link].join('\t'))].join('\n');
  const q = filter.trim().toLowerCase();
  const shown = q ? rows.filter((r) => [r.organization, r.name, r.email].some((x) => x.toLowerCase().includes(q))) : rows;
  const submitted = rows.filter((r) => r.status === 'Submitted').length;

  return (
    <main className="admin-main wide">
      <div className="admin-head">
        <div>
          <a className="crumb" href={`#/admin/s/${id}/edit`}>{survey?.title || id}</a>
          <h1>Recipients</h1>
          <p className="hint">{info && <StatusPill status={info.status} />} {rows.filter((r) => r.token).length} with links · {submitted} answered
            {survey?.status === 'draft' && <> · Links won't open until the survey is set to Open.</>}</p>
        </div>
        <span className="spacer" />
        <button className="btn secondary" type="button" onClick={() => copy(allLinks(), 'all')} disabled={!rows.some((r) => r.link) || dirty}>{copied === 'all' ? 'Copied' : 'Copy all links'}</button>
        <button className="btn" type="button" onClick={save} disabled={!dirty || busy}>{busy ? 'Saving…' : dirty ? 'Save and make links' : 'Saved'}</button>
      </div>
      {message && <div className={'notice ' + (message.kind === 'error' ? 'error' : 'info')} role="status">{message.text}</div>}

      <details className="card paste">
        <summary>Paste from a spreadsheet</summary>
        <p className="hint">Copy rows with {orgLabel}, Name and Email columns from a spreadsheet and paste them here. Everyone is added to the list below; nothing is saved until you click Save.</p>
        <textarea rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={`${orgLabel}\tName\tEmail`} />
        <div className="actions">
          <button className="btn secondary small" type="button" disabled={!paste.trim()} onClick={() => {
            const add = parsePaste(paste);
            const have = new Set(rows.map((r) => r.email.toLowerCase()).filter(Boolean));
            const fresh = add.filter((r) => !r.email || !have.has(r.email.toLowerCase()));
            setRows([...rows.filter((r) => r.token || r.organization || r.name || r.email), ...fresh]);
            setPaste('');
            setMessage({ kind: 'ok', text: `Added ${fresh.length} ${fresh.length === 1 ? 'row' : 'rows'}${add.length > fresh.length ? ` (skipped ${add.length - fresh.length} already on the list)` : ''}. Click Save to make their links.` });
          }}>Add these rows</button>
        </div>
      </details>

      {rows.length > 8 && <input className="filter" placeholder="Filter by name, email or organization" value={filter} onChange={(e) => setFilter(e.target.value)} />}

      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>{orgLabel}</th><th>Name</th><th>Email</th><th>Status</th><th>Link</th><th /></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key}>
                <td><input value={r.organization} onChange={(e) => upd(r.key, { organization: e.target.value })} aria-label={orgLabel} /></td>
                <td><input value={r.name} onChange={(e) => upd(r.key, { name: e.target.value })} aria-label="Name" /></td>
                <td><input value={r.email} onChange={(e) => upd(r.key, { email: e.target.value })} aria-label="Email" className={r.email && !EMAIL_RE.test(r.email) ? 'bad' : ''} /></td>
                <td>{r.status === 'Submitted' ? <span className="pill open">Answered</span> : r.token ? <span className="pill">Waiting</span> : <span className="hint">New</span>}</td>
                <td>{r.link ? <button type="button" className="linkbtn small" onClick={() => copy(r.link!, r.key)}>{copied === r.key ? 'Copied' : 'Copy link'}</button> : <span className="hint">After saving</span>}</td>
                <td><Remove onClick={() => {
                  if (r.status === 'Submitted' && !confirm(`${r.organization || r.name} already answered. Remove them? Their link stops working; their answers stay in the Sheet.`)) return;
                  setRows(rows.filter((x) => x.key !== r.key));
                }} label="Remove" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn secondary small" type="button" onClick={() => setRows([...rows, blank()])}>+ Add person</button>
    </main>
  );
}
