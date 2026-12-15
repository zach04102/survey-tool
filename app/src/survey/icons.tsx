// Icons a choice tile can use. The survey stores the name; add new ones here.
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const ICONS: Record<string, { label: string; svg: React.ReactNode }> = {
  calendar: { label: 'Calendar', svg: <svg viewBox="0 0 24 24" {...P}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /><path d="M9 15.5l2 2 4-4" /></svg> },
  video: { label: 'Video call', svg: <svg viewBox="0 0 24 24" {...P}><rect x="2" y="6" width="13" height="12" rx="2" /><path d="M15 10.5l6-3.5v10l-6-3.5" /></svg> },
  phone: { label: 'Phone', svg: <svg viewBox="0 0 24 24" {...P}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg> },
  mail: { label: 'Email', svg: <svg viewBox="0 0 24 24" {...P}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg> },
  bus: { label: 'Bus', svg: <svg viewBox="0 0 24 24" {...P}><rect x="4" y="3" width="16" height="15" rx="2" /><path d="M4 11h16M8 18v2M16 18v2" /><circle cx="8" cy="14.5" r=".5" /><circle cx="16" cy="14.5" r=".5" /></svg> },
  users: { label: 'People', svg: <svg viewBox="0 0 24 24" {...P}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" /></svg> },
  clock: { label: 'Clock', svg: <svg viewBox="0 0 24 24" {...P}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg> },
  check: { label: 'Check', svg: <svg viewBox="0 0 24 24" {...P}><circle cx="12" cy="12" r="9" /><path d="M8 12.5l3 3 5-6" /></svg> },
  map: { label: 'Map', svg: <svg viewBox="0 0 24 24" {...P}><path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14" /></svg> },
  tablet: { label: 'Tablet', svg: <svg viewBox="0 0 24 24" {...P}><rect x="5" y="2" width="14" height="20" rx="2" /><path d="M11 18h2" /></svg> },
  star: { label: 'Star', svg: <svg viewBox="0 0 24 24" {...P}><path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4 6.5 20.3l1-6.2L3 9.7l6.2-.9L12 3z" /></svg> },
  question: { label: 'Question', svg: <svg viewBox="0 0 24 24" {...P}><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01" /></svg> },
};
