import { CellMarks } from '@garizs/dnd-ui/Field';
import { ErasePanel } from '@garizs/dnd-ui/table/EditorPanels';
import { useEffect, useRef, useState } from 'react';
import { defaultGrid, sameCell, type Cell } from '@vtt/shared/table/protocol.ts';
import type { Wall } from '@vtt/shared/table/terrain.ts';
import { maxPoints, type Spot } from '../../gm/map-tool.ts';
import type { StagePoint } from '../../table/BattleField.tsx';
import { msg } from '../../table/i18n.ts';
import { eraseStep, wallsOf } from '../map-edits.ts';
import { cellsIn } from './stroke.tsx';
import type { PrepTool, ToolPart } from './tool.ts';

const cross = (a: Spot, b: Spot, c: Spot) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
/** From a point to a segment. */
function far(p: Spot, a: Spot, b: Spot) {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  const t = length && Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}
/** The walls this path passes by or goes through: with a quick hand its points lie far apart. */
export function touched(walls: readonly Wall[], path: readonly Spot[], reach: number): Wall[] {
  return walls.filter(({ from, to }) => path.some((p, i) => {
    const last = path[i - 1] ?? p;
    if (cross(from, to, last) * cross(from, to, p) < 0 && cross(last, p, from) * cross(last, p, to) < 0) return true;
    return Math.min(far(p, from, to), far(from, last, p), far(to, last, p)) <= reach;
  }));
}

/** Everything under the hand goes at once, and comes back by one undo. */
export function useEraser({ scene, view, queue, shown, closed, on, say }: ToolPart): PrepTool {
  const [radius, setRadius] = useState(0), [drawn, draw] = useState<{ points: Cell[]; path: Spot[] }>(), [hint, aim] = useState<StagePoint>();
  const live = useRef<{ from: StagePoint; points: Cell[]; path: Spot[]; idle?: true }>(undefined), grid = view.grid ?? defaultGrid, reach = radius + .3;
  function stop() {
    if (live.current) live.current.idle = true;
    draw(undefined);
    return !!drawn;
  }
  useEffect(() => { stop(); aim(undefined); }, [on, view.locationId, view.mapRevision]);
  const rub = (points: Cell[], path: Spot[]) => closed ? say(closed)
    : queue.push(eraseStep(scene, { points, radius, walls: touched(wallsOf(view), path, reach).map(({ from, to }) => ({ from, to })), fog: !shown }));
  const { points, path } = drawn ?? { points: hint ? [hint.cell] : [], path: hint ? [hint] : [] }, gone = touched(wallsOf(view), path, reach);
  return {
    buttons: [{ id: 'erase', sign: 'erase', name: msg('Стереть'), hotkey: 'E' }], at: 'erase',
    panel: <ErasePanel className="prep-side" data-part="erase" radius={radius} maxRadius={2} onRadius={setRadius}
      hint={shown ? msg('Стирает всё, чего коснётесь: стены, двери, окна, местность, высоты, зону входа и укрытия. Туман не трогает: эту карту видят игроки.')
        : msg('Стирает всё, чего коснётесь: стены, двери, окна, местность, высоты, зону входа, укрытия и туман. Фигуры остаются.')} />,
    over: points.length > 0 && <><CellMarks cells={cellsIn(view, { kind: 'brush', points, radius })} look="hazard" />
      <svg className="gm-map-lines" data-part="map-lines" viewBox={'0 0 ' + grid.cols + ' ' + grid.rows} preserveAspectRatio="none" aria-hidden="true">
        {gone.map(({ from, to }, i) => <g key={i} data-look="erase"><line x1={from.x} y1={from.y} x2={to.x} y2={to.y} /><line x1={from.x} y1={from.y} x2={to.x} y2={to.y} /></g>)}
      </svg></>,
    point: p => rub([p.cell], [p]),
    drag(from, to, end) {
      const g = live.current?.from === from ? live.current : live.current = { from, points: [from.cell], path: [from] };
      if (end) live.current = undefined;
      if (g.idle) return;
      if (to === from) return draw(undefined);
      if (g.path.length < maxPoints) g.path = [...g.path, { x: to.x, y: to.y }];
      if (!sameCell(g.points.at(-1)!, to.cell) && g.points.length < maxPoints) g.points = [...g.points, to.cell];
      if (!end) return draw({ points: g.points, path: g.path });
      draw(undefined);
      rub(g.points, g.path);
    },
    hover: p => aim(p ?? undefined), stop,
  };
}
