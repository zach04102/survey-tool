/*
 * Shared controls from the yellow. admin design system (Figma "Branding Collaterals", 917:15029).
 * Each one follows the rule written beside it in the design system; see ui.css.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDate } from '../survey/core.js';

/* ---------- Status chip: color is severity, never category ---------- */

export type Tone = 'quiet' | 'success' | 'warning' | 'error' | 'info';
export function Chip({ tone = 'quiet', children, title }: { tone?: Tone; children: React.ReactNode; title?: string }) {
  return <span className={'chip ' + tone} title={title}>{children}</span>;
}

/* ---------- CountBadge: a number the user works down, never a state ---------- */

export function CountBadge({ n, onDark, label }: { n: number; onDark?: boolean; label?: string }) {
  if (!n) return null;
  return <span className={'count-badge' + (onDark ? ' on-dark' : '')} aria-label={label}>{n > 999 ? '999+' : n}</span>;
}

/* ---------- SectionLabel: the quiet eyebrow over a group of fields ---------- */

export function SectionLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={'section-label' + (className ? ' ' + className : '')}>{children}</div>;
}

/* ---------- Segmented control: the app's tab switcher ---------- */

export function Segmented<T extends string>({ items, value, onChange, label, solid }: {
  items: Array<{ value: T; label: React.ReactNode; disabled?: boolean; hint?: string }>;
  value: T; onChange: (v: T) => void; label: string; solid?: boolean;
}) {
  return (
    <div className={'segmented' + (solid ? ' solid' : '')} role="tablist" aria-label={label}>
      {items.map((it) => (
        <button key={it.value} type="button" role="tab" aria-selected={value === it.value} disabled={it.disabled}
          title={it.disabled ? it.hint : undefined} className={value === it.value ? 'on' : ''}
          onClick={() => !it.disabled && onChange(it.value)}>
          {it.disabled && <LockIcon />}{it.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- Toasts: always dark, in both themes ---------- */

type ToastMsg = { id: number; text: string; tone: 'success' | 'error' | 'info'; action?: { label: string; run: () => void } };
const listeners = new Set<(t: ToastMsg) => void>();
let toastId = 0;
export function toast(text: string, tone: ToastMsg['tone'] = 'success', action?: ToastMsg['action']) {
  const t = { id: ++toastId, text, tone, action };
  listeners.forEach((l) => l(t));
}

export function Toaster() {
  const [items, setItems] = useState<ToastMsg[]>([]);
  useEffect(() => {
    const on = (t: ToastMsg) => {
      setItems((xs) => [...xs.slice(-2), t]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== t.id)), t.tone === 'error' ? 7000 : 4000);
    };
    listeners.add(on);
    return () => { listeners.delete(on); };
  }, []);
  return (
    <div className="toaster" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={'toast ' + t.tone}>
          <span className="toast-icon" aria-hidden="true">{t.tone === 'success' ? <CheckIcon /> : t.tone === 'error' ? <AlertIcon /> : <InfoIcon />}</span>
          <span className="toast-text">{t.text}</span>
          {t.action && <button type="button" className="toast-action" onClick={() => { t.action!.run(); setItems((xs) => xs.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>}
          <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}>×</button>
        </div>
      ))}
    </div>
  );
}

/* ---------- CopyButton: inline copy for identifier values ---------- */

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { toast('Your browser blocked copying. Select the text and copy it instead.', 'error'); return false; }
}

export function CopyButton({ value, label = 'Copy', what, text }: { value: string; label?: string; what?: string; text?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={'copy-btn' + (done ? ' done' : '') + (text ? ' with-text' : '')} aria-label={what ? `${label} ${what}` : label} title={label}
      onClick={async () => { if (await copyText(value)) { setDone(true); setTimeout(() => setDone(false), 1400); } }}>
      {done ? <CheckIcon /> : <CopyIcon />}{text && <span>{done ? 'Copied' : text}</span>}
    </button>
  );
}

/* ---------- Row menu (⋯): secondary actions; a destructive action lives only here ---------- */

export type MenuItem = { label: string; onClick: () => void; danger?: boolean; disabled?: boolean; /** Shown on hover, e.g. why the item is disabled. */ title?: string };
export function RowMenu({ items, label = 'More actions' }: { items: MenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  // The menu is drawn on top of the page (not inside the row), so tables that scroll can't clip it.
  // It opens below the button, or above it when there isn't room, and lines up with the button's right edge.
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const b = box.current?.getBoundingClientRect(), m = menu.current;
      if (!b || !m) return;
      const h = m.offsetHeight, w = m.offsetWidth, gap = 4;
      const below = b.bottom + gap + h <= window.innerHeight - 8;
      const top = below ? b.bottom + gap : Math.max(8, b.top - gap - h);
      const left = Math.min(Math.max(8, b.right - w), window.innerWidth - w - 8);
      setPos({ top, left });
    };
    place();
    const close = () => setOpen(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !menu.current?.contains(t)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  useEffect(() => { if (pos) menu.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not(:disabled)')?.focus(); }, [pos]);

  const safe = items.filter((i) => !i.danger), danger = items.filter((i) => i.danger);
  const item = (i: MenuItem) => (
    <button key={i.label} type="button" role="menuitem" className={i.danger ? 'danger' : ''} disabled={i.disabled} title={i.title}
      onClick={() => { setOpen(false); box.current?.querySelector('button')?.focus(); i.onClick(); }}>{i.label}</button>
  );
  return (
    <span className="row-menu" ref={box} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="icon-btn ghost" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(!open)}><DotsIcon /></button>
      {open && createPortal(
        <div className="menu floating" role="menu" id={id} ref={menu} onClick={(e) => e.stopPropagation()}
          style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}>
          {safe.map(item)}
          {safe.length > 0 && danger.length > 0 && <hr />}
          {danger.map(item)}
        </div>,
        document.body,
      )}
    </span>
  );
}

/* ---------- Dialog (used for discard and delete confirmations) ---------- */

export function Dialog({ title, children, actions, onClose }: { title: string; children?: React.ReactNode; actions: React.ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Focus is set once, when the window opens: on a field marked data-autofocus, or else the first button.
  // (onClose is kept in a ref so typing in a field, which redraws the window, never moves the focus.)
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', esc);
    (ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current?.querySelector<HTMLButtonElement>('.actions button'))?.focus();
    return () => document.removeEventListener('keydown', esc);
  }, []);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="card modal dialog" role="alertdialog" aria-modal="true" aria-label={title} ref={ref} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <div className="actions">{actions}</div>
      </div>
    </div>
  );
}

/** Ask before a destructive step. Resolves true when confirmed. */
export function useConfirm() {
  const [req, setReq] = useState<{ title: string; text?: string; ok: string; resolve: (v: boolean) => void } | null>(null);
  const ask = (title: string, text: string | undefined, ok = 'Delete') => new Promise<boolean>((resolve) => setReq({ title, text, ok, resolve }));
  const close = (v: boolean) => { req?.resolve(v); setReq(null); };
  const node = req ? (
    <Dialog title={req.title} onClose={() => close(false)} actions={<>
      <button type="button" className="btn outline" onClick={() => close(false)}>Cancel</button>
      <button type="button" className="btn danger" onClick={() => close(true)}>{req.ok}</button>
    </>}>{req.text && <p className="hint">{req.text}</p>}</Dialog>
  ) : null;
  return { ask, node };
}

/* ---------- Pagination: active page is a solid chip; more than 5 pages condense ---------- */

export function pageWindow(page: number, pages: number): Array<number | '…'> {
  if (pages <= 5) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: Array<number | '…'> = [1];
  const lo = Math.max(2, page - 1), hi = Math.min(pages - 1, page + 1);
  if (lo > 2) out.push('…');
  for (let p = lo; p <= hi; p++) out.push(p);
  if (hi < pages - 1) out.push('…');
  out.push(pages);
  return out;
}

export function Pagination({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav className="pagination" aria-label="Pages">
      <button type="button" className="pg" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page"><ChevronIcon dir="left" /></button>
      {pageWindow(page, pages).map((p, i) => p === '…'
        ? <span key={'g' + i} className="pg gap">…</span>
        : <button key={p} type="button" className={'pg' + (p === page ? ' on' : '')} aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)}>{p}</button>)}
      <button type="button" className="pg" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Next page"><ChevronIcon dir="right" /></button>
    </nav>
  );
}

/** "Showing 1 to 20 of 45 responses", always above a list. */
export function ShowingLine({ from, to, total, noun, children }: { from: number; to: number; total: number; noun: [string, string]; children?: React.ReactNode }) {
  const word = total === 1 ? noun[0] : noun[1];
  return (
    <div className="showing">
      <span>{total === 0 ? `No ${noun[1]}` : to - from + 1 === total ? `Showing ${total} ${word}` : `Showing ${from} to ${to} of ${total} ${word}`}</span>
      {children}
    </div>
  );
}

/* ---------- CountFilters: a summary line whose numbers filter the list below; click again to clear ---------- */

export function CountFilters<T extends string>({ items, value, onChange, label }: {
  /** `chip` items sit after the line as their own pill, for a filter that isn't one of the running counts. */
  items: Array<{ value: T; n: number; label: string; chip?: boolean; hint?: string }>;
  value: T | ''; onChange: (v: T | '') => void; label: string;
}) {
  const btn = (it: (typeof items)[number]) => (
    <button key={it.value} type="button" className={(it.chip ? 'chip-btn' : 'count-filter') + (value === it.value ? ' on' : '')}
      aria-pressed={value === it.value} title={it.hint} onClick={() => onChange(value === it.value ? '' : it.value)}>
      <strong>{it.n}</strong> {it.label}
    </button>
  );
  const line = items.filter((i) => !i.chip), chips = items.filter((i) => i.chip);
  return (
    <div className="count-filters" role="group" aria-label={label}>
      <span className="count-line">
        {line.map((it, i) => <span key={it.value}>{i > 0 && <span className="dot" aria-hidden="true"> · </span>}{btn(it)}</span>)}
      </span>
      {chips.map(btn)}
      {value && <button type="button" className="linkbtn small" onClick={() => onChange('')}>Show everyone</button>}
    </div>
  );
}

/* ---------- DatePicker: the app-wide date control (never a native date input) ---------- */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n: number) => String(n).padStart(2, '0');
const toIso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parseIso = (s: string | undefined) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; };
const todayIso = () => { const t = new Date(); return toIso(t.getFullYear(), t.getMonth(), t.getDate()); };

export function DatePicker({ id, value, onChange, min, max, placeholder = 'Pick a date', invalid, describedBy, onClose, buttonRef }: {
  id?: string; value: string; onChange: (iso: string) => void; min?: string; max?: string; placeholder?: string;
  invalid?: boolean; describedBy?: string; onClose?: () => void; buttonRef?: (el: HTMLButtonElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const sel = parseIso(value);
  const start = sel || parseIso(min && todayIso() < min ? min : max && todayIso() > max ? max : todayIso())!;
  const [view, setView] = useState({ y: start.y, m: start.m });
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const popId = useId();

  const minY = parseIso(min)?.y ?? new Date().getFullYear() - 90;
  const maxY = parseIso(max)?.y ?? new Date().getFullYear() + 10;
  const years: number[] = []; for (let y = maxY; y >= minY; y--) years.push(y);

  const close = (refocus = true) => { setOpen(false); if (refocus) trigger.current?.focus(); onClose?.(); };
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) { setOpen(false); onClose?.(); } };
    document.addEventListener('mousedown', out);
    box.current?.querySelector<HTMLButtonElement>('.dp-day.sel, .dp-day.today, .dp-day:not(:disabled)')?.focus();
    return () => document.removeEventListener('mousedown', out);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const first = new Date(view.y, view.m, 1).getDay();
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells: Array<number | null> = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const shift = (d: number) => { const t = new Date(view.y, view.m + d, 1); setView({ y: t.getFullYear(), m: t.getMonth() }); };
  const out = (iso: string) => (min && iso < min) || (max && iso > max);
  const today = todayIso();

  const onGridKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const day = Number(t.dataset.day);
    if (!day) return;
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[e.key];
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (!step) return;
    e.preventDefault();
    const nd = new Date(view.y, view.m, day + step);
    if (nd.getMonth() !== view.m) setView({ y: nd.getFullYear(), m: nd.getMonth() });
    requestAnimationFrame(() => box.current?.querySelector<HTMLButtonElement>(`.dp-day[data-day="${nd.getDate()}"]`)?.focus());
  };

  return (
    <div className="dp" ref={box}>
      <button type="button" id={id} className={'dp-trigger' + (invalid ? ' bad' : '') + (value ? '' : ' empty')}
        ref={(el) => { trigger.current = el; buttonRef?.(el); }}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={popId} aria-invalid={invalid || undefined} aria-describedby={describedBy}
        onClick={() => { if (!open) { const s = parseIso(value) || start; setView({ y: s.y, m: s.m }); } setOpen(!open); }}>
        <span>{value ? formatDate(value) : placeholder}</span>
        <CalendarIcon />
      </button>
      {open && (
        <div className="dp-pop" role="dialog" aria-label="Choose a date" id={popId} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
          <div className="dp-head">
            <button type="button" className="icon-btn ghost" aria-label="Previous month" onClick={() => shift(-1)}><ChevronIcon dir="left" /></button>
            <select aria-label="Month" value={view.m} onChange={(e) => setView({ ...view, m: +e.target.value })}>
              {MONTHS.map((mn, i) => <option key={mn} value={i}>{mn}</option>)}
            </select>
            <select aria-label="Year" value={view.y} onChange={(e) => setView({ ...view, y: +e.target.value })}>
              {!years.includes(view.y) && <option value={view.y}>{view.y}</option>}
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <button type="button" className="icon-btn ghost" aria-label="Next month" onClick={() => shift(1)}><ChevronIcon dir="right" /></button>
          </div>
          <div className="dp-grid" role="grid" onKeyDown={onGridKey}>
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <span key={d} className="dp-dow" role="columnheader">{d}</span>)}
            {cells.map((d, i) => {
              if (!d) return <span key={'x' + i} />;
              const iso = toIso(view.y, view.m, d);
              return (
                <button key={iso} type="button" data-day={d} role="gridcell" aria-selected={iso === value}
                  className={'dp-day' + (iso === value ? ' sel' : '') + (iso === today ? ' today' : '')}
                  disabled={!!out(iso)} tabIndex={iso === value || (!value && iso === today) ? 0 : -1}
                  aria-label={formatDate(iso)}
                  onClick={() => { onChange(iso); close(); }}>{d}</button>
              );
            })}
          </div>
          <div className="dp-foot">
            <button type="button" className="linkbtn small" disabled={!!out(today)} onClick={() => { onChange(today); close(); }}>Today</button>
            <span className="spacer" />
            {value && <button type="button" className="linkbtn small" onClick={() => { onChange(''); close(); }}>Clear</button>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Icons (16px, 1.75 stroke, currentColor) ---------- */

const Svg = ({ children, size = 16 }: { children: React.ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const CheckIcon = () => <Svg><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>;
export const AlertIcon = () => <Svg><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5M12 16.2v.3" /></Svg>;
export const InfoIcon = () => <Svg><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.8v.3" /></Svg>;
export const CopyIcon = () => <Svg><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" /></Svg>;
export const DotsIcon = () => <Svg><circle cx="6" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18" cy="12" r="1.2" fill="currentColor" /></Svg>;
export const CalendarIcon = () => <Svg><rect x="4" y="5.5" width="16" height="14" rx="2" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></Svg>;
export const LockIcon = () => <Svg size={14}><rect x="5.5" y="10.5" width="13" height="9" rx="2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></Svg>;
export const ChevronIcon = ({ dir }: { dir: 'left' | 'right' | 'up' | 'down' }) => (
  <Svg><path d={{ left: 'M14.5 6l-6 6 6 6', right: 'M9.5 6l6 6-6 6', up: 'M6 14.5l6-6 6 6', down: 'M6 9.5l6 6 6-6' }[dir]} /></Svg>
);
export const CloseIcon = () => <Svg><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></Svg>;
export const PlusIcon = () => <Svg><path d="M12 5v14M5 12h14" /></Svg>;
export const SunIcon = () => <Svg><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></Svg>;
export const MoonIcon = () => <Svg><path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" /></Svg>;
export const ListIcon = () => <Svg><path d="M9 6.5h10.5M9 12h10.5M9 17.5h10.5M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" /></Svg>;
export const EditIcon = () => <Svg><path d="M4.5 19.5h4l10-10a2.8 2.8 0 0 0-4-4l-10 10z" /><path d="M13 7l4 4" /></Svg>;
export const PeopleIcon = () => <Svg><circle cx="9" cy="8.5" r="3.5" /><path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" /><path d="M15.5 5.2a3.5 3.5 0 0 1 0 6.6M18 14.8c1.6.7 2.7 2.4 3 4.7" /></Svg>;
export const InboxIcon = () => <Svg><path d="M3.5 13.5l2.5-8h12l2.5 8v5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" /><path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5" /></Svg>;
export const SheetIcon = () => <Svg><rect x="4.5" y="3.5" width="15" height="17" rx="2" /><path d="M4.5 9h15M4.5 14.5h15M10 9v11.5" /></Svg>;
export const SignOutIcon = () => <Svg><path d="M14.5 4.5h3a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-3" /><path d="M10 16l-4-4 4-4M6 12h9.5" /></Svg>;
