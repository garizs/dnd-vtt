import { FitFrame } from '@garizs/dnd-ui/table/EditorPanels';
import type { PointerEvent, RefObject } from 'react';
import type { Alignment } from '@vtt/shared/table/calibration.ts';
import type { Grid } from '@vtt/shared/table/protocol.ts';
import { Beside } from '../../gm/Beside.tsx';
import type { StageHandle } from '../../table/BattleField.tsx';

type Size = { width: number; height: number };
type Point = { x: number; y: number };
const fine = (n: number) => Math.round(n * 1000) / 1000, between = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
/** Where the printed cells begin: the first crossing on the picture. */
export const begins = (n: number, cell: number) => fine(((n % cell) + cell) % cell);

/** Everything in points of the picture. The frame covers 3 × 3 printed cells and stands on their crossings, the nearest to the corner it was left at. */
export function framed({ cellPx, offsetX, offsetY }: Alignment, { width, height }: Size, corner: Point = { x: (width - 3 * cellPx) / 2, y: (height - 3 * cellPx) / 2 }): Point {
  const on = (at: number, first: number, size: number) => first + cellPx * between(Math.round((at - first) / cellPx), 0, Math.max(0, Math.floor((size - first) / cellPx + 1e-6) - 3));
  return { x: on(corner.x, offsetX, width), y: on(corner.y, offsetY, height) };
}
/** The frame is carried as it is, or pulled by its corner while the opposite one holds. It never leaves the picture. */
export function reframed({ cellPx }: Alignment, { width, height }: Size, corner: Point, by: Point, sized: boolean): { print: Alignment; corner: Point } {
  const least = 4, cell = sized ? fine(between(cellPx + (by.x + by.y) / 6, least, Math.max(least, Math.min(width - corner.x, height - corner.y) / 3))) : cellPx;
  const at = sized ? corner : { x: between(corner.x + by.x, 0, Math.max(0, width - 3 * cell)), y: between(corner.y + by.y, 0, Math.max(0, height - 3 * cell)) };
  return { corner: at, print: { cellPx: cell, offsetX: begins(at.x, cell), offsetY: begins(at.y, cell) } };
}

/** saved: the grid the map lies on now. The camera stands still while the frame is moved. */
export function Fit({ stage, saved, print, source, corner, onFit }: {
  stage: RefObject<StageHandle | null>; saved: Grid; print: Alignment; source: Size; corner?: Point; onFit(print: Alignment, corner: Point): void;
}) {
  const at = framed(print, source, corner), cells = ({ x, y }: Point) => ({ x: (x - saved.offsetX) / saved.cellPx, y: (y - saved.offsetY) / saved.cellPx });
  return <Beside stage={stage} at={cells(at)}>{place => {
    const [zero, one] = [stage.current!.place({ x: 0, y: 0 }), stage.current!.place({ x: 1, y: 0 })], unit = (one.x - zero.x) / saved.cellPx;
    const pull = (sized: boolean) => (event: PointerEvent) => {
      event.stopPropagation();
      if (event.button) return;
      event.preventDefault();
      const stop = new AbortController(), { signal } = stop, { pointerId, clientX, clientY } = event;
      window.addEventListener('pointermove', move => {
        if (move.pointerId !== pointerId) return;
        const next = reframed(print, source, at, { x: (move.clientX - clientX) / unit, y: (move.clientY - clientY) / unit }, sized);
        onFit(next.print, next.corner);
      }, { signal });
      const end = (up: Event) => { if ((up as globalThis.PointerEvent).pointerId === pointerId) stop.abort(); };
      window.addEventListener('pointerup', end, { signal });
      window.addEventListener('pointercancel', end, { signal });
    };
    return <FitFrame className="prep-fit" data-part="frame" cell={print.cellPx * unit} x={place.x} y={place.y} onMoveStart={pull(false)} onSizeStart={pull(true)} />;
  }}</Beside>;
}
