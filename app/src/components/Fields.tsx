import { useEffect, useRef, useState } from 'react';
import { DatePicker } from './ui';
import type { Answers, Field } from '../survey/types';
import { RATING_VALUES, yearFor } from '../survey/core.js';
import { ICONS } from '../survey/icons';

export interface FieldProps {
  field: Field;
  value: Answers[string] | undefined;
  error?: string;
  /** Bumped each time the field should shake (a failed submit). */
  shake?: number;
  onChange: (id: string, value: Answers[string]) => void;
  onBlurCheck: (field: Field, movingToSubmit: boolean) => void;
  register: (id: string, el: HTMLElement | null) => void;
}

const str = (v: Answers[string] | undefined) => (typeof v === 'string' ? v : '');
const list = (v: Answers[string] | undefined) => (Array.isArray(v) ? v : []);

/** True for one frame after `trigger` changes, so a CSS animation can replay. */
function useReplay(trigger: number | undefined) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!trigger) return;
    setOn(false);
    const t = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(t);
  }, [trigger]);
  return on;
}

export function FieldView(p: FieldProps) {
  const { field, value, error, onChange, register } = p;
  const shaking = useReplay(p.shake);
  const cls = (base: string) => [base, error ? 'invalid' : '', error && shaking ? 'shake' : ''].filter(Boolean).join(' ');
  const legendCls = 'q' + (field.required ? ' req' : '');
  const msg = error ? <p className="field-msg" id={`${field.id}-msg`}>{error}</p> : null;
  const opts = field.options || [];

  switch (field.type) {
    case 'note':
      return <p className="hint note">{field.label}</p>;

    case 'link':
      return field.url ? (
        <div className="field"><a className="btn secondary" href={field.url} target="_blank" rel="noopener">{field.label}</a></div>
      ) : null;

    case 'date':
      return (
        <div className={cls('field')}>
          <label className={legendCls} htmlFor={field.id}>{field.label}</label>
          {field.hint && <p className="hint">{field.hint}</p>}
          <DatePicker id={field.id} value={str(value)} onChange={(v) => onChange(field.id, v)} invalid={!!error}
            describedBy={error ? `${field.id}-msg` : undefined} buttonRef={(el) => register(field.id, el)}
            onClose={() => p.onBlurCheck(field, false)} />
          {msg}
        </div>
      );

    case 'text': case 'email': case 'tel': case 'textarea': {
      const v = str(value);
      const common = {
        id: field.id, name: field.id, value: v, maxLength: field.maxLength || undefined,
        autoComplete: field.type === 'email' ? 'email' : field.type === 'tel' ? 'tel' : field.prefill === 'name' ? 'name' : undefined,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': error ? `${field.id}-msg` : undefined,
        ref: (el: HTMLInputElement | HTMLTextAreaElement | null) => register(field.id, el),
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(field.id, e.target.value),
        onBlur: (e: React.FocusEvent) => p.onBlurCheck(field, (e.relatedTarget as HTMLElement | null)?.id === 'submit'),
      };
      const left = field.maxLength ? field.maxLength - v.length : Infinity;
      return (
        <div className={cls('field')}>
          <label className={legendCls} htmlFor={field.id}>{field.label}</label>
          {field.hint && <p className="hint">{field.hint}</p>}
          {field.type === 'textarea' ? <textarea {...common} /> : <input type={field.type as 'text' | 'email' | 'tel'} {...common} required={field.required} />}
          {field.type === 'textarea' && left <= 200 && <div className="counter">{left} characters left</div>}
          {msg}
        </div>
      );
    }

    case 'checkboxes': case 'radio': {
      const multi = field.type === 'checkboxes';
      const selected = multi ? list(value) : [str(value)];
      return (
        <fieldset className={cls('field')} ref={(el) => register(field.id, el)}>
          <legend className={legendCls}>{field.label}</legend>
          {field.hint && <p className="hint">{field.hint}</p>}
          <div className="choices cols">
            {opts.map((o) => (
              <label className="choice" key={o.value}>
                <input type={multi ? 'checkbox' : 'radio'} name={field.id} value={o.value}
                  checked={selected.includes(o.value)}
                  onChange={(e) => onChange(field.id, multi
                    ? (e.target.checked ? [...list(value), o.value] : list(value).filter((x) => x !== o.value))
                    : o.value)} />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
          {msg}
        </fieldset>
      );
    }

    case 'tiles':
      return (
        <fieldset className={cls('field')} ref={(el) => register(field.id, el)}>
          <legend className={legendCls}>{field.label}</legend>
          {field.hint && <p className="hint">{field.hint}</p>}
          <div className="choices">
            {opts.map((o) => (
              <label className="choice big" key={o.value}>
                <input type="radio" name={field.id} value={o.value}
                  checked={str(value) === o.value} onChange={() => onChange(field.id, o.value)} />
                {o.icon && ICONS[o.icon] && <span className="icon" aria-hidden="true">{ICONS[o.icon].svg}</span>}
                <span><strong>{o.label}</strong>{o.description && <span className="hint">{o.description}</span>}</span>
              </label>
            ))}
          </div>
          {msg}
        </fieldset>
      );

    case 'rating': {
      // Five radio inputs in one fieldset: arrow keys move between them and a screen reader says "2 out of 5".
      const ends: Record<string, string | undefined> = { '1': field.minLabel?.trim(), '5': field.maxLabel?.trim() };
      return (
        <fieldset className={cls('field')} ref={(el) => register(field.id, el)}>
          <legend className={legendCls}>{field.label}</legend>
          {field.hint && <p className="hint">{field.hint}</p>}
          <div className="choices rating">
            {RATING_VALUES.map((n) => (
              <label className="choice rate" key={n}>
                <input type="radio" name={field.id} value={n} checked={str(value) === n} onChange={() => onChange(field.id, n)}
                  aria-label={`${n} out of 5${ends[n] ? `, ${ends[n]}` : ''}`} aria-describedby={error ? `${field.id}-msg` : undefined} />
                <span aria-hidden="true">{n}</span>
              </label>
            ))}
          </div>
          {(ends['1'] || ends['5']) && <div className="rating-ends" aria-hidden="true"><span>{ends['1']}</span><span>{ends['5']}</span></div>}
          {msg}
        </fieldset>
      );
    }

    case 'months':
      return (
        <fieldset className={cls('field')} ref={(el) => register(field.id, el)}>
          <legend className={legendCls}>{field.label}</legend>
          {field.hint && <p className="hint">{field.hint}</p>}
          <div className="choices cols months">
            {opts.map((o) => {
              const y = yearFor(o.value);
              return (
                <label className="choice month" key={o.value} aria-label={y ? `${o.label} ${y}` : o.label}>
                  <input type="radio" name={field.id} value={o.value}
                    checked={str(value) === o.value} onChange={() => onChange(field.id, o.value)} />
                  <span className="cal-top" />
                  <span className="mon">{y ? o.label.slice(0, 3) : o.label}</span>
                  {y && <span className="yr">{y}</span>}
                </label>
              );
            })}
          </div>
          {msg}
        </fieldset>
      );
  }
  return null;
}

/** Content that slides open and closed. Closed content is skipped by keyboard and screen readers. */
export function Collapsible({ open, children }: { open: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current) ref.current.inert = !open; }, [open]);
  return (
    <div className={'collapsible' + (open ? '' : ' closed')} ref={ref}>
      <div className="inner">{children}</div>
    </div>
  );
}
