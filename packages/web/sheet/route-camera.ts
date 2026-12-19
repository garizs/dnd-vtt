import { useLayoutEffect, type RefObject } from 'react';
import type { Cell } from '../../shared/src/table/protocol.ts';

// Include the footprint of every step, even when the entire detour lies
// outside the rectangle formed by the player and their chosen destination.
export function routeBounds(path: Cell[], side: number) {
  let left = Infinity, right = 0, top = Infinity, bottom = 0;
  for (const p of path) {
    left = Math.min(left, p.x);
    right = Math.max(right, p.x + side);
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y + side);
  }
  return { left, right, top, bottom };
}

// Centre the path, keeping the map flush with the viewport edges when
// possible. Reserve the outside padding for gestures and edge labels.
function offset(start: number, end: number, size: number, available: number) {
  const center = (start + end - available) / 2;
  const origin = size < available ? (size - available) / 2 : Math.max(0, Math.min(size - available, center));
  return Math.max(end - available, Math.min(start, origin));
}

export function useRouteCamera(ref: RefObject<HTMLElement | null>, path: Cell[] | undefined, side: number,
  cols: number, rows: number, zoom: boolean, long: boolean) {
  const { left, right, top, bottom } = routeBounds(path ?? [], side);
  const target = path?.at(-1);
  const x = target?.x, y = target?.y;
  useLayoutEffect(() => {
    const frame = ref.current;
    const board = frame?.querySelector<HTMLElement>('.board');
    const panel = frame?.parentElement?.querySelector<HTMLElement>('.route-preview');
    if (!frame || !board || !panel || x === undefined || y === undefined) return;
    let saved: { left: number; top: number; width: number; height: number } | undefined;
    let fitted: { x: number; y: number } | undefined;
    const clear = () => {
      frame.removeAttribute('data-route-camera');
      frame.style.removeProperty('--route-width');
    };
    function fit() {
      if (!frame || !board || !panel || x === undefined || y === undefined || frame.hasAttribute('data-map-gesture')) return;
      const rect = frame.getBoundingClientRect();
      const margin = 10;
      const inset = (parseFloat(getComputedStyle(frame).scrollPaddingTop) || 0) + margin;
      const w = frame.clientWidth - 2 * margin;
      const h = panel.getBoundingClientRect().top - rect.top - inset - margin;
      if (w < 64 || h < 48) return;
      const map = board.getBoundingClientRect();
      const badge = board.querySelector<HTMLElement>('.route-height');
      const bw = badge?.offsetWidth ?? 0, bh = badge?.offsetHeight ?? 0;
      const before = badge?.hasAttribute('data-left'), above = badge?.hasAttribute('data-above');
      const dx = (before ? right - x - side : x - left) + side * .75;
      const dy = (above ? bottom - y - side : y - top) + side * .88;
      const maxStep = Math.min(w / (right - left), h / (bottom - top),
        (w - bw) / dx, (h - bh) / dy);
      const current = map.width / cols;
      // A deliberately chosen overview can otherwise shrink the entire
      // detour into a few dozen pixels. Only enlarge long paths there.
      const step = Math.min(maxStep, !zoom && long ? Math.max(current, 40) : current);
      if (step <= 0) return;
      const l = Math.min(left * step, (x + .25 * side) * step - (before ? bw : 0));
      const r = Math.max(right * step, (x + .75 * side) * step + (!before ? bw : 0));
      const t = Math.min(top * step, (y + .12 * side) * step - (above ? bh : 0));
      const b = Math.max(bottom * step, (y + .88 * side) * step + (!above ? bh : 0));
      // Short, already visible moves must leave both the map and the
      // player's finger exactly where they were.
      if (step === current && map.left + l >= rect.left + margin && map.left + r <= rect.left + margin + w &&
          map.top + t >= rect.top + inset && map.top + b <= rect.top + inset + h) return;
      saved ??= { left: frame.scrollLeft, top: frame.scrollTop, width: rect.width, height: rect.height };
      frame.style.setProperty('--route-width', step * cols + 'px');
      frame.setAttribute('data-route-camera', '');
      const box = board.getBoundingClientRect();
      frame.scrollBy(box.left - rect.left + offset(l, r, step * cols, w) - margin,
        box.top - rect.top + offset(t, b, step * rows, h) - inset);
      fitted = { x: frame.scrollLeft, y: frame.scrollTop };
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    observer.observe(panel);
    function pinch(e: TouchEvent) {
      if (!frame || !board || e.touches.length < 2) return;
      observer.disconnect();
      if (!saved) return;
      // Hand the current physical scale to useMapZoom. An intentional
      // pinch during a preview takes precedence over the temporary camera.
      frame.style.setProperty('--pinch-width', board.getBoundingClientRect().width + 'px');
      frame.setAttribute('data-map-scaled', '');
      saved = undefined;
      clear();
    }
    frame.addEventListener('touchstart', pinch, { passive: true });
    return () => {
      observer.disconnect();
      frame.removeEventListener('touchstart', pinch);
      if (!saved || !fitted) return;
      const dx = frame.scrollLeft - fitted.x, dy = frame.scrollTop - fitted.y;
      const width = board.getBoundingClientRect().width;
      clear();
      const scale = board.getBoundingClientRect().width / width;
      if (saved.width === frame.clientWidth && saved.height === frame.clientHeight) {
        frame.scrollTo(saved.left + dx * scale, saved.top + dy * scale);
      }
    };
  }, [ref, left, right, top, bottom, x, y, side, cols, rows, zoom, long]);
}
