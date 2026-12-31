import { WallPanel, type WallKind } from '@garizs/dnd-ui/table/EditorPanels';
import { useEffect, useRef, useState } from 'react';
import { defaultGrid, sameCell, type Cell } from '@vtt/shared/table/protocol.ts';
import { crossing, wallAt, type Spot } from '../../gm/map-tool.ts';
import type { StagePoint } from '../../table/BattleField.tsx';
import { msg } from '../../table/i18n.ts';
import { drawStep, removeWallStep, resetStep, wallIndex, wallsOf, wallStep, type Span } from '../map-edits.ts';
import type { PrepTool, ToolPart } from './tool.ts';

const names = { wall: msg('Стена'), door: msg('Дверь'), window: msg('Окно') }, most = 256;
const place = ({ x, y }: Cell) => '(' + [x, y].map(n => String(Math.round(n * 100) / 100).replace('.', ',')).join('; ') + ')';

/** Walls, doors and windows from corner to corner. A door cuts its own place out of the wall. */
export function useWalls({ scene, view, queue, closed, on, say }: ToolPart): PrepTool {
  const [tool, setTool] = useState<'select' | WallKind>('wall'), [snap, setSnap] = useState(true), [hiding, hide] = useState(false);
  /** Where the line has been begun and led to. */
  const [points, mark] = useState<Cell[]>([]), [end, lead] = useState<Cell>(), [chosen, choose] = useState<Span>(), [hint, aim] = useState<StagePoint>();
  const live = useRef<{ from: StagePoint; idle?: true }>(undefined);
  const walls = wallsOf(view), index = chosen ? wallIndex(view, chosen) : -1, selected = walls[index], grid = view.grid ?? defaultGrid;
  function stop() {
    const something = points.length > 0 || !!end || !!selected;
    if (live.current) live.current.idle = true;
    mark([]);
    lead(undefined);
    choose(undefined);
    return something;
  }
  useEffect(() => { stop(); aim(undefined); }, [on, tool, view.locationId, view.mapRevision]);

  const at = (p: Spot): Cell => snap ? crossing(p) : { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 };
  const guarded = (step: () => void) => closed ? say(closed) : step();
  function draw(line: Cell[]) {
    mark([]);
    lead(undefined);
    if (tool === 'select' || line.length < 2) return;
    const material = tool === 'polyline' ? 'wall' : tool;
    guarded(() => queue.push(drawStep(scene, { kind: 'draw', material, points: line, ...(material !== 'wall' && { closed: material === 'door' }), ...(material === 'door' && hiding && { secret: true as const }) })));
  }
  const change = (next: { material?: 'wall' | 'door' | 'window'; closed?: boolean; secret?: boolean }) => {
    if (!selected) return;
    const material = next.material ?? selected.kind, door = material === 'door';
    // A secret door is a shut one, and an open one has been seen.
    const secret = door && (next.secret ?? (next.closed === undefined && !!selected.secret)), shut = secret || (next.closed ?? (selected.kind === 'door' ? selected.closed : true));
    guarded(() => queue.push(wallStep(scene, selected, { material, ...(door && { closed: shut }), ...(secret && { secret: true }) })));
  };
  const remove = () => guarded(() => {
    queue.push(removeWallStep(scene, selected!));
    choose(undefined);
  });
  const lines: { ends: readonly [Cell, Cell]; look: string }[] = [], trail = [...points, ...end ? [end] : points.length && hint ? [at(hint)] : []];
  trail.slice(1).forEach((p, i) => lines.push({ ends: [trail[i]!, p], look: tool === 'door' || tool === 'window' ? 'opening' : 'draft' }));
  const under = tool === 'select' && hint ? wallAt(view, hint)?.wall : undefined;
  if (under && under !== selected) lines.push({ ends: [under.from, under.to], look: 'opening' });
  if (selected) lines.push({ ends: [selected.from, selected.to], look: 'door' });
  const dot = tool !== 'select' && (end ?? (hint && at(hint))), button = tool === 'door' ? 'door' : 'wall';
  return {
    buttons: [{ id: 'wall', sign: 'wall', name: msg('Стена'), hotkey: 'W' }, { id: 'door', sign: 'door', name: msg('Дверь'), hotkey: 'D' }], at: button,
    pick: id => setTool(id === 'door' ? 'door' : 'wall'),
    panel: <WallPanel className="prep-side" data-part="walls" tool={tool} onTool={setTool} snap={snap} onSnap={setSnap} count={walls.length}
      selected={selected && { name: msg`${names[selected.kind]} №${index + 1}`, place: place(selected.from) + ' → ' + place(selected.to), kind: selected.kind, closed: selected.closed }}
      onStep={by => choose(walls[index < 0 ? by > 0 ? 0 : walls.length - 1 : (index + by + walls.length) % walls.length])}
      onKind={material => { if (material !== selected?.kind) change({ material }); }} onDoor={() => change({ closed: !selected?.closed })} onRemove={remove}
      secret={tool === 'door' ? hiding : !!selected?.secret} onSecret={next => tool === 'door' ? hide(next) : change({ secret: next })}
      points={points.length} onFinish={() => draw(points)}
      reset={walls.length > 0 || view.terrainSource ? { name: view.terrainSource ? msg('Вернуть стены из файла') : msg('Убрать всё'),
        ask: view.terrainSource ? msg('Вернуть из файла и убрать свои? Ещё раз') : msg('Убрать стены и местность? Ещё раз'), onReset: () => guarded(() => queue.push(resetStep(scene))) } : undefined} />,
    over: (lines.length > 0 || dot) && <svg className="gm-map-lines" data-part="map-lines" viewBox={'0 0 ' + grid.cols + ' ' + grid.rows} preserveAspectRatio="none" aria-hidden="true">
      {lines.map(({ ends: [a, b], look }, i) => <g key={i} data-look={look}><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} /><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} /></g>)}
      {dot && <circle cx={dot.x} cy={dot.y} r=".17" />}
    </svg>,
    point(p) {
      if (tool === 'select') return choose(wallAt(view, p)?.wall);
      const next = at(p), last = points.at(-1);
      if (!last) return mark([next]);
      if (tool !== 'polyline') return sameCell(last, next) ? mark([]) : draw([last, next]);
      // The last corner once more ends the line, the first one closes the room.
      if (sameCell(last, next)) return draw(points);
      if (points.length > 2 && sameCell(points[0]!, next)) return draw([...points, next]);
      if (points.length < most) mark([...points, next]);
    },
    drag(from, to, ends) {
      const g = live.current?.from === from ? live.current : live.current = { from };
      if (ends) live.current = undefined;
      if (g.idle || tool === 'select') return;
      if (to === from) return void stop();
      const joins = tool === 'polyline' && points.length > 0, start = joins ? points.at(-1)! : at(from), next = at(to);
      if (!ends) {
        if (!joins && !(points.length === 1 && sameCell(points[0]!, start))) mark([start]);
        return lead(now => now && sameCell(now, next) ? now : next);
      }
      lead(undefined);
      if (tool === 'polyline') { if (!sameCell(start, next)) mark([...points.length ? points : [start], next]); }
      else if (sameCell(start, next)) mark([]);
      else draw([start, next]);
    },
    hover: p => aim(p ?? undefined), stop,
    back() {
      if (!points.length) return false;
      mark(points.slice(0, -1));
      return true;
    },
    key(key) {
      if (key === 'Enter' && tool === 'polyline' && points.length > 1) draw(points);
      else if (key === 'Delete' && selected) remove();
      else return false;
      return true;
    },
  };
}
