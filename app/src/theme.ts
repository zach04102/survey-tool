/** Light or dark: follows the system until someone picks one on the admin side; the pick is kept per browser. */
export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'survey-theme';
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

export function getPref(): ThemePref {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system'; } catch { return 'system'; }
}
export function resolved(pref = getPref()): 'light' | 'dark' {
  return pref === 'system' ? (media?.matches ? 'dark' : 'light') : pref;
}
export function applyTheme(pref = getPref()) {
  const t = resolved(pref);
  document.documentElement.dataset.theme = t;
  document.documentElement.style.colorScheme = t;
}
export function setPref(pref: ThemePref) {
  try { if (pref === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, pref); } catch { /* kept for this page only */ }
  applyTheme(pref);
}
export function watchSystem() {
  media?.addEventListener?.('change', () => { if (getPref() === 'system') applyTheme('system'); });
}
