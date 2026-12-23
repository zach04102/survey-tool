import type { Answers, Boot, SubmitResult, Survey } from './survey/types';

// The Apps Script web app's /exec URL (Deploy > Manage deployments). Keep the same deployment so this never changes.
// For local testing, a different backend can be used with ?api=<url> on the page address.
const DEFAULT_API =
  'https://script.google.com/macros/s/AKfycbz7CKsFMsgIUlOkXHmBaKdMOmArui553pv6MzINMB56B2aaBw4x-sE-NkhUsd9OVxDr/exec';
export const API_URL = (import.meta.env.DEV && new URLSearchParams(location.search).get('api')) || DEFAULT_API;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * POST to the script. Apps Script answers through a redirect to googleusercontent.com, and now and then
 * that redirect loops back and the browser reports "Failed to fetch". `retries` repeats the request;
 * only use it for requests that are safe to run twice (admin reads and saves, not a submit that sends email).
 */
async function post<T>(body: unknown, retries = 0): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(API_URL, {
        method: 'POST',
        // Plain text avoids a browser preflight that Apps Script can't answer.
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
      });
      return await r.json();
    } catch (e) {
      if (attempt >= retries) throw new Error('We couldn\'t reach the server. Check your connection and try again.');
      await wait(700 * (attempt + 1));
    }
  }
}

/**
 * One call per page open. The backend notes the open on the person's row (a retry within 30 minutes
 * is the same visit), unless `preview` says this is one of our own clicks.
 */
export async function loadBoot(token: string, preview = false): Promise<Boot> {
  // Safe to retry: nothing is saved, and a repeat doesn't count as a second visit.
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(`${API_URL}?api=load&d=${encodeURIComponent(token)}${preview ? '&preview=1' : ''}`);
      return await r.json();
    } catch (e) {
      if (attempt >= 2) throw e;
      await wait(700 * (attempt + 1));
    }
  }
}

export function submitAnswers(token: string, data: Answers): Promise<SubmitResult> {
  return post({ action: 'submit', token, data });
}

const startedKey = (token: string) => `survey-started:${token}`;

/**
 * Tells the backend this person changed their first answer. Sent once per link per browser (remembered in
 * localStorage) and never waited on: no spinner, error or retry. A preview is sent with its flag so the
 * backend ignores it, and it doesn't set the remembered flag, so our own click can't hide the person's real start.
 */
export function noteStarted(token: string, preview: boolean): void {
  if (!token) return;
  if (!preview) {
    try {
      if (window.localStorage.getItem(startedKey(token))) return;
      window.localStorage.setItem(startedKey(token), '1');
    } catch { /* storage blocked: the caller still sends at most once per page open */ }
  }
  try {
    void fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'started', token, preview }),
      keepalive: true,
    }).catch(() => undefined);
  } catch { /* fire and forget */ }
}

// ---------- Admin ----------

export interface SurveySummary {
  id: string; title: string; status: Survey['status']; updated: string;
  recipients: number; responses: number;
  recipientsTab: string; responsesTab: string; recipientsGid: number; responsesGid: number;
}
export interface RecipientRow { token: string; organization: string; name: string; email: string; link: string; status: string; submitted: string; invited?: string; reminded?: string; cc?: string; fyi?: string;
  /** Link-open tracking, as shown in the Sheet (same format as Invited at). `visits` is a number as text. */
  firstOpened?: string; lastOpened?: string; visits?: string; started?: string;
  /**
   * The customer's owner, from the Customers and Owners tabs (matched by organization name). `ownerOk` is false
   * when there is none or they can't be used; `ownerNote` says why ("Not in the Owners tab", "No booking link").
   */
  owner?: string; ownerOk?: boolean; ownerEmail?: string; bookingLink?: string; ownerNote?: string;
  /** The customer's hold, from the Customers tab. It only counts in a survey that follows the hold list (holdCounts). */
  onHold?: boolean; holdReason?: string; heldBy?: string; heldAt?: string }
/** One person in the Owners tab, as the admin side sees them. */
export interface OwnerOption { name: string; email: string; ok: boolean; bookingLink: string; note: string; title?: string }
export interface AdminError { ok: false; error: string }

export class AuthError extends Error {}
/** A refusal the page can act on, e.g. code 'test' (send a test first) or 'changed' (review the list again). */
export class ApiError extends Error { constructor(message: string, public code: string) { super(message); } }

// Admin requests go one at a time. Apps Script handles that more reliably than several at once.
let queue: Promise<unknown> = Promise.resolve();
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** Admin sign-in settings the backend shares publicly: the Google client ID, domain, and whether the admin key still works. */
export interface AdminConfig { clientId: string; domain: string; allowKey: boolean }
export async function loadAdminConfig(): Promise<AdminConfig> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(`${API_URL}?api=adminConfig`);
      return await r.json();
    } catch (e) {
      if (attempt >= 2) throw e;
      await wait(700 * (attempt + 1));
    }
  }
}

/** Admin credentials: a Google ID token is stored as "g:<token>", anything else is the admin key. */
export const GOOGLE_PREFIX = 'g:';

export async function admin<T extends object>(cred: string, op: string, extra: Record<string, unknown> = {}): Promise<T> {
  const auth = cred.startsWith(GOOGLE_PREFIX) ? { idToken: cred.slice(GOOGLE_PREFIX.length) } : { key: cred };
  // Sending email is never retried automatically: a retry after a timeout could look like a second click.
  const retries = op === 'send' || op === 'sendTest' ? 0 : 3;
  const res = await queued(() => post<{ ok: boolean; error?: string; message?: string } & T>({ action: 'admin', ...auth, op, ...extra }, retries));
  if (!res.ok) {
    if (res.error === 'auth') throw new AuthError(cred.startsWith(GOOGLE_PREFIX) ? 'Your sign-in expired or isn\'t allowed.' : 'That admin key didn\'t work.');
    if (res.message) throw new ApiError(res.message, res.error || '');
    throw new Error(res.error || 'Something went wrong.');
  }
  return res;
}

