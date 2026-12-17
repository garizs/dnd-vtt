import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

type Camera = { key: string; zoom: boolean; width: number; x: number; y: number };
export type BattleCamera = { key: string; session: object; aiming: boolean };
// A trip to the ordinary sheet unmounts the board. Remember only the camera,
// scoped to the live socket, scene, grid and actor. Never retain a roster.
const cameras = new WeakMap<object, Camera>();

function readCamera(frame: Element | null | undefined, key: string): Camera | undefined {
  const board = frame?.querySelector('.board');
  if (!frame || !board || frame.hasAttribute('data-route-camera')) return;
  const rect = frame.getBoundingClientRect(), map = board.getBoundingClientRect();
  if (!map.width || !map.height) return;
  return { key, zoom: board.classList.contains('enlarged'), width: map.width,
    x: (rect.left + rect.width / 2 - map.left) / map.width,
    y: (rect.top + rect.height / 2 - map.top) / map.height };
}

function resume(camera?: BattleCamera) {
  if (!camera) return;
  if (camera.aiming) {
    const host = document.querySelector('[data-testid="table-map"][data-hud]');
    return readCamera(host?.shadowRoot?.querySelector('.scroller'), camera.key);
  }
  const previous = cameras.get(camera.session);
  return previous?.key === camera.key ? previous : undefined;
}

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
export function useMapZoom(cols: number, rows: number, camera?: BattleCamera) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinching = useRef(false);
  const [initial] = useState(() => resume(camera));
  const [zoom, setZoom] = useState(initial?.zoom ?? true);
  const session = camera?.session, key = camera?.key, aiming = camera?.aiming;
  useLayoutEffect(() => {
    if (!session || !key || aiming) return;
    const frame = scroller.current!;
    const remember = () => {
      const snapshot = readCamera(frame, key);
      if (snapshot) cameras.set(session, snapshot);
    };
    // The parent screen removes the shadow stylesheet before unmount. Take
    // the snapshot on real layout/scroll, while map geometry is still valid.
    const observer = new ResizeObserver(remember);
    observer.observe(frame);
    observer.observe(frame.querySelector('.board')!);
    frame.addEventListener('scroll', remember);
    return () => {
      observer.disconnect();
      frame.removeEventListener('scroll', remember);
    };
  }, [session, key, aiming]);
  useLayoutEffect(() => {
    const frame = scroller.current!;
    const board = frame.querySelector<HTMLElement>('.board')!;
    let release = 0;
    if (initial?.zoom) {
      // Board normally centres a new viewport on the hero. Keep the same
      // physical scale and midpoint when switching from movement to aiming.
      frame.setAttribute('data-map-gesture', '');
      frame.style.setProperty('--pinch-width', initial.width + 'px');
      frame.setAttribute('data-map-scaled', '');
      const rect = frame.getBoundingClientRect(), box = board.getBoundingClientRect();
      frame.scrollBy(box.left + initial.x * box.width - rect.left - rect.width / 2,
        box.top + initial.y * box.height - rect.top - rect.height / 2);
      release = requestAnimationFrame(() => {
        release = requestAnimationFrame(() => {
          if (!pinching.current) frame.removeAttribute('data-map-gesture');
        });
      });
    }
    return () => {
      cancelAnimationFrame(release);
    };
  }, [initial]);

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
