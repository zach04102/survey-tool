import { useLayoutEffect, useRef, useState } from 'react';
import type { Field, Survey } from '../survey/types';
import { displayValue, inputFields, isLowScore, ratingStats, shortLabel, type RatingStats } from '../survey/core.js';
import { Chip, type Tone } from '../components/ui';

/**
 * The short view of a response, used by the Responses page cards and the Recipients hover card.
 * Which answers show comes from survey.responseView: field ids, or { label, fields } to join a few into one line
 * (e.g. Migration = month + weeks). Without it, every question shows. The Sheet export always has everything.
 */
export type ViewItem = string | { label: string; fields: string[] };
export interface Summary {
  token: string;
  org: string;
  submitted: string;
  updated: string;
  /** `tone` is set for a rating chip: warning when the score is low. */
  items: Array<{ label: string; value: string; kind: 'chip' | 'text' | 'long'; tone?: Tone }>;
}

export type Table = { headers: string[]; rows: string[][] };

export function summarizer(survey: Survey | null, table: Table) {
  const h = table.headers;
  const col = (name: string) => h.indexOf(name);
  const fields = survey ? (inputFields(survey) as Field[]) : [];
  const byId = new Map(fields.map((f) => [f.id, f]));
  const view: ViewItem[] = survey?.responseView?.length ? survey.responseView : fields.map((f) => f.id);
  const orgIdx = 3; // Submitted at | Updated at | Token | <org label> | questions…
  const items = view.map((v) => {
    const ids = typeof v === 'string' ? [v] : v.fields;
    const fs = ids.map((id) => byId.get(id)).filter(Boolean) as Field[];
    const label = typeof v === 'string' ? (fs[0] ? shortLabel(fs[0]) : v) : v.label;
    const kind: 'chip' | 'text' | 'long' = fs.length === 1 && (fs[0].type === 'tiles' || fs[0].type === 'radio' || fs[0].type === 'rating') ? 'chip'
      : fs.some((f) => f.type === 'textarea') ? 'long' : 'text';
    return { label, fs, idx: fs.map((f) => col(shortLabel(f))), kind };
  });
  return (r: string[]): Summary => ({
    token: r[col('Token')] || '',
    org: r[orgIdx] || '',
    submitted: r[col('Submitted at')] || '',
    updated: r[col('Updated at')] || '',
    items: items.map((it) => {
      let low = false;
      const parts = it.idx.map((i, k) => {
        const raw = i >= 0 ? String(r[i] || '').trim() : '';
        const f = it.fs[k];
        // The Sheet holds a rating as a number; it reads "2 out of 5" here.
        if (f?.type === 'rating') { low = low || isLowScore(f, raw); return displayValue(f, raw); }
        // The Sheet holds the option label; show its short form when the survey has one.
        const opt = f?.options?.find((o) => o.label === raw || o.value === raw);
        return opt?.short || raw;
      }).filter(Boolean);
      return { label: it.label, value: parts.join(' · '), kind: it.kind, ...(it.fs.length === 1 && it.fs[0].type === 'rating' ? { tone: (low ? 'warning' : 'info') as Tone } : {}) };
    }).filter((x) => x.value),
  });
}

/**
 * One entry per rating question: its numbers over every response in the table (not only the ones showing),
 * and a test for "this response's score is low". The math is ratingStats in core.js.
 */
export interface ScoreLine { field: Field; label: string; stats: RatingStats; isLow: (row: string[]) => boolean }
export function scoreLines(survey: Survey | null, table: Table): ScoreLine[] {
  if (!survey) return [];
  return (inputFields(survey) as Field[]).filter((f) => f.type === 'rating').map((f) => {
    const i = table.headers.indexOf(shortLabel(f));
    const at = (r: string[]) => (i >= 0 ? String(r[i] ?? '').trim() : '');
    return { field: f, label: shortLabel(f), stats: ratingStats(f, table.rows.map(at)), isLow: (r: string[]) => isLowScore(f, at(r)) };
  });
}

const day = (s: string) => {
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};

export function datesLine(s: Pick<Summary, 'submitted' | 'updated'>) {
  const sub = day(s.submitted), up = day(s.updated);
  return up && up !== sub ? `Submitted ${sub} · updated ${up}` : `Submitted ${sub}`;
}

/** One response as a card. `compact` is the hover version. */
export function ResponseCard({ s, compact }: { s: Summary; compact?: boolean }) {
  const short = s.items.filter((i) => i.kind !== 'long');
  const long = s.items.filter((i) => i.kind === 'long');
  return (
    <div className={'resp-card' + (compact ? ' compact' : '')}>
      <div className="resp-head">
        <strong>{s.org}</strong>
        <span className="hint">{datesLine(s)}</span>
      </div>
      {short.length > 0 && (
        <dl className="resp-facts">
          {short.map((i) => (
            <div key={i.label}><dt>{i.label}</dt><dd>{i.kind === 'chip' ? <Chip tone={i.tone || 'info'}>{i.value}</Chip> : i.value}</dd></div>
          ))}
        </dl>
      )}
      {long.map((i) => <div key={i.label} className="resp-long"><span className="resp-label">{i.label}</span><p>{i.value}</p></div>)}
    </div>
  );
}

/** Hover/focus card that floats over the page (fixed, so table scrolling doesn't clip it). */
export function Peek({ children, content, label }: { children: React.ReactNode; content: React.ReactNode; label: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = () => { window.clearTimeout(timer.current); setOpen(true); };
  const hide = () => { timer.current = window.setTimeout(() => setOpen(false), 120); };
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const a = ref.current.getBoundingClientRect();
    const w = box.current?.offsetWidth || 360, hgt = box.current?.offsetHeight || 200;
    let left = Math.min(Math.max(8, a.left + a.width / 2 - w / 2), window.innerWidth - w - 8);
    let top = a.bottom + 8;
    if (top + hgt > window.innerHeight - 8) top = Math.max(8, a.top - hgt - 8);
    setPos({ top, left });
  }, [open]);
  return (
    <span ref={ref} className="peek-anchor" tabIndex={0} aria-label={label} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}
      onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      {children}
      {open && (
        <div ref={box} className="peek" role="tooltip" style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }} onMouseEnter={show} onMouseLeave={hide}>
          {content}
        </div>
      )}
    </span>
  );
}

/** "Show 10 / 25 / 50 / All" — remembered per page. */
export function usePerPage(key: string, dflt: number) {
  const k = 'survey-perpage:' + key;
  const [n, setN] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(k);
      const v = Number(raw);
      return raw !== null && [0, 10, 25, 50].includes(v) ? v : dflt;
    } catch { return dflt; }
  });
  const set = (v: number) => { setN(v); try { localStorage.setItem(k, String(v)); } catch { /* private mode */ } };
  return [n, set] as const;
}

export function PerPage({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const items = [10, 25, 50, 0].map((n) => ({ value: String(n), label: n ? String(n) : 'All' }));
  return (
    <span className="perpage"><span className="hint">Show</span>
      <span className="chips">{items.map((it) => (
        <button key={it.value} type="button" className={'chip-btn' + (String(value) === it.value ? ' on' : '')} aria-pressed={String(value) === it.value}
          onClick={() => onChange(Number(it.value))}>{it.label}</button>
      ))}</span>
    </span>
  );
}
