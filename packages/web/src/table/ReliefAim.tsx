import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { coord, inBounds, sameCell, type Cell, type Grid } from '@vtt/shared/table/protocol.ts';
import { edgeKey, excludedCell, type Relief } from '@vtt/shared/table/relief.ts';
import { visibleCell } from '@vtt/shared/table/fog.ts';
import { atHeight, neighbours, stamp, type EdgeBrush } from './relief-draft.ts';
import { edgeNames, ReliefInk, signedFeet } from './ReliefInk.tsx';
import { resizeBox } from './relief-bounds.ts';
import { msg } from './i18n.ts';

export type Tool = 'brush' | 'rect' | 'polygon' | 'erase' | 'fill' | 'edge' | 'check'
  | 'bounds' | 'exclude' | 'exclude-polygon' | 'restore';
export type Trial = { from?: Cell; to?: Cell; side: number; cells?: Cell[]; hit?: string };
export type Gesture = { tool: Tool; edge: EdgeBrush; perimeter: boolean; points: Cell[]; radius: number };
type Props = Gesture & {
  relief: Relief; grid: Grid; locked: boolean; trial?: Trial; difficult?: string; fog?: string;
  select: (tool: Tool, points: Cell[], stroke: boolean) => void;
  sample: (height: number) => void; resize: (radius: number) => void;
};
type Drag = { id: number; tool: Tool; start: Cell; path: Cell[] };

function TrialPath({ from, to, cells, side }: Trial) {
  if (!from) return null;
  const center = (at: Cell) => (at.x + side / 2) + ',' + (at.y + side / 2);
  const line = cells?.map(center).join(' ');
  return <g className="trial-path" data-testid="relief-trial">
    {line && <>
      <polyline stroke="#162827" strokeWidth=".19" points={line} />
      <polyline stroke="#91ffdc" strokeWidth=".09" strokeDasharray=".14 .16" points={line} />
    </>}
    <rect x={from.x} y={from.y} width={side} height={side} rx=".3" stroke="#a7ffe7" fill="#14524766" />
    {to && <rect x={to.x} y={to.y} width={side} height={side} rx=".19" stroke={line ? '#fff3a5' : '#ffa37c'} />}
    {to && !line && <path stroke="#ff7449"
      d={'M' + to.x + ' ' + to.y + 'l' + side + ' ' + side + 'm-' + side + ' 0l' + side + ' -' + side} />}
  </g>;
}

function Tip({ cursor, grid, relief, difficult, fog }: Pick<Props, 'grid' | 'relief' | 'difficult' | 'fog'> & { cursor: Cell }) {
  const { cols, rows } = grid;
  if (!visibleCell(fog, grid, cursor)) return null;
  const transitions = new Set<string>();
  for (const point of neighbours(cursor)) {
    const kind = relief.edges[edgeKey(cursor, point)];
    if (kind) transitions.add(edgeNames[kind]);
  }
  return <div className="relief-tip" style={{
    [cursor.x >= cols / 2 ? 'right' : 'left']: '1%',
    [cursor.y >= rows / 2 ? 'top' : 'bottom']: '1%',
  }}>
    <strong>{coord(cursor)} · {signedFeet(atHeight(relief, cursor))}</strong>
    {excludedCell(relief, cursor) ? msg('Вне игрового поля')
      : difficult && visibleCell(difficult, grid, cursor) ? msg('Трудная местность') : msg('Обычная местность')}
    {transitions.size > 0 && <span>{[...transitions].join(' · ')}</span>}
  </div>;
}

const asPoint = ({ x, y }: Cell) => x + ',' + y;
export function ReliefAim(props: Props) {
  const { tool, relief, grid, locked, trial, points, edge, radius, perimeter, select, sample } = props;
  const { cols, rows } = grid;
  const [cursor, aim] = useState<Cell>();
  const [sweep, trace] = useState<Drag>();
  const target = useRef<HTMLButtonElement>(null);
  const drag = useRef<Drag>(undefined);
  const cancel = () => { drag.current = undefined; trace(undefined); };
  useEffect(cancel, [tool, edge, perimeter, locked, relief]);
  const brush = tool === 'brush' || tool === 'erase';
  const wheel = useEffectEvent((delta: number) => props.resize(Math.min(6, Math.max(0, radius - Math.sign(delta)))));
  useLayoutEffect(() => {
    const node = target.current;
    if (!node || !brush || locked) return;
    function change(e: WheelEvent) {
      if (e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || !e.deltaY || drag.current) return;
      e.preventDefault();
      e.stopPropagation();
      wheel(e.deltaY);
    }
    node.addEventListener('wheel', change, { passive: false });
    return () => node.removeEventListener('wheel', change);
  }, [brush, locked]);

  function normalize(p: Cell, kind: Tool) {
    const vertex = kind === 'polygon' || kind === 'exclude-polygon' || (kind === 'edge' && !perimeter);
    const axis = (n: number, count: number) => Math.max(0, Math.min(vertex ? count : count - 1,
      vertex ? Math.round(n) : Math.floor(n)));
    return { x: axis(p.x, cols), y: axis(p.y, rows) };
  }
  function pointer(event: PointerEvent<HTMLButtonElement>, kind: Tool) {
    const box = event.currentTarget.getBoundingClientRect();
    return normalize({ x: (event.clientX - box.left) * cols / box.width,
      y: (event.clientY - box.top) * rows / box.height }, kind);
  }
  function extend(current: Drag, point: Cell) {
    if (sameCell(current.path.at(-1)!, point)) return;
    if (current.tool === 'brush' || current.tool === 'erase' || current.tool === 'polygon' || current.tool === 'exclude-polygon') {
      if (current.path.length < 4096) current.path.push(point);
    } else current.path = [current.start, point];
    trace({ ...current });
  }
  const kind = sweep?.tool ?? tool;
  const polygon = kind === 'polygon' || kind === 'exclude-polygon';
  const rect = kind === 'rect' || kind === 'bounds' || kind === 'exclude' || kind === 'restore';
  const position = cursor && normalize(cursor, kind === 'edge' || polygon ? 'brush' : kind);
  const start = points[0] ?? sweep?.start;
  const line = kind === 'edge' && !perimeter;
  const outline = polygon ? [...points, ...(sweep?.path ?? []), ...(cursor ? [cursor] : [])] : [];
  const preview = kind === 'brush' || kind === 'erase' ? stamp(grid, { kind: 'brush', radius,
    points: sweep?.path ?? (position ? [position] : []) }) : [];
  const square = kind === 'check' ? trial?.side ?? 1 : 1;
  return <>
    <ReliefInk value={relief} grid={grid} editing highlight={trial?.hit} avoid={trial?.to} side={trial?.side} />
    <svg className="relief-cursor" viewBox={'0 0 ' + cols + ' ' + rows} preserveAspectRatio="none" aria-hidden="true">
      {trial && <TrialPath {...trial} />}
      {cursor && !locked && <>
        {line && <>
          {start && <line x1={start.x} y1={start.y} x2={cursor.x} y2={cursor.y} />}
          {start && <circle cx={start.x} cy={start.y} r=".1" />}
          <circle cx={cursor.x} cy={cursor.y} r=".12" />
        </>}
        {rect && start && <rect {...resizeBox(start, cursor, kind === 'bounds' ? relief.bounds : undefined)} />}
        {polygon && <>
          <polyline points={outline.map(asPoint).join(' ')} />
          <circle cx={cursor.x} cy={cursor.y} r=".12" />
        </>}
        {preview.length > 0 && <path data-erase={kind === 'erase'} d={preview.map(p => 'M' + p.x + ' ' + p.y + 'h1v1h-1Z').join('')} />}
        {(kind === 'check' || kind === 'fill' || (kind === 'edge' && perimeter) || (rect && !start)) &&
          <rect x={cursor.x} y={cursor.y} width={square} height={square} />}
      </>}
      {polygon && points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={i === 0 ? .15 : .08} />)}
    </svg>
    {position && !locked && inBounds(position, grid) && <Tip grid={grid} cursor={position} relief={relief}
      difficult={props.difficult} fog={props.fog} />}
    <button type="button" ref={target} className="terrain-aim relief-aim" data-testid="relief-aim"
      aria-disabled={locked} aria-label={msg('Разметка рельефа · Стрелки и Enter')}
      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Enter"
      onContextMenu={event => event.preventDefault()}
      onPointerDown={event => {
        if (locked || !event.isPrimary || (event.button !== 0 && event.button !== 2)) return;
        if (event.altKey && tool !== 'check') return sample(atHeight(relief, pointer(event, 'brush')));
        const active = event.button === 2 && tool !== 'check' ? 'erase' : tool;
        const at = pointer(event, active);
        aim(at);
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { tool: active, start: at, path: [at], id: event.pointerId };
        trace(drag.current);
      }}
      onPointerMove={event => {
        if (locked || !event.isPrimary) return;
        const current = drag.current;
        const at = pointer(event, current?.tool ?? tool);
        aim(prev => prev && sameCell(prev, at) ? prev : at);
        if (current?.id === event.pointerId) extend(current, at);
      }}
      onPointerUp={event => {
        const current = drag.current;
        if (locked || current?.id !== event.pointerId) return;
        const at = pointer(event, current.tool);
        extend(current, at);
        cancel();
        select(current.tool, current.path, current.path.length > 1);
      }}
      onPointerLeave={() => aim(undefined)}
      onPointerCancel={cancel} onLostPointerCapture={cancel}
      onKeyDown={event => {
        if (locked || !event.key.startsWith('Arrow')) return;
        event.preventDefault();
        const p = cursor ?? { x: Math.floor(cols / 2), y: Math.floor(rows / 2) };
        aim(normalize({ x: p.x + Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft'),
          y: p.y + Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp') }, tool));
      }}
      onClick={event => {
        if (event.detail || locked) return;
        const p = cursor ?? { x: Math.floor(cols / 2), y: Math.floor(rows / 2) };
        select(tool, [normalize(p, tool)], false);
      }} />
  </>;
}
