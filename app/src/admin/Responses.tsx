import { useEffect, useMemo, useState } from 'react';
import type { SurveySummary } from '../api';
import type { Survey } from '../survey/types';
import type { AdminCtx } from './AdminApp';
import { ratingLowAt } from '../survey/core.js';
import { pageCache, type PageData } from './pageCache';
import { CountFilters, Pagination, SheetIcon, ShowingLine } from '../components/ui';
import { PerPage, ResponseCard, scoreLines, summarizer, usePerPage, type Table } from './responseView';

export function Responses({ ctx, id }: { ctx: AdminCtx; id: string }) {
  const [table, setTable] = useState<Table | null>(null);
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [info, setInfo] = useState<SurveySummary | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [per, setPer] = usePerPage('responses', 25);
  /** The rating question whose low scores are showing, or '' for everyone. */
  const [lowOf, setLowOf] = useState('');

  useEffect(() => {
    const k = 'resp:' + id;
    const apply = (d: PageData) => {
      setTable(d.table || { headers: [], rows: [] });
      setSurvey(d.survey || null);
      setInfo(d.surveys?.find((s) => s.id === id) || null);
      if (d.surveys) ctx.setList(d.surveys);
    };
    const cached = pageCache.get(k);
    if (cached) apply(cached);
    ctx.call<PageData>('page', { id, parts: ['responses', 'survey', 'list'] })
      .then((d) => { pageCache.set(k, d); apply(d); })
      .catch((e) => { if (!cached) setError(e.message); });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Newest activity first.
  const all = useMemo(() => {
    if (!table) return [];
    const sum = summarizer(survey, table);
    const t = (s: string) => new Date(s).getTime() || 0;
    return table.rows.map((r) => ({ s: sum(r), text: r.join(' ').toLowerCase(), row: r }))
      .sort((a, b) => t(b.s.updated || b.s.submitted) - t(a.s.updated || a.s.submitted));
  }, [table, survey]);
  // Averages and low counts always cover every response, whatever is searched for or showing.
  const scores = useMemo(() => (table ? scoreLines(survey, table) : []), [table, survey]);

  if (!table) return <main className="admin-main">{error ? <div className="notice error">{error}</div> : <div className="skel card" />}</main>;
  const needle = q.trim().toLowerCase();
  const lowLine = scores.find((x) => x.field.id === lowOf);
  const lowRows = lowLine ? all.filter((r) => lowLine.isLow(r.row)) : all;
  const rows = needle ? lowRows.filter((r) => r.text.includes(needle)) : lowRows;
  const size = per || rows.length || 1;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const cur = Math.min(page, pages);
  const slice = rows.slice((cur - 1) * size, cur * size);
  const sheetLink = ctx.sheetUrl && info ? `${ctx.sheetUrl}#gid=${info.responsesGid}` : ctx.sheetUrl;

  return (
    <main className="admin-main">
      <div className="admin-head">
        <div>
          <h1>Responses</h1>
          <p className="hint">{info?.title || id}{info ? ` · ${table.rows.length} of ${info.recipients} recipients answered` : ''}</p>
        </div>
        <span className="spacer" />
        {sheetLink && <a className="btn outline" href={sheetLink} target="_blank" rel="noopener" title="Every answer, in the Sheet"><SheetIcon />All answers in the Sheet</a>}
      </div>
      {table.rows.length === 0 ? (
        <div className="empty-state"><strong>No responses yet</strong><span>Answers show up here as soon as someone submits.</span></div>
      ) : <>
        {scores.map((sc) => (
          <div className="score-line" key={sc.field.id}>
            {sc.stats.count === 0 ? <span>{sc.label}: No scores yet</span> : <>
              <span>{sc.label}: <strong>{sc.stats.text}</strong> average · {sc.stats.count} {sc.stats.count === 1 ? 'score' : 'scores'} ·</span>
              <CountFilters label={`Filter by low ${sc.label}`} value={lowOf === sc.field.id ? 'low' : ''}
                items={[{ value: 'low', n: sc.stats.low, label: 'low', hint: `Show only responses with a low score (${ratingLowAt(sc.field)} or lower)` }]}
                onChange={(v) => { setLowOf(v ? sc.field.id : ''); setPage(1); }} />
            </>}
          </div>
        ))}
        <ShowingLine from={rows.length ? (cur - 1) * size + 1 : 0} to={(cur - 1) * size + slice.length} total={rows.length} noun={['response', 'responses']}>
          <span className="spacer" />
          {table.rows.length > 5 && <input className="filter" type="search" placeholder="Search answers" aria-label="Search answers" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />}
          <PerPage value={per} onChange={(n) => { setPer(n); setPage(1); }} />
        </ShowingLine>
        <div className="resp-list">
          {slice.map((r, j) => <ResponseCard key={r.s.token || j} s={r.s} />)}
          {rows.length === 0 && <div className="empty-state inset"><strong>No matches</strong><span>{lowLine ? `No low ${lowLine.label} scores` : 'Nothing'}{needle ? `${lowLine ? ' match' : ' matches'} "${q}"` : lowLine ? '' : ' matches'}.</span></div>}
        </div>
        {pages > 1 && <Pagination page={cur} pages={pages} onPage={setPage} />}
      </>}
    </main>
  );
}
