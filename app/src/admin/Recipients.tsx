import { useEffect, useMemo, useRef, useState } from 'react';
import type { OwnerOption, RecipientRow, SurveySummary } from '../api';
import type { Survey } from '../survey/types';
import type { AdminCtx } from './AdminApp';
import { StatusPill } from './AdminApp';
import { pageCache, type PageData } from './pageCache';
import { SendDialog, sendPlan, type SendKind } from './SendDialog';
import { customerKey, holdCounts, parseCc } from '../survey/core.js';
import { Peek, PerPage, ResponseCard, summarizer, usePerPage, type Summary } from './responseView';
import { CopyButton, copyText, CountFilters, Dialog, Pagination, PlusIcon, RowMenu, ShowingLine, toast, useConfirm, Chip, type Tone } from '../components/ui';


/**
 * `owner` is undefined on a new row until someone picks one (the customer's saved owner shows meanwhile).
 * `owner0` is the owner the row loaded with, and `ownerSet` marks a pick that differs from it: only those rows
 * send an owner when the list is saved, so the Customers tab changes only where someone changed it here.
 */
type Row = Pick<RecipientRow, 'token' | 'organization' | 'name' | 'email'> & Partial<RecipientRow> & { key: string; cc: string; owner0?: string; ownerSet?: boolean };
const NO_OWNER = '__none__';
let n = 0;
const blank = (): Row => ({ key: 'new' + n++, token: '', organization: '', name: '', email: '', cc: '' });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Where a person stands after the invite. The furthest stage wins, so someone who answered without us ever
 * seeing an open (say, from a list that predates tracking) is still Submitted.
 */
type Stage = 'nolink' | 'notInvited' | 'invited' | 'opened' | 'started' | 'submitted';
const RANK: Record<Stage, number> = { nolink: 0, notInvited: 1, invited: 2, opened: 3, started: 4, submitted: 5 };
/** The chip keeps the wording this screen already used for someone who submitted: Answered. */
const STAGE: Record<Stage, { label: string; chip: string; tone: Tone }> = {
  nolink: { label: 'No link yet', chip: 'No link yet', tone: 'info' },
  notInvited: { label: 'Not invited', chip: 'Not invited', tone: 'quiet' },
  invited: { label: 'Invited', chip: 'Invited', tone: 'info' },
  opened: { label: 'Opened', chip: 'Opened', tone: 'info' },
  started: { label: 'Started', chip: 'Started', tone: 'warning' },
  submitted: { label: 'Submitted', chip: 'Answered', tone: 'success' },
};
export function stageOf(r: Partial<RecipientRow>): Stage {
  if (r.status === 'Submitted') return 'submitted';
  if (r.started) return 'started';
  if (r.firstOpened || r.lastOpened) return 'opened';
  if (r.invited) return 'invited';
  return r.token ? 'notInvited' : 'nolink';
}

/** Filters behind the summary line. Later stages count toward earlier ones, except Invited, which needs a real invite. */
type StageFilter = 'invited' | 'opened' | 'started' | 'submitted' | 'unopened' | 'hold';
const STAGE_FILTER: Record<StageFilter, { label: string; test: (r: Partial<RecipientRow>) => boolean }> = {
  invited: { label: 'invited', test: (r) => !!r.invited },
  opened: { label: 'opened', test: (r) => RANK[stageOf(r)] >= RANK.opened },
  started: { label: 'started', test: (r) => RANK[stageOf(r)] >= RANK.started },
  submitted: { label: 'submitted', test: (r) => stageOf(r) === 'submitted' },
  unopened: { label: 'invited, not opened', test: (r) => !!r.invited && RANK[stageOf(r)] < RANK.opened },
  // Only offered in a survey that follows the hold list.
  hold: { label: 'on hold', test: (r) => !!r.onHold },
};

/** Our own look at someone's link: the page shows a banner and nothing is tracked. Never used for links we copy or send. */
const previewLink = (link: string) => link + (link.includes('?') ? '&' : '?') + 'preview=1';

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
      return { ...blank(), organization: rest[0] || '', name: rest[1] || '', email, cc } as Row;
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
  const [stage, setStage] = useState<StageFilter | ''>('');
  const [page, setPage] = useState(1);
  const [sending, setSending] = useState<SendKind | null>(null);
  const [answers, setAnswers] = useState<Map<string, Summary>>(new Map());
  const [per, setPer] = usePerPage('recipients', 25);
  const [fullRows, setFullRows] = useState<RecipientRow[]>([]);
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [customerOwners, setCustomerOwners] = useState<Record<string, string>>({});
  const [ownerFilter, setOwnerFilter] = useState('');
  const [pasteOwner, setPasteOwner] = useState('');
  /** The row whose "Put on hold" window is open, and the reason being typed. */
  const [holding, setHolding] = useState<Row | null>(null);
  const [holdReason, setHoldReason] = useState('');
  const [holdBusy, setHoldBusy] = useState(false);
  const confirmDel = useConfirm();
  const dirtyRef = useRef(false);

  const load = (r: RecipientRow[]) => {
    setFullRows(r);
    pageCache.patch('rec:' + id, { rows: r });
    // Rows without a link yet have no token, so they need their own key.
    const rs: Row[] = r.map((x, i) => ({ ...x, cc: x.cc || '', owner: x.owner || '', owner0: x.owner || '', key: x.token || 'row' + i + '-' + n++ }));
    setRows(rs); setSavedJson(JSON.stringify(rs.map(strip)));
  };
  useEffect(() => {
    const k = 'rec:' + id;
    const apply = (d: PageData) => {
      load(d.rows || []); setSurvey(d.survey || null);
      setOwners(d.owners || []); setCustomerOwners(d.customerOwners || {});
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

  const strip = (r: Row) => ({ token: r.token, organization: r.organization, name: r.name, email: r.email, cc: r.cc.trim(), ...(r.ownerSet ? { owner: r.owner || '' } : {}) });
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
  /** The owner a row shows: its own pick, or for a new row the owner its customer already has. */
  const ownerOf = (r: Row) => r.owner ?? customerOwners[customerKey(r.organization)] ?? '';
  const ownerNote = (name: string) => (!name ? '' : owners.find((o) => customerKey(o.name) === customerKey(name))?.note ?? 'Not in the Owners tab');
  /** An owner belongs to the customer, so picking one changes every row of that customer on the list. */
  const withOwner = (list: Row[], keys: Set<string>, owner: string) => list.map((x) => {
    const k = customerKey(x.organization);
    return k && keys.has(k) ? { ...x, owner, ownerSet: owner !== (x.owner0 ?? customerOwners[k] ?? '') } : x;
  });
  const setOwner = (r: Row, owner: string) => setRows(withOwner(rows, new Set([customerKey(r.organization)]), owner));
  const ownerNames = [...new Set([...owners.map((o) => o.name), ...rows.map(ownerOf).filter(Boolean)])];
  const save = async () => {
    const bad = rows.filter((r) => r.email && !EMAIL_RE.test(r.email));
    if (bad.length) { setMessage({ kind: 'error', text: `Check the email for ${bad[0].organization || bad[0].name || 'a row'}.` }); return; }
    const badCc = rows.find((r) => parseCc(r.cc).bad.length);
    if (badCc) { setMessage({ kind: 'error', text: `Check the CC for ${badCc.organization || badCc.name || 'a row'}: "${parseCc(badCc.cc).bad[0]}" isn't an email.` }); return; }
    setBusy(true); setMessage(null);
    try {
      const r = await ctx.call<{ rows: RecipientRow[]; surveys: SurveySummary[] }>('saveRecipients', { id, rows: rows.map(strip) });
      load(r.rows);
      // The dropdown for a new row shows the owner its customer has; keep that in step with what was just saved.
      const co = { ...customerOwners };
      r.rows.forEach((x) => { const k = customerKey(x.organization); if (k) { if (x.owner) co[k] = x.owner; else delete co[k]; } });
      setCustomerOwners(co); pageCache.patch('rec:' + id, { customerOwners: co });
      setInfo(r.surveys.find((s) => s.id === id) || null); ctx.setList(r.surveys);
      setMessage(null);
      toast(`Saved. ${r.rows.length} ${r.rows.length === 1 ? 'person has a link' : 'people have links'}.`);
    } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }); toast("Couldn't save. Your rows are still here.", 'error'); }
    setBusy(false);
  };
  // Holds only show and apply in a survey that follows the hold list ("Skip customers on hold").
  const follows = survey?.followHolds === true;
  const held = (r: Partial<RecipientRow>) => holdCounts(survey, r.onHold);
  const leftOut = rows.filter((r) => r.link && held(r)).length;
  const copy = async (text: string, what: string) => {
    if (await copyText(text)) {
      setCopied(what); setTimeout(() => setCopied(''), 1500);
      toast(what === 'all' ? `All links copied. Paste them into a spreadsheet.${leftOut ? ` ${leftOut} on hold ${leftOut === 1 ? 'was' : 'were'} left out.` : ''}` : 'Link copied.');
    }
  };
  /** Applies at once (not with the list save), inside the server's lock, and records who and when. */
  const setHold = async (r: Row, hold: boolean, reason = '') => {
    setHoldBusy(true);
    try {
      const res = await ctx.call<{ rows: RecipientRow[] }>('hold', { id, token: r.token, hold, reason });
      load(res.rows);
      setHolding(null); setHoldReason('');
      toast(hold ? `${r.organization} is on hold.` : `${r.organization} is off hold.`);
    } catch (e) { toast((e as Error).message, 'error'); }
    setHoldBusy(false);
  };
  const holdItems = (r: Row) => {
    if (!follows) return [];
    const why = dirty ? 'Save your changes first' : !r.organization.trim() ? `Add the ${orgLabel.toLowerCase()} name first. A hold belongs to a customer.` : !r.token ? 'Save the list first' : undefined;
    return [held(r)
      ? { label: 'Take off hold', onClick: () => void setHold(r, false), disabled: !!why || holdBusy, title: why }
      : { label: 'Put on hold', onClick: () => { setHoldReason(''); setHolding(r); }, disabled: !!why || holdBusy, title: why }];
  };
  const remove = async (r: Row) => {
    if (r.status === 'Submitted' && !(await confirmDel.ask(`Remove ${r.organization || r.name}?`, 'They already answered. Their link stops working when you save; their answers stay in the Sheet.', 'Remove'))) return;
    setRows(rows.filter((x) => x.key !== r.key));
  };
  const pendingFyi = survey ? sendPlan(fullRows, 'fyi', undefined, survey).go.length : 0;
  // A customer on hold is left out, so nobody pastes their link into an email by mistake.
  const allLinks = () => [[orgLabel, 'Name', 'Email', 'Link'].join('\t'), ...rows.filter((r) => r.link && !held(r)).map((r) => [r.organization, r.name, r.email, r.link].join('\t'))].join('\n');
  const q = filter.trim().toLowerCase();
  // The stage filter and the search box work together; paging and Copy list follow both.
  const stageOn = stage === 'hold' && !follows ? '' : stage;
  const byStage = stageOn ? rows.filter(STAGE_FILTER[stageOn].test) : rows;
  const staged = !ownerFilter ? byStage : byStage.filter((r) => (ownerFilter === NO_OWNER ? !ownerOf(r) : customerKey(ownerOf(r)) === customerKey(ownerFilter)));
  const shown = q ? staged.filter((r) => [r.organization, r.name, r.email, r.cc].some((x) => x.toLowerCase().includes(q))) : staged;
  const submitted = rows.filter((r) => r.status === 'Submitted').length;
  const counts = (Object.keys(STAGE_FILTER) as StageFilter[]).filter((k) => k !== 'hold' || follows).map((k) => ({
    value: k, n: rows.filter(STAGE_FILTER[k].test).length, label: STAGE_FILTER[k].label, chip: k === 'unopened' || k === 'hold',
    hint: k === 'unopened' ? 'Got an invite, and their link hasn\'t been opened yet' : k === 'hold' ? 'Skipped by this survey\'s emails and left out of its links' : undefined,
  }));
  /** The people showing now (filter and search, every page) as rows to paste into a spreadsheet. No links. */
  const listText = () => [[orgLabel, 'Name', 'Email', 'Stage', 'Last opened', 'Owner', ...(follows ? ['On hold'] : [])].join('\t'),
    ...shown.filter((r) => r.organization || r.name || r.email)
      .map((r) => [r.organization, r.name, r.email, STAGE[stageOf(r)].label, r.lastOpened || '', ownerOf(r), ...(follows ? [held(r) ? 'Yes' : ''] : [])].map((x) => x.replace(/[\t\r\n]+/g, ' ')).join('\t'))].join('\n');
  const copyList = async () => {
    const count = shown.filter((r) => r.organization || r.name || r.email).length;
    if (await copyText(listText())) toast(`Copied ${count} ${count === 1 ? 'person' : 'people'}. Paste into a spreadsheet.`);
  };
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
          title={dirty ? 'Save your changes first' : `${survey ? sendPlan(fullRows, 'invite', undefined, survey).go.length : 0} not invited yet`}>Send invites</button>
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
          <label className="paste-owner">Owner for these rows
            <select value={pasteOwner} onChange={(e) => setPasteOwner(e.target.value)} disabled={!owners.length}
              title={owners.length ? undefined : 'Add your team to the Owners tab in the Sheet first.'}>
              <option value="">Don't set an owner</option>
              {owners.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}
            </select>
          </label>
          <button className="btn soft small" type="button" disabled={!paste.trim()} onClick={() => {
            const add = parsePaste(paste);
            const have = new Set(rows.map((r) => r.email.toLowerCase()).filter(Boolean));
            const fresh = add.filter((r) => !r.email || !have.has(r.email.toLowerCase()));
            const next = [...rows.filter((r) => r.token || r.organization || r.name || r.email), ...fresh];
            // The picked owner goes to these customers (every row of each, so one customer never has two owners).
            setRows(pasteOwner ? withOwner(next, new Set(fresh.map((r) => customerKey(r.organization)).filter(Boolean)), pasteOwner) : next);
            setPaste('');
            toast(`Added ${fresh.length} ${fresh.length === 1 ? 'row' : 'rows'}${add.length > fresh.length ? ` (skipped ${add.length - fresh.length} already on the list)` : ''}. Save to make their links.`, 'info');
          }}>Add these rows</button>
        </div>
      </details>

      <CountFilters label="Filter by stage" items={counts} value={stageOn} onChange={(v) => { setStage(v); setPage(1); }} />
      <ShowingLine from={shown.length ? (cur - 1) * size + 1 : 0} to={(cur - 1) * size + slice.length} total={shown.length} noun={['person', 'people']}>
        <span className="spacer" />
        {(owners.length > 0 || rows.some((r) => ownerOf(r))) && (
          <select className="filter owner-filter" aria-label="Filter by owner" value={ownerFilter} onChange={(e) => { setOwnerFilter(e.target.value); setPage(1); }}>
            <option value="">All owners</option>
            {ownerNames.map((o) => <option key={o} value={o}>{o}</option>)}
            <option value={NO_OWNER}>No owner</option>
          </select>
        )}
        {rows.length > 8 && <input className="filter" type="search" placeholder="Filter by name, email or organization" aria-label="Filter" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} />}
        <PerPage value={per} onChange={(v) => { setPer(v); setPage(1); }} />
        <RowMenu label="More actions for this list" items={[{ label: 'Copy list', onClick: copyList, disabled: !shown.length }]} />
      </ShowingLine>

      {owners.length === 0 && <p className="hint">Add your team to the Owners tab in the Sheet first. Then you can pick an owner for each {orgLabel.toLowerCase()} here.</p>}
      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>{orgLabel}</th><th>Name</th><th>Email</th><th title="The teammate responsible for this customer. It applies in every survey that lists the customer.">Owner</th><th title="Get a heads-up email with no link when the invite goes out">CC (FYI)</th><th>Status</th><th>Link</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {slice.map((r) => (
              <tr key={r.key}>
                <td><input value={r.organization} onChange={(e) => upd(r.key, { organization: e.target.value })} aria-label={orgLabel} /></td>
                <td><input value={r.name} onChange={(e) => upd(r.key, { name: e.target.value })} aria-label="Name" /></td>
                <td><input value={r.email} onChange={(e) => upd(r.key, { email: e.target.value })} aria-label="Email" className={r.email && !EMAIL_RE.test(r.email) ? 'bad' : ''} /></td>
                <td className="cell-owner">
                  <select value={ownerOf(r)} onChange={(e) => setOwner(r, e.target.value)} aria-label={`Owner for ${r.organization || r.name || 'this row'}`}
                    disabled={!r.organization.trim()} title={r.organization.trim() ? undefined : `Add the ${orgLabel.toLowerCase()} name first. An owner belongs to a customer, not a person.`}>
                    <option value="">No owner</option>
                    {owners.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}
                    {ownerOf(r) && !owners.some((o) => o.name === ownerOf(r)) && <option value={ownerOf(r)}>{ownerOf(r)}</option>}
                  </select>
                  {ownerNote(ownerOf(r)) && <span className="hint cell-hint owner-note">{ownerNote(ownerOf(r))}</span>}
                </td>
                <td><input value={r.cc} onChange={(e) => upd(r.key, { cc: e.target.value })} aria-label="CC" placeholder="Name <email>; …"
                  className={parseCc(r.cc).bad.length ? 'bad' : ''} title={r.fyi ? `FYI sent ${r.fyi}` : r.cc} /></td>
                <td><Peek label={`${r.organization || r.name}: status details`} content={
                  r.status === 'Submitted' && answers.get(r.token)
                    ? <><ResponseCard s={answers.get(r.token)!} compact /><StatusCard r={r} answered hold={held(r)} /></>
                    : <StatusCard r={r} hold={held(r)} />
                }><Chip tone={STAGE[stageOf(r)].tone}>{STAGE[stageOf(r)].chip}</Chip>{held(r) && <> <Chip tone="warning">On hold</Chip></>}</Peek></td>
                <td>{r.link && held(r) ? <span className="hint cell-hint" title="On hold: this survey's emails skip them and their link is left out of Copy all links">On hold</span> : r.link ? <CopyButton value={r.link} text="Copy link" what={`link for ${r.organization || r.name}`} /> : <span className="hint cell-hint">After saving</span>}</td>
                <td className="cell-menu"><RowMenu label={`Actions for ${r.organization || r.name || 'this row'}`} items={[
                  ...(r.link ? [{ label: 'Open their link', onClick: () => window.open(previewLink(r.link!), '_blank', 'noopener') }] : []),
                  ...holdItems(r),
                  { label: 'Remove', danger: true, onClick: () => remove(r) },
                ]} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <div className="empty-state inset">{rows.length ? <><strong>No matches</strong><span>{stageOn ? `Nobody is ${STAGE_FILTER[stageOn].label}` : 'Nobody matches'}{q ? `${stageOn ? ' and matches' : ''} "${filter}"` : ''}{ownerFilter ? ` with ${ownerFilter === NO_OWNER ? 'no owner' : 'owner ' + ownerFilter}` : ''}.</span></> : <><strong>No recipients yet</strong><span>Paste rows from a spreadsheet, or add people one at a time.</span></>}</div>}
      </div>
      <div className="table-foot">
        <button className="btn soft small" type="button" onClick={() => { setRows([...rows, blank()]); setFilter(''); setStage(''); setOwnerFilter(''); setPage(per ? Math.ceil((rows.length + 1) / per) : 1); }}><PlusIcon />Add person</button>
        <span className="spacer" />
        <Pagination page={cur} pages={pages} onPage={setPage} />
      </div>
      {confirmDel.node}
      {holding && (
        <Dialog title={`Put ${holding.organization} on hold?`} onClose={() => { if (!holdBusy) setHolding(null); }} actions={<>
          <button type="button" className="btn outline" onClick={() => setHolding(null)} disabled={holdBusy}>Cancel</button>
          <button type="button" className="btn" onClick={() => void setHold(holding, true, holdReason)} disabled={holdBusy}>{holdBusy ? 'Saving…' : 'Put on hold'}</button>
        </>}>
          <p className="hint">Surveys with "Skip customers on hold" turned on won't email them, and their link is left out. Other surveys aren't affected. Someone who already has their link can still answer.</p>
          <label className="ed-field"><span className="ed-label">Reason (optional)</span>
            <input data-autofocus value={holdReason} maxLength={200} onChange={(e) => setHoldReason(e.target.value)} disabled={holdBusy}
              onKeyDown={(e) => { if (e.key === 'Enter' && !holdBusy) void setHold(holding, true, holdReason); }} />
            <span className="ed-hint">Everyone who can open the Sheet can see this.</span></label>
        </Dialog>
      )}
      {sending && survey && (
        <SendDialog ctx={ctx} survey={survey} rows={fullRows} owners={owners} kind={sending} onClose={() => setSending(null)} onRows={(r) => load(r)} />
      )}
    </main>
  );
}

/**
 * Hover card: where someone is in the outreach (invite, reminder, link opens, start, CCs).
 * `answered` is the short version shown under a person's answers.
 */
function StatusCard({ r, answered, hold }: { r: Row; answered?: boolean; hold?: boolean }) {
  const cc = parseCc(r.cc).list;
  const visits = Number(r.visits) || 0;
  const lines: Array<[string, string]> = [
    // Only passed in a survey that follows the hold list.
    ...(hold ? [['On hold', r.holdReason || 'No reason given'], ...(r.heldBy ? [['Held by', r.heldBy]] : []), ...(r.heldAt ? [['Held at', r.heldAt]] : [])] as Array<[string, string]> : []),
    ['Invited', r.invited || (r.token ? 'Not yet' : 'No link yet. Save the list to make one.')],
    ...(r.reminded ? [['Reminded', r.reminded] as [string, string]] : []),
    ['First opened', r.firstOpened || 'Not yet'],
    ['Last opened', r.lastOpened || 'Not yet'],
    ['Visits', String(visits)],
    ['Started', r.started || 'Not yet'],
    ...(cc.length ? [['CC (FYI)', cc.map((p) => p.name || p.email).join(', ') + (r.fyi ? ` · sent ${r.fyi}` : '')] as [string, string]] : []),
  ];
  return (
    <div className={'resp-card compact' + (answered ? ' track-only' : '')}>
      {!answered && <div className="resp-head"><strong>{r.organization || r.name}</strong><span className="hint">No answer yet</span></div>}
      <dl className="resp-facts">{lines.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {!answered && (
        <p className="hint track-help">
          Opened isn't proof a person read it: email security tools can open links. Started and Submitted are the reliable signals.
          Not opened doesn't mean not received. A forwarded link counts on the original person's row.
        </p>
      )}
    </div>
  );
}
