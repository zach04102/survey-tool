import type { Answers } from './survey/types';

// A half-finished form is kept in the visitor's own browser, one copy per survey and district link.
const MAX_AGE = 1000 * 60 * 60 * 24 * 60; // ignore drafts older than 60 days

function store(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
const key = (surveyId: string, token: string) => `${surveyId}-draft:${token}`;

export function loadDraft(surveyId: string, token: string): Answers | null {
  const s = store(); if (!s) return null;
  try {
    const d = JSON.parse(s.getItem(key(surveyId, token)) || 'null');
    if (!d || Date.now() - d.at > MAX_AGE) return null;
    return d.data as Answers;
  } catch { return null; }
}

export function saveDraft(surveyId: string, token: string, data: Answers): boolean {
  const s = store(); if (!s) return false;
  try { s.setItem(key(surveyId, token), JSON.stringify({ at: Date.now(), data })); return true; } catch { return false; }
}

export function clearDraft(surveyId: string, token: string): void {
  const s = store(); if (!s) return;
  try { s.removeItem(key(surveyId, token)); } catch { /* blocked storage: nothing to clear */ }
}
