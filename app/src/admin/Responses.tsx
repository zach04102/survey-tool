import { useEffect, useState } from 'react';
import type { SurveySummary } from '../api';
import type { AdminCtx } from './AdminApp';
import { pageCache, type PageData } from './pageCache';
import { Pagination, SheetIcon, ShowingLine } from '../components/ui';

const PER_PAGE = 20;

export function Responses({ ctx, id }: { ctx: AdminCtx; id: string }) {
  const [table, setTable] = useState<{ headers: string[]; rows: string[][] } | null>(null);
  const [info, setInfo] = useState<SurveySummary | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const k = 'resp:' + id;
    const apply = (d: PageData) => {
      setTable(d.table || { headers: [], rows: [] });
      setInfo(d.surveys?.find((s) => s.id === id) || null);
      if (d.surveys) ctx.setList(d.surveys);
    };
    const cached = pageCache.get(k);
    if (cached) apply(cached);
    ctx.call<PageData>('page', { id, parts: ['responses', 'list'] })
      .then((d) => { pageCache.set(k, d); apply(d); })
      .catch((e) => { if (!cached) setError(e.message); });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!table) return <main className="admin-main">{error ? <div className="notice error">{error}</div> : <div className="skel card" />}</main>;
  // The token column is for the script; hide it here.
  const keep = table.headers.map((h, i) => (h === 'Token' ? -1 : i)).filter((i) => i >= 0);
  const needle = q.trim().toLowerCase();
  const rows = needle ? table.rows.filter((r) => r.join(' ').toLowerCase().includes(needle)) : table.rows;
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const cur = Math.min(page, pages);
  const slice = rows.slice((cur - 1) * PER_PAGE, cur * PER_PAGE);
  const sheetLink = ctx.sheetUrl && info ? `${ctx.sheetUrl}#gid=${info.responsesGid}` : ctx.sheetUrl;

  return (
    <main className="admin-main wide">
      <div className="admin-head">
        <div>
          <h1>Responses</h1>
          <p className="hint">{info?.title || id}{info ? ` · ${table.rows.length} of ${info.recipients} recipients answered` : ''}</p>
        </div>
        <span className="spacer" />
        {sheetLink && <a className="btn outline" href={sheetLink} target="_blank" rel="noopener"><SheetIcon />Open in Sheet</a>}
      </div>
      {table.rows.length === 0 ? (
        <div className="empty-state"><strong>No responses yet</strong><span>Answers show up here as soon as someone submits.</span></div>
      ) : <>
        <ShowingLine from={rows.length ? (cur - 1) * PER_PAGE + 1 : 0} to={(cur - 1) * PER_PAGE + slice.length} total={rows.length} noun={['response', 'responses']}>
          <span className="spacer" />
          {table.rows.length > 5 && <input className="filter" type="search" placeholder="Search answers" aria-label="Search answers" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />}
        </ShowingLine>
        <div className="table-wrap">
          <table className="grid read">
            <thead><tr>{keep.map((i) => <th key={i}>{table.headers[i]}</th>)}</tr></thead>
            <tbody>{slice.map((r, j) => <tr key={j}>{keep.map((i) => <td key={i}>{r[i]}</td>)}</tr>)}</tbody>
          </table>
          {rows.length === 0 && <div className="empty-state inset"><strong>No matches</strong><span>Nothing matches "{q}".</span></div>}
        </div>
        <Pagination page={cur} pages={pages} onPage={setPage} />
      </>}
    </main>
  );
}
