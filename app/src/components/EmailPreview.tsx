import { useEffect, useRef, useState } from 'react';
import { Segmented } from './ui';

/** The site's own address, so the logo also shows when the app runs locally. Pass it to emailHtml() as `base`. */
export const emailBase = () => new URL(import.meta.env.BASE_URL, window.location.origin).href;

/**
 * A designed email (emailHtml() output) as it will look, at computer or phone width.
 * Computer is wider than 620px, where the design switches to its phone layout. When there's less room than
 * that, it scrolls inside its own box. The links lose their addresses here, so they can't be clicked or tabbed to.
 */
export function EmailPreview({ html, title }: { html: string; title: string }) {
  const [size, setSize] = useState<'computer' | 'phone'>('computer');
  const [height, setHeight] = useState(480);
  const frame = useRef<HTMLIFrameElement>(null);
  const watcher = useRef<ResizeObserver | null>(null);
  useEffect(() => () => watcher.current?.disconnect(), []);

  // As tall as its content, and again whenever that changes (width, fonts, the logo loading).
  const fit = () => {
    watcher.current?.disconnect();
    const body = frame.current?.contentDocument?.body;
    if (!body) return;
    const measure = () => { if (body.offsetHeight) setHeight(body.offsetHeight); };
    measure();
    watcher.current = new ResizeObserver(measure);
    watcher.current.observe(body);
  };

  return (
    <div className="mail-frame">
      <Segmented<'computer' | 'phone'> label={`${title}: width`} value={size} onChange={setSize}
        items={[{ value: 'computer', label: 'Computer' }, { value: 'phone', label: 'Phone' }]} />
      <div className="mail-frame-box">
        <iframe ref={frame} title={title} className={size} sandbox="allow-same-origin" tabIndex={-1} scrolling="no"
          srcDoc={html.replace(/<a href="/g, '<a data-href="')} style={{ height }} onLoad={fit} />
      </div>
    </div>
  );
}
