import { useEffect, useRef, useState } from 'react';
import type { Answers, Section, Survey } from '../survey/types';
import { daysUntil, hasValue, progressFields } from '../survey/core.js';

export const reduceMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const BASE = import.meta.env.BASE_URL;

/**
 * Header mark. "yellow." uses the official logo files (full color on light, reversed on dark):
 * the brand guidelines forbid retyping the wordmark. Any other text is shown as a plain title.
 */
export function Brand({ text }: { text: string }) {
  if (!text) return <header />;
  if (text.trim() === 'yellow.') {
    return (
      <header>
        <img className="logo full" src={`${BASE}brand/yellow-wordmark.svg`} alt="yellow." width={117} height={34} />
        <img className="logo reversed" src={`${BASE}brand/yellow-wordmark-reversed.svg`} alt="" aria-hidden="true" width={114} height={34} />
      </header>
    );
  }
  return <header><div className="brand">{text}</div></header>;
}

/** Text with **bold** and line breaks. Placeholders must already be filled in. */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return <>{parts.map((p, i) => (i % 2 ? <strong key={i}>{p}</strong> : p))}</>;
}

export function Countdown({ deadline, text }: { deadline: string; text: string }) {
  const days = daysUntil(deadline);
  if (days === null || days < 0) return null;
  const label = days === 0 ? 'Due today' : `${days} ${days === 1 ? 'day' : 'days'} ${text || 'left'}`;
  return <div className="countdown reveal">{label}</div>;
}

export function sectionFraction(section: Section, answers: Answers): number {
  const fields = progressFields(section);
  if (!fields.length) return 0;
  return fields.filter((f) => hasValue(f, answers[f.id])).length / fields.length;
}

export function ProgressBar({ survey, answers, visible }: { survey: Survey; answers: Answers; visible: Set<string> }) {
  const tracked = survey.sections.filter((s) => s.progressLabel);
  if (tracked.length < 2) return null;
  return (
    <nav className="progress" aria-label="Form progress">
      <ol style={{ gridTemplateColumns: `repeat(${tracked.length}, 1fr)` }}>
        {tracked.map((s, i) => {
          const frac = sectionFraction(s, answers);
          // A hidden section's link goes to the last visible tracked section before it.
          const target = visible.has(s.id) ? s.id : ([...tracked.slice(0, i)].reverse().find((x) => visible.has(x.id))?.id ?? s.id);
          return (
            <li key={s.id} className={frac >= 1 ? 'done' : ''}>
              <a href={'#section-' + target} onClick={(e) => { e.preventDefault(); document.getElementById('section-' + target)?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth' }); }}
                style={{ ['--fill' as string]: Math.round(frac * 100) + '%' }}>{s.progressLabel}</a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Card for one section. The number badge turns to the accent color (with a small bump) when the section is done. */
export function SectionCard({ section, number, complete, children, delay }: {
  section: Section; number?: number; complete: boolean; children: React.ReactNode; delay?: number;
}) {
  const [bump, setBump] = useState(false);
  const was = useRef(complete);
  useEffect(() => {
    if (complete && !was.current && !reduceMotion()) { setBump(false); requestAnimationFrame(() => setBump(true)); }
    was.current = complete;
  }, [complete]);
  return (
    <div className={'card' + (complete ? ' complete' : '') + (delay !== undefined ? ' reveal' : '')} id={'section-' + section.id}
      style={delay !== undefined ? { animationDelay: delay + 'ms' } : undefined}>
      {(section.title || number !== undefined) && (
        <h2>{number !== undefined && <span className={'step-num' + (bump ? ' bump' : '')}>{number}</span>}{section.title}</h2>
      )}
      {children}
    </div>
  );
}

export function Skeleton({ label }: { label: string }) {
  return (
    <section aria-busy="true" aria-label={label}>
      <div className="skel h1" />
      <div className="skel line" />
      <div className="skel line" style={{ width: '85%' }} />
      <div className="skel card" />
    </section>
  );
}

export function Message({ heading, text }: { heading: string; text: string }) {
  return (
    <section>
      <h1 className="reveal">{heading}</h1>
      {text && <p className="lede reveal" style={{ animationDelay: '60ms' }}>{text}</p>}
    </section>
  );
}

/** A short burst of confetti from both sides in Brand Blue tones (no yellow on white: brand rule). Skipped for reduced motion. */
export function confetti() {
  if (reduceMotion()) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  if (!ctx) { c.remove(); return; }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth, H = window.innerHeight;
  c.width = W * dpr; c.height = H * dpr; ctx.scale(dpr, dpr);
  const colors = ['#0A2F8F', '#0A2F8F', '#0B1F3A', '#8CA4DF', '#EAF0FF'];
  const parts = Array.from({ length: 140 }, (_, i) => {
    const left = i % 2 === 0;
    return {
      x: left ? -10 : W + 10, y: H * 0.55 + Math.random() * H * 0.2,
      vx: (left ? 1 : -1) * (4 + Math.random() * 7), vy: -(8 + Math.random() * 9),
      w: 6 + Math.random() * 6, h: 4 + Math.random() * 6,
      r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3, color: colors[i % colors.length],
    };
  });
  const start = performance.now();
  const frame = (t: number) => {
    const age = t - start;
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = age > 1800 ? Math.max(0, 1 - (age - 1800) / 700) : 1;
    for (const p of parts) {
      p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
      ctx.restore();
    }
    if (age < 2500) requestAnimationFrame(frame); else c.remove();
  };
  requestAnimationFrame(frame);
}
