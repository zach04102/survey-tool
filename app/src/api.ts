import type { Answers, Boot, SubmitResult, Survey } from './survey/types';

// The Apps Script web app's /exec URL (Deploy > Manage deployments). Keep the same deployment so this never changes.
// For local testing, a different backend can be used with ?api=<url> on the page address.
const DEFAULT_API =
  'https://script.google.com/macros/s/AKfycbz7CKsFMsgIUlOkXHmBaKdMOmArui553pv6MzINMB56B2aaBw4x-sE-NkhUsd9OVxDr/exec';
export const API_URL = (import.meta.env.DEV && new URLSearchParams(location.search).get('api')) || DEFAULT_API;

async function post<T>(body: unknown): Promise<T> {
  const r = await fetch(API_URL, {
    method: 'POST',
    // Plain text avoids a browser preflight that Apps Script can't answer.
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body),
  });
  return r.json();
}

export async function loadBoot(token: string): Promise<Boot> {
  const r = await fetch(`${API_URL}?api=load&d=${encodeURIComponent(token)}`);
  return r.json();
}

export function submitAnswers(token: string, data: Answers): Promise<SubmitResult> {
  return post({ action: 'submit', token, data });
}

// ---------- Admin ----------

export interface SurveySummary {
  id: string; title: string; status: Survey['status']; updated: string;
  recipients: number; responses: number;
  recipientsTab: string; responsesTab: string; recipientsGid: number; responsesGid: number;
}
export interface RecipientRow { token: string; organization: string; name: string; email: string; link: string; status: string; submitted: string }
export interface AdminError { ok: false; error: string }

export class AuthError extends Error {}

export async function admin<T extends object>(key: string, op: string, extra: Record<string, unknown> = {}): Promise<T> {
  const res = await post<{ ok: boolean; error?: string } & T>({ action: 'admin', key, op, ...extra });
  if (!res.ok) {
    if (res.error === 'auth') throw new AuthError('That admin key didn\'t work.');
    throw new Error(res.error || 'Something went wrong.');
  }
  return res;
}
