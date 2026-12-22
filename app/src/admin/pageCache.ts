import type { OwnerOption, RecipientRow, SurveySummary } from '../api';
import type { Survey } from '../survey/types';

/** What one admin screen loads in a single call. */
export interface PageData {
  survey?: Survey;
  rows?: RecipientRow[];
  /** The Owners tab, and the owner each customer already has (keyed by customerKey), for the Owner dropdown. */
  owners?: OwnerOption[];
  customerOwners?: Record<string, string>;
  table?: { headers: string[]; rows: string[][] };
  surveys?: SurveySummary[];
  sheetUrl?: string;
  pageUrl?: string;
}

/**
 * The last data each screen saw, kept for this tab. Going back to a screen shows it at once while a fresh copy
 * loads in the background. Saves update it, so it never shows something older than what you saved here.
 */
const store = new Map<string, PageData>();

export const pageCache = {
  get: (k: string) => store.get(k),
  set: (k: string, d: PageData) => { store.set(k, d); },
  patch: (k: string, d: PageData) => { const c = store.get(k); if (c) store.set(k, { ...c, ...d }); },
  /** A saved survey replaces the copy on every screen that holds it. */
  survey: (id: string, survey: Survey) => { for (const k of ['rec:', 'ed:']) pageCache.patch(k + id, { survey }); },
  surveys: (surveys: SurveySummary[]) => { for (const [k, d] of store) if (d.surveys) store.set(k, { ...d, surveys }); },
  clear: () => store.clear(),
};
