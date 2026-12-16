import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

type Point = { clientX: number; clientY: number };
type Pair = { x: number; y: number; distance: number };
type Anchor = Pair & { width: number; fit: number };
function clearScale(frame: HTMLElement) {
  frame.removeAttribute('data-map-scaled');
  frame.style.removeProperty('--pinch-width');
}
const pair = (a: Point, b: Point): Pair => ({
  x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2,
  distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
});

/** Pinching changes the board's real layout width. Tile selection, hit testing
 * and arrow-key scrolling can all continue to use the same bounding box. */
export function useMapZoom(cols: number, rows: number) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinching = useRef(false);
  const [zoom, setZoom] = useState(true);

  useLayoutEffect(() => {
    const frame = scroller.current!;
    const board = frame.querySelector<HTMLElement>('.board')!;
    let start: Anchor | undefined;
    let current: Pair | undefined;
    let animation = 0;
    let release = 0;
    let enlarged: boolean | undefined;

    function resize() {
      animation = 0;
      if (!start || !current) return;
      const limit = Math.max(start.fit * 2, cols * 120);
      const width = Math.max(start.fit, Math.min(limit, start.width * current.distance / start.distance));
      enlarged = width > start.fit + .5;
      frame.setAttribute('data-map-scaled', '');
      frame.style.setProperty('--pinch-width', width + 'px');
      const box = board.getBoundingClientRect();
      frame.scrollBy(box.left + start.x * box.width - current.x, box.top + start.y * box.height - current.y);
    }

    function finish() {
      if (animation) { cancelAnimationFrame(animation); resize(); }
      start = current = undefined;
      pinching.current = false;
      if (enlarged !== undefined) {
        // Leaving the overview mounts Board's centre-on-hero effect and
        // ResizeObserver. Commit that change before releasing the anchor.
        const next = enlarged;
        const { scrollLeft, scrollTop } = frame;
        if (!next) clearScale(frame);
        flushSync(() => setZoom(next));
        frame.scrollTo(scrollLeft, scrollTop);
        enlarged = undefined;
      }
      // ResizeObserver fires after animation callbacks, including for a newly
      // mounted observer. Release the anchor only after this layout was painted.
      release = requestAnimationFrame(() => {
        release = requestAnimationFrame(() => frame.removeAttribute('data-map-gesture'));
      });
    }

    function touch(event: TouchEvent) {
      const fingers = Array.from(event.touches).filter(t => frame.contains(t.target as Node));
      if (!pinching.current && fingers.length < 2) return;
      if (event.cancelable) event.preventDefault();
      if (!fingers.length || event.type === 'touchcancel') { finish(); return; }
      pinching.current = true;
      cancelAnimationFrame(release);
      frame.setAttribute('data-map-gesture', '');
      // Ignore a trailing finger until all contacts lift. A replacement
      // finger or a third contact must start a new measurement.
      if (fingers.length !== 2) {
        if (animation) { cancelAnimationFrame(animation); resize(); }
        start = current = undefined;
        return;
      }
      current = pair(fingers[0]!, fingers[1]!);
      if (!start) {
        const box = board.getBoundingClientRect();
        if (!box.width || !box.height || current.distance < 1) return;
        const height = parseFloat(getComputedStyle(frame).maxHeight) || frame.clientHeight;
        start = {
          x: (current.x - box.left) / box.width, y: (current.y - box.top) / box.height,
          distance: current.distance, width: box.width,
          fit: Math.min(frame.clientWidth, height * cols / rows, box.width),
        };
      } else if (!animation) animation = requestAnimationFrame(resize);
    }

    // Native listeners here, not at document level. React's touch handlers
    // are passive, and these two maps live in independent shadow roots.
    const events = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;
    for (const name of events) frame.addEventListener(name, touch, { passive: false });
    return () => {
      for (const name of events) frame.removeEventListener(name, touch);
      cancelAnimationFrame(animation);
      cancelAnimationFrame(release);
      frame.removeAttribute('data-map-gesture');
      clearScale(frame);
      pinching.current = false;
    };
  }, [cols, rows]);

  function toggleZoom() {
    if (pinching.current) return;
    if (scroller.current) clearScale(scroller.current);
    setZoom(!zoom);
  }
  return { scroller, zoom, toggleZoom, pinching };
}
