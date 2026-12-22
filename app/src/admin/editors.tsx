import { useState } from 'react';
import type { Cond, CondOp, Field, FieldType, Option, Rule, Section, Survey, Variants } from '../survey/types';
import { fieldChoices, inputFields, isInput, ratingLowAt, shortLabel } from '../survey/core.js';
import { ICONS } from '../survey/icons';
import { fieldId, newField, ratingFollowUp } from './templates';
import { ChevronIcon, PlusIcon, RowMenu, useConfirm } from '../components/ui';

export const TYPE_LABELS: Record<FieldType, string> = {
  text: 'Short text', email: 'Email', tel: 'Phone', date: 'Date', textarea: 'Paragraph',
  checkboxes: 'Checkboxes', radio: 'Multiple choice', tiles: 'Choice tiles', months: 'Month picker', rating: 'Rating (1 to 5)',
  note: 'Help text', link: 'Link button',
};
const OP_LABELS: Record<CondOp, string> = {
  is: 'is', isNot: 'is not', includes: 'includes', notIncludes: 'doesn\'t include',
  startsWith: 'starts with', answered: 'is answered', empty: 'is empty',
};
const HAS_OPTIONS: FieldType[] = ['checkboxes', 'radio', 'tiles', 'months'];

function move<T>(arr: T[], i: number, d: number): T[] {
  const j = i + d;
  if (j < 0 || j >= arr.length) return arr;
  const out = arr.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/* ---------- Small inputs ---------- */

export function TextIn({ label, value, onChange, hint, multiline, placeholder, mono }: {
  label: string; value: string | undefined; onChange: (v: string) => void; hint?: string; multiline?: boolean; placeholder?: string; mono?: boolean;
}) {
  return (
    <label className="ed-field">
      <span className="ed-label">{label}</span>
      {multiline
        ? <textarea value={value || ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} rows={4} className={mono ? 'mono' : ''} />
        : <input value={value || ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={mono ? 'mono' : ''} />}
      {hint && <span className="ed-hint">{hint}</span>}
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean | undefined; onChange: (v: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
}

function IconButton({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return <button type="button" className={'icon-btn' + (danger ? ' danger' : '')} title={label} aria-label={label} onClick={onClick} disabled={disabled}>{children}</button>;
}
export const Up = (p: { onClick: () => void; disabled?: boolean }) => <IconButton label="Move up" {...p}><ChevronIcon dir="up" /></IconButton>;
export const Down = (p: { onClick: () => void; disabled?: boolean }) => <IconButton label="Move down" {...p}><ChevronIcon dir="down" /></IconButton>;
export const Remove = (p: { onClick: () => void; label?: string }) => <IconButton label={p.label || 'Delete'} danger onClick={p.onClick}>✕</IconButton>;

/* ---------- Show-if rules ---------- */

/** Fields a rule can look at: inputs placed before `beforeId` (or all, if not given). */
function ruleFields(survey: Survey, beforeId?: string): Field[] {
  const all = inputFields(survey);
  if (!beforeId) return all;
  const out: Field[] = [];
  for (const s of survey.sections) for (const f of s.fields) {
    if (f.id === beforeId) return out;
    if (isInput(f)) out.push(f);
  }
  return out;
}

export function RuleEditor({ survey, rule, onChange, beforeId, label = 'Show only if', emptyText = 'Always shown' }: {
  survey: Survey; rule: Rule | undefined; onChange: (r: Rule | undefined) => void; beforeId?: string; label?: string; emptyText?: string;
}) {
  const fields = ruleFields(survey, beforeId);
  const conds = rule?.conds || [];
  const set = (c: Cond[], match = rule?.match || 'all') => onChange(c.length ? { match, conds: c } : undefined);
  // A rating has no stored options; fieldChoices gives its 1 to 5.
  const firstCond = (f: Field | undefined): Pick<Cond, 'op' | 'value'> => {
    const ch = f ? fieldChoices(f) : [];
    return { op: f?.type === 'checkboxes' ? 'includes' : f?.type === 'rating' ? 'answered' : ch.length ? 'is' : 'answered', value: f?.type === 'rating' ? '' : ch[0]?.value || '' };
  };
  const add = () => { const f = fields[fields.length - 1]; if (f) set([...conds, { field: f.id, ...firstCond(f), ...(f.type === 'checkboxes' ? { op: 'is' as CondOp } : {}) }]); };

  return (
    <div className="rule">
      <div className="rule-head">
        <span className="ed-label">{label}</span>
        {conds.length > 1 && (
          <select value={rule?.match || 'all'} onChange={(e) => set(conds, e.target.value as Rule['match'])}>
            <option value="all">all of these are true</option>
            <option value="any">any of these is true</option>
          </select>
        )}
      </div>
      {conds.length === 0 && <p className="ed-hint">{emptyText}</p>}
      {conds.map((c, i) => {
        const f = fields.find((x) => x.id === c.field) || inputFields(survey).find((x) => x.id === c.field);
        const needsValue = c.op !== 'answered' && c.op !== 'empty';
        const choices = f ? fieldChoices(f) : [];
        const ops: CondOp[] = f?.type === 'checkboxes' ? ['includes', 'notIncludes', 'answered', 'empty']
          : choices.length ? ['is', 'isNot', 'answered', 'empty'] : ['is', 'isNot', 'startsWith', 'answered', 'empty'];
        const upd = (patch: Partial<Cond>) => set(conds.map((x, j) => (j === i ? { ...x, ...patch } : x)));
        return (
          <div className="rule-row" key={i}>
            <select value={c.field} onChange={(e) => {
              const nf = inputFields(survey).find((x) => x.id === e.target.value);
              upd({ field: e.target.value, ...firstCond(nf) });
            }}>
              {!f && <option value={c.field}>(missing question)</option>}
              {fields.map((x) => <option key={x.id} value={x.id}>{x.short || x.label}</option>)}
            </select>
            <select value={c.op} onChange={(e) => {
              const op = e.target.value as CondOp;
              // Switching a rating rule to "is" needs a real score to start from.
              upd({ op, ...(choices.length && op !== 'answered' && op !== 'empty' && !choices.some((o) => o.value === c.value) ? { value: choices[0].value } : {}) });
            }}>
              {ops.map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}
            </select>
            {needsValue && (choices.length
              ? <select value={c.value || ''} onChange={(e) => upd({ value: e.target.value })} aria-label="Value">
                  {choices.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              : <input value={c.value || ''} onChange={(e) => upd({ value: e.target.value })} placeholder="value" />)}
            <Remove onClick={() => set(conds.filter((_, j) => j !== i))} label="Remove condition" />
          </div>
        );
      })}
      {fields.length > 0
        ? <button type="button" className="linkbtn small" onClick={add}>+ Add condition</button>
        : <p className="ed-hint">Add a question above this one to base a rule on.</p>}
    </div>
  );
}

/* ---------- Text that changes with the answers ---------- */

export function VariantsEditor({ survey, label, value, onChange, hint }: {
  survey: Survey; label: string; value: Variants; onChange: (v: Variants) => void; hint?: string;
}) {
  const vs = value.variants || [];
  return (
    <div className="variants">
      {vs.map((v, i) => (
        <div className="variant" key={i}>
          <RuleEditor survey={survey} rule={v.when} label={`${label}: when`} emptyText="Add a condition, or this version is used for everyone."
            onChange={(r) => onChange({ ...value, variants: vs.map((x, j) => (j === i ? { ...x, when: r || { match: 'all', conds: [] } } : x)) })} />
          <TextIn label="Text" multiline value={v.text} onChange={(t) => onChange({ ...value, variants: vs.map((x, j) => (j === i ? { ...x, text: t } : x)) })} />
          <button type="button" className="linkbtn small danger" onClick={() => onChange({ ...value, variants: vs.filter((_, j) => j !== i) })}>Remove this version</button>
        </div>
      ))}
      <TextIn label={vs.length ? `${label}: everyone else` : label} multiline value={value.default} hint={hint}
        onChange={(t) => onChange({ ...value, default: t })} />
      <button type="button" className="linkbtn small" onClick={() => onChange({ ...value, variants: [...vs, { when: { match: 'all', conds: [] }, text: value.default }] })}>
        + Add a version for certain answers
      </button>
    </div>
  );
}

/* ---------- Choices ---------- */

function OptionsEditor({ field, onChange }: { field: Field; onChange: (opts: Option[]) => void }) {
  const opts = field.options || [];
  if (field.type !== 'tiles') {
    // One choice per line; the stored value is the text itself.
    return (
      <TextIn label="Choices (one per line)" multiline value={opts.map((o) => o.label).join('\n')}
        hint={field.type === 'months' ? 'Month names, like February. The year is added on the page.' : 'Renaming a choice keeps old answers under the old wording.'}
        onChange={(t) => onChange(t.split('\n').map((l) => l.trim()).filter((l, i, a) => l && a.indexOf(l) === i).map((l) => ({ value: l, label: l })))} />
    );
  }
  const upd = (i: number, patch: Partial<Option>) => onChange(opts.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  return (
    <div className="ed-field">
      <span className="ed-label">Choices</span>
      {opts.map((o, i) => (
        <div className="tile-opt" key={i}>
          <div className="tile-opt-row">
            <select value={o.icon || ''} onChange={(e) => upd(i, { icon: e.target.value })} aria-label="Icon">
              <option value="">No icon</option>
              {Object.entries(ICONS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <input value={o.label} onChange={(e) => upd(i, { label: e.target.value })} placeholder="Title" aria-label="Title" />
            <Up onClick={() => onChange(move(opts, i, -1))} disabled={i === 0} />
            <Down onClick={() => onChange(move(opts, i, 1))} disabled={i === opts.length - 1} />
            <Remove onClick={() => onChange(opts.filter((_, j) => j !== i))} label="Remove choice" />
          </div>
          <textarea rows={2} value={o.description || ''} onChange={(e) => upd(i, { description: e.target.value })} placeholder="Description" aria-label="Description" />
          <input value={o.short || ''} onChange={(e) => upd(i, { short: e.target.value || undefined })} placeholder="Short name for admin screens (optional)" aria-label="Short name" />
          <span className="ed-hint">Saved as <code>{o.value}</code>{o.short ? <>. Shows as "{o.short}" on the Responses page.</> : null}</span>
        </div>
      ))}
      <button type="button" className="linkbtn small" onClick={() => {
        const taken = new Set(opts.map((o) => o.value));
        let v = 'choice' + (opts.length + 1); for (let n = opts.length + 2; taken.has(v); n++) v = 'choice' + n;
        onChange([...opts, { value: v, label: 'New choice', description: '' }]);
      }}>+ Add choice</button>
    </div>
  );
}

/* ---------- One question ---------- */

export function FieldEditor({ survey, field, onChange, takenIds, locked }: {
  survey: Survey; field: Field; onChange: (f: Field) => void; takenIds: Set<string>; locked: boolean;
}) {
  const [advanced, setAdvanced] = useState(false);
  const set = (patch: Partial<Field>) => onChange({ ...field, ...patch });
  const input = isInput(field);
  const textLike = ['text', 'email', 'tel', 'textarea'].includes(field.type);

  return (
    <div className="field-editor">
      <div className="ed-grid">
        <label className="ed-field">
          <span className="ed-label">Type</span>
          <select value={field.type} onChange={(e) => {
            const t = e.target.value as FieldType;
            const fresh = newField(t, takenIds);
            onChange({ ...field, type: t, options: HAS_OPTIONS.includes(t) ? (field.options?.length && HAS_OPTIONS.includes(field.type) && (t === 'tiles') === (field.type === 'tiles') ? field.options : fresh.options) : undefined,
              url: t === 'link' ? (field.url || fresh.url) : undefined,
              ...(t === 'rating' ? {} : { minLabel: undefined, maxLabel: undefined, lowAt: undefined }) });
          }}>
            {(Object.keys(TYPE_LABELS) as FieldType[]).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
          </select>
        </label>
        {input && <Check label="Required" checked={field.required} onChange={(v) => set({ required: v })} />}
      </div>

      <TextIn label={field.type === 'note' ? 'Text' : field.type === 'link' ? 'Button text' : 'Question'} value={field.label}
        multiline={field.type === 'note'} onChange={(v) => set({ label: v })} />
      {field.type === 'link' && <TextIn label="Link address" value={field.url} onChange={(v) => set({ url: v })} placeholder="https://" />}
      {input && <TextIn label="Help text under the question" value={field.hint} onChange={(v) => set({ hint: v })} />}
      {HAS_OPTIONS.includes(field.type) && <OptionsEditor field={field} onChange={(o) => set({ options: o })} />}
      {field.type === 'rating' && (
        <>
          <div className="ed-grid two">
            <TextIn label="Words under the 1" value={field.minLabel} placeholder="Not happy" onChange={(v) => set({ minLabel: v || undefined })} />
            <TextIn label="Words under the 5" value={field.maxLabel} placeholder="Very happy" onChange={(v) => set({ maxLabel: v || undefined })} />
          </div>
          <label className="ed-field"><span className="ed-label">Counts as low</span>
            <select value={ratingLowAt(field)} onChange={(e) => set({ lowAt: +e.target.value })}>
              <option value={1}>1</option><option value={2}>2 or lower</option><option value={3}>3 or lower</option><option value={4}>4 or lower</option>
            </select>
            <span className="ed-hint">The score is always 1 to 5. Low scores are counted on the Responses page.</span>
          </label>
        </>
      )}

      <RuleEditor survey={survey} rule={field.showIf} beforeId={field.id} onChange={(r) => set({ showIf: r })} />

      {input && (
        <>
          <button type="button" className="linkbtn small" onClick={() => setAdvanced(!advanced)}>{advanced ? 'Hide' : 'More'} settings</button>
          {advanced && (
            <div className="advanced">
              <TextIn label="Short label" value={field.short} placeholder={field.label}
                hint="Used for the Sheet column, the summary and emails. Changing it later starts a new column." onChange={(v) => set({ short: v })} />
              {field.required && <TextIn label="Message when it's missing" value={field.requiredMessage} placeholder={field.type === 'rating' ? 'Please pick a score.' : 'Please fill this in.'} onChange={(v) => set({ requiredMessage: v })} />}
              {textLike && (
                <label className="ed-field"><span className="ed-label">Character limit</span>
                  <input type="number" min={1} max={5000} value={field.maxLength || ''} onChange={(e) => set({ maxLength: e.target.value ? Math.max(1, +e.target.value) : undefined })} /></label>
              )}
              {['text', 'email', 'tel'].includes(field.type) && (
                <label className="ed-field"><span className="ed-label">Fill in from the recipient list</span>
                  <select value={field.prefill || ''} onChange={(e) => set({ prefill: e.target.value as Field['prefill'] })}>
                    <option value="">Nothing</option><option value="name">Their name</option><option value="email">Their email</option><option value="organization">Their organization</option>
                  </select></label>
              )}
              <label className="ed-field">
                <span className="ed-label">Id</span>
                <input className="mono" value={field.id} disabled={locked}
                  onChange={(e) => { const v = e.target.value.replace(/[^A-Za-z0-9_]/g, ''); if (v && !takenIds.has(v)) set({ id: v }); }} />
                <span className="ed-hint">{locked ? 'Locked because this survey has saved answers. Use {' + field.id + '} in text and emails.' : 'Use {' + field.id + '} in text and emails to show this answer.'}</span>
              </label>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ---------- One section with its questions ---------- */

export function SectionEditor({ survey, section, onChange, onMove, onRemove, first, last, locked, openField, setOpenField }: {
  survey: Survey; section: Section; onChange: (s: Section) => void; onMove: (d: number) => void; onRemove: () => void;
  first: boolean; last: boolean; locked: Set<string>; openField: string; setOpenField: (id: string) => void;
}) {
  const [showSettings, setShowSettings] = useState(false);
  const [adding, setAdding] = useState(false);
  const confirmDel = useConfirm();
  const taken = new Set(survey.sections.flatMap((s) => s.fields.map((f) => f.id)));
  const setFields = (fields: Field[]) => onChange({ ...section, fields });

  return (
    <div className="sec-editor card">
      <div className="sec-head">
        <input className="sec-title" value={section.title} onChange={(e) => onChange({ ...section, title: e.target.value })} aria-label="Section title" placeholder="Section title" />
        <Up onClick={() => onMove(-1)} disabled={first} />
        <Down onClick={() => onMove(1)} disabled={last} />
        <RowMenu label="Section actions" items={[{ label: 'Delete section', danger: true, onClick: onRemove }]} />
      </div>
      <button type="button" className="linkbtn small" onClick={() => setShowSettings(!showSettings)}>{showSettings ? 'Hide' : 'Section'} settings</button>
      {showSettings && (
        <div className="advanced">
          <Check label="Show a step number" checked={section.numbered} onChange={(v) => onChange({ ...section, numbered: v })} />
          <TextIn label="Progress bar label" value={section.progressLabel} hint="Leave empty to keep this section out of the progress bar."
            onChange={(v) => onChange({ ...section, progressLabel: v })} />
          <RuleEditor survey={survey} rule={section.showIf} beforeId={section.fields[0]?.id ?? '__none__'}
            label="Show this section only if" emptyText="Always shown" onChange={(r) => onChange({ ...section, showIf: r })} />
        </div>
      )}

      <ol className="field-list">
        {section.fields.map((f, i) => {
          const open = openField === f.id;
          return (
            <li key={f.id} className={'field-item' + (open ? ' open' : '')}>
              <div className="field-item-head" onClick={() => setOpenField(open ? '' : f.id)}>
                <span className="type-tag">{TYPE_LABELS[f.type]}</span>
                <span className="field-item-label">{f.label || <em>Untitled</em>}{f.required && <span className="req-dot" aria-label="required"> *</span>}</span>
                {f.showIf?.conds?.length ? <span className="rule-tag" title="Has a show-if rule">if</span> : null}
                <span className="spacer" />
                <span onClick={(e) => e.stopPropagation()} className="field-item-tools">
                  <Up onClick={() => setFields(move(section.fields, i, -1))} disabled={i === 0} />
                  <Down onClick={() => setFields(move(section.fields, i, 1))} disabled={i === section.fields.length - 1} />
                  <RowMenu label="Question actions" items={[
                    { label: 'Duplicate', onClick: () => {
                      const copy = { ...JSON.parse(JSON.stringify(f)), id: isInput(f) ? fieldId(f.label + ' copy', taken) : f.id + '_' + Date.now().toString(36).slice(-3), short: f.short ? f.short + ' (copy)' : undefined };
                      setFields([...section.fields.slice(0, i + 1), copy, ...section.fields.slice(i + 1)]);
                      setOpenField(copy.id);
                    } },
                    { label: 'Delete question', danger: true, onClick: async () => {
                      if (locked.has(f.id) && !(await confirmDel.ask('Delete this question?', 'It already has saved answers. They stay in the Sheet, in its column.', 'Delete question'))) return;
                      setFields(section.fields.filter((x) => x !== f));
                    } },
                  ]} />
                </span>
              </div>
              {open && <FieldEditor survey={survey} field={f} takenIds={taken} locked={locked.has(f.id)}
                onChange={(nf) => { setFields(section.fields.map((x) => (x === f ? nf : x))); if (nf.id !== f.id) setOpenField(nf.id); }} />}
            </li>
          );
        })}
      </ol>

      {adding ? (
        <div className="add-types">
          {(Object.keys(TYPE_LABELS) as FieldType[]).map((t) => (
            <button type="button" key={t} className="btn outline small" onClick={() => {
              const nf = newField(t, taken);
              // A rating comes with an optional "why?" question right after it; it can be edited or deleted like any other.
              const extra = t === 'rating' ? [ratingFollowUp(nf.id, taken, new Set(inputFields(survey).map((x) => shortLabel(x))))] : [];
              setFields([...section.fields, nf, ...extra]); setOpenField(nf.id); setAdding(false);
            }}>{TYPE_LABELS[t]}</button>
          ))}
          <button type="button" className="linkbtn small" onClick={() => setAdding(false)}>Cancel</button>
        </div>
      ) : <button type="button" className="btn soft small" onClick={() => setAdding(true)}><PlusIcon />Add question</button>}
      {confirmDel.node}
    </div>
  );
}
