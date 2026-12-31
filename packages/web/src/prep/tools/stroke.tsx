import { CellMarks } from '@garizs/dnd-ui/Field';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { fillFog, paintFog, type FogShape } from '@vtt/shared/table/fog.ts';
import { defaultGrid, sameCell, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { cellsOf, crossing, maxPoints } from '../../gm/map-tool.ts';
import type { StagePoint } from '../../table/BattleField.tsx';
import type { ToolPart } from './tool.ts';

export type Look = ComponentProps<typeof CellMarks>['look'];
export const cellsIn = (view: Pick<View, 'grid'>, shape: FogShape): Cell[] => {
  const grid = view.grid ?? defaultGrid;
  return cellsOf(view, paintFog(fillFog(grid, false), grid, shape, true));
};
const maxCorners = 256;

/** One stroke from its press to its end: a brush, a rectangle, an outline. Shift does the opposite while it is held. */
export function useStroke({ view, on, closed, say }: Pick<ToolPart, 'view' | 'on' | 'closed' | 'say'>, { kind, radius, adding, looks, put }: {
  kind: FogShape['kind']; radius: number; adding: boolean; looks: { add: Look; cut: Look }; put(shape: FogShape, on: boolean): void;
}) {
  const [shape, draw] = useState<{ shape: FogShape; on: boolean }>(), [hint, aim] = useState<{ cell: Cell; node: Cell; shift: boolean }>(), [corners, mark] = useState<Cell[]>([]);
  const live = useRef<{ from: StagePoint; on: boolean; points: Cell[]; idle?: true }>(undefined);
  function stop() {
    const something = !!shape || !!corners.length;
    if (live.current) live.current.idle = true;
    draw(undefined);
    mark([]);
    return something;
  }
  useEffect(() => { stop(); aim(undefined); }, [on, kind, view.locationId, view.mapRevision]);

  const give = (points: Cell[], on: boolean) => closed ? say(closed) : put({ kind, points, radius }, on);
  const finish = () => {
    if (corners.length < 3) return false;
    give(corners, adding);
    mark([]);
    return true;
  };
  function corner(p: StagePoint) {
    const node = crossing(p), [first] = corners;
    if (first && sameCell(first, node)) return void finish();
    if (corners.length < maxCorners && !(corners.length && sameCell(corners.at(-1)!, node))) mark([...corners, node]);
  }
  const grid = view.grid ?? defaultGrid, look = (on: boolean) => on ? looks.add : looks.cut, dot = kind === 'polygon' && (hint?.node ?? corners.at(-1));
  const over: ReactNode = <>
    {shape ? <CellMarks cells={cellsIn(view, shape.shape)} look={look(shape.on)} /> : hint && kind !== 'polygon' && <CellMarks cells={cellsIn(view, { kind: 'brush', points: [hint.cell], radius: kind === 'brush' ? radius : 0 })} look={look(adding !== hint.shift)} />}
    {corners.length > 2 && <CellMarks cells={cellsIn(view, { kind, points: corners, radius: 0 })} look={look(adding)} />}
    {(dot || corners.length > 0) && <svg className="gm-map-lines prep-lines" data-part="outline" viewBox={'0 0 ' + grid.cols + ' ' + grid.rows} preserveAspectRatio="none" aria-hidden="true">
      {[...corners, ...hint && corners.length ? [hint.node] : []].slice(1).map((p, i) => <g key={i} data-look="draft"><line x1={corners[i]!.x} y1={corners[i]!.y} x2={p.x} y2={p.y} /><line x1={corners[i]!.x} y1={corners[i]!.y} x2={p.x} y2={p.y} /></g>)}
      {corners[0] && <circle cx={corners[0].x} cy={corners[0].y} r=".2" />}{dot && <circle cx={dot.x} cy={dot.y} r=".14" />}
    </svg>}
  </>;
  return {
    over, corners: corners.length, finish, stop,
    back() {
      if (!corners.length) return false;
      mark(corners.slice(0, -1));
      return true;
    },
    point(p: StagePoint) {
      if (kind === 'polygon') return corner(p);
      give(kind === 'rect' ? [p.cell, p.cell] : [p.cell], adding !== p.shift);
    },
    drag(from: StagePoint, to: StagePoint, end: boolean) {
      if (kind === 'polygon') { if (end && to !== from) corner(to); return; }
      const g = live.current?.from === from ? live.current : live.current = { from, on: adding !== from.shift, points: kind === 'rect' ? [from.cell, from.cell] : [from.cell] };
      if (end) live.current = undefined;
      if (g.idle) return;
      if (to === from) return draw(undefined);
      if (kind === 'rect') g.points = [from.cell, to.cell];
      else if (!sameCell(g.points.at(-1)!, to.cell) && g.points.length < maxPoints) g.points = [...g.points, to.cell];
      if (!end) return draw(now => now?.shape.points === g.points ? now : { shape: { kind, points: g.points, radius }, on: g.on });
      draw(undefined);
      give(g.points, g.on);
    },
    hover(p: StagePoint | null) {
      aim(now => !p ? undefined : now && sameCell(now.cell, p.cell) && sameCell(now.node, crossing(p)) && now.shift === p.shift ? now : { cell: p.cell, node: crossing(p), shift: p.shift });
    },
  };
}
