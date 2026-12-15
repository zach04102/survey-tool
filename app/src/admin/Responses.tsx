import { useEffect, useState } from 'react';
import type { SurveySummary } from '../api';
import type { AdminCtx } from './AdminApp';

export function Responses({ ctx, id }: { ctx: AdminCtx; id: string }) {
  const [table, setTable] = useState<{ headers: string[]; rows: string[][] } | null>(null);
  const [info, setInfo] = useState<SurveySummary | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    Promise.all([ctx.call<{ table: { headers: string[]; rows: string[][] } }>('responses', { id }), ctx.call<{ surveys: SurveySummary[] }>('list')])
      .then(([r, l]) => { setTable(r.table); setInfo(l.surveys.find((s) => s.id === id) || null); })
      .catch((e) => setError(e.message));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!table) return <main className="admin-main">{error ? <div className="notice error">{error}</div> : <div className="skel card" />}</main>;
  // The token column is for the script; hide it here.
  const keep = table.headers.map((h, i) => (h === 'Token' ? -1 : i)).filter((i) => i >= 0);
  const needle = q.trim().toLowerCase();
  const rows = needle ? table.rows.filter((r) => r.join(' ').toLowerCase().includes(needle)) : table.rows;
  const sheetLink = ctx.sheetUrl && info ? `${ctx.sheetUrl}#gid=${info.responsesGid}` : ctx.sheetUrl;

  return (
    <main className="admin-main wide">
      <div className="admin-head">
        <div>
          <a className="crumb" href={`#/admin/s/${id}/edit`}>{info?.title || id}</a>
          <h1>Responses</h1>
          <p className="hint">{table.rows.length} {table.rows.length === 1 ? 'response' : 'responses'}{info ? ` from ${info.recipients} recipients` : ''}</p>
        </div>
        <span className="spacer" />
        {sheetLink && <a className="btn secondary" href={sheetLink} target="_blank" rel="noopener">Open in Sheet</a>}
      </div>
      {table.rows.length > 5 && <input className="filter" placeholder="Search answers" value={q} onChange={(e) => setQ(e.target.value)} />}
      {table.rows.length === 0 ? <p className="hint">No responses yet.</p> : (
        <div className="table-wrap">
          <table className="grid read">
            <thead><tr>{keep.map((i) => <th key={i}>{table.headers[i]}</th>)}</tr></thead>
            <tbody>{rows.map((r, j) => <tr key={j}>{keep.map((i) => <td key={i}>{r[i]}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </main>
  );
}
