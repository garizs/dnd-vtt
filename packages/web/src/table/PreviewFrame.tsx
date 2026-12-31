import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { mirrorStyles } from './frame-styles.ts';
import './preview-frame.css';

const frameWidth = 1920;
const frameHeight = 1080;
const frameDocument = '<!doctype html><html lang="ru" data-theme="dark"><head><meta charset="utf-8"></head><body style="margin:0;width:1920px;height:1080px;overflow:hidden"><div id="broadcast-preview-root" data-testid="' + testId('broadcast-preview-content') + '" style="width:100%;height:100%"></div></body></html>';

// An actual TV viewport keeps vw/vh and fixed-position display layers faithful.
// React still owns the content; this document opens no connection of its own.
export function PreviewFrame({ children, mini }: { children: ReactNode; mini?: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [target, setTarget] = useState<HTMLElement>();
  const stopStyles = useRef<() => void>(undefined);
  useEffect(() => () => stopStyles.current?.(), []);
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const update = () => setScale(Math.min(element.clientWidth / frameWidth, element.clientHeight / frameHeight));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <div className="broadcast-screen" ref={holder} data-testid={testId(mini ? 'broadcast-mini-screen' : 'broadcast-preview-screen')}>
    {/* The static document contains only the mount point. A script-disabled frame
        displays canvas fallback content even when its bitmap is already painted. */}
    <iframe title={msg('Кадр общего экрана 1920 × 1080')} width={frameWidth} height={frameHeight} srcDoc={frameDocument}
      tabIndex={-1} data-testid={testId(mini ? 'broadcast-mini-frame' : 'broadcast-preview-frame')}
      style={{ transform: `scale(${scale})` }} onLoad={event => {
        const frame = event.currentTarget.contentDocument;
        if (!frame) return;
        stopStyles.current?.();
        stopStyles.current = mirrorStyles(document, frame);
        setTarget(frame.getElementById('broadcast-preview-root') ?? undefined);
      }} />
    {target && createPortal(children, target)}
  </div>;
}

