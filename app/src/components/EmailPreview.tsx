import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Segmented } from './ui';

/** The site's own address, so the logo also shows when the app runs locally. Pass it to emailHtml() as `base`. */
export const emailBase = () => new URL(import.meta.env.BASE_URL, window.location.origin).href;

/** Computer has to be wider than 620px, where the design switches to its phone layout. */
const COMPUTER = 640, PHONE = 375;
const onPhone = () => typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;

/**
 * A designed email (emailHtml() output) as it will look, at computer or phone width. It starts on Phone when the
 * admin side is open on a phone. When there's less room than the email needs, the whole picture shrinks to fit,
 * so it never scrolls sideways. The links lose their addresses here, so they can't be clicked or tabbed to.
 */
export function EmailPreview({ html, title }: { html: string; title: string }) {
  const [size, setSize] = useState<'computer' | 'phone'>(() => (onPhone() ? 'phone' : 'computer'));
  const [height, setHeight] = useState(480);
  const [room, setRoom] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const watcher = useRef<ResizeObserver | null>(null);
  useEffect(() => () => watcher.current?.disconnect(), []);

  // How much room there is, and again whenever that changes (turning the phone, resizing the window).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setRoom(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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

  const width = size === 'phone' ? PHONE : Math.max(COMPUTER, room);
  const scale = room ? Math.min(1, room / width) : 1;
  return (
    <div className="mail-frame">
      <Segmented<'computer' | 'phone'> label={`${title}: width`} value={size} onChange={setSize}
        items={[{ value: 'computer', label: 'Computer' }, { value: 'phone', label: 'Phone' }]} />
      <div className="mail-frame-box" ref={box}>
        <div className="mail-frame-fit" style={{ width: width * scale, height: height * scale }}>
          <iframe ref={frame} title={title} sandbox="allow-same-origin" tabIndex={-1} scrolling="no"
            srcDoc={html.replace(/<a href="/g, '<a data-href="')} style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined }} onLoad={fit} />
        </div>
      </div>
    </div>
  );
}
