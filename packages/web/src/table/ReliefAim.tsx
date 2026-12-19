import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { coord, inBounds, sameCell, type Cell, type Grid, type Token, type View } from '../../../shared/src/table/protocol.ts';
import type { MovePlan } from '../../../shared/src/table/movement.ts';
import { edgeKey, excludedCell, heightKey, type Relief } from '../../../shared/src/table/relief.ts';
import { visibleCell } from '../../../shared/src/table/fog.ts';
import { atHeight, edgeCells, neighbours, stamp, strokeEdges, type EdgeBrush } from './relief-draft.ts';
import { edgeNames, ReliefInk, signedFeet } from './ReliefInk.tsx';
import { resizeBox } from './relief-bounds.ts';
import { msg } from './i18n.ts';
import { RouteInk } from './RouteInk.tsx';

export type Tool = 'brush' | 'rect' | 'polygon' | 'erase' | 'fill' | 'edge' | 'check' | 'sample'
  | 'bounds' | 'exclude' | 'exclude-polygon' | 'restore';
export type Trial = {
  from?: Cell; to?: Cell; side: number; cells?: Cell[]; hit?: string;
  player?: { plan: MovePlan; view: View; actor: Token };
};
export type Gesture = { tool: Tool; edge: EdgeBrush; perimeter: boolean; points: Cell[]; radius: number };
type Props = Gesture & {
  height?: string; tokens?: Token[]; removed?: string[];
  relief: Relief; grid: Grid; locked: boolean; trial?: Trial; difficult?: string; fog?: string;
  select: (tool: Tool, points: Cell[], stroke: boolean) => void;
  sample: (height: number) => void; resize: (radius: number) => void;
};
type Drag = { id: number; tool: Tool; start: Cell; path: Cell[] };

function TrialPath({ from, to, cells, side, player }: Trial) {
  if (!from) return null;
  const center = (at: Cell) => (at.x + side / 2) + ',' + (at.y + side / 2);
  const line = cells?.map(center).join(' ');
  const route = player && cells?.map(at => ({ x: at.x + side / 2, y: at.y + side / 2 }));
  return <g className="trial-path" data-testid="relief-trial">
    {player && route ? <g transform="scale(.01)" stroke="none">
      <RouteInk {...player} route={route} points={route.map(p => p.x * 100 + ',' + p.y * 100).join(' ')} />
    </g> : line && <>
      <polyline stroke="#162827" strokeWidth=".19" points={line} />
      <polyline stroke="#91ffdc" strokeWidth=".09" strokeDasharray=".14 .16" points={line} />
    </>}
    <rect x={from.x} y={from.y} width={side} height={side} rx=".22" stroke="#a7ffe7" fill="#14524766" />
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
    ...(cursor.y >= rows / 2 ? { top: '1%' } : { bottom: cursor.x < cols / 2 ? '70px' : '1%' }),
  }}>
    <strong>{coord(cursor)} · {signedFeet(atHeight(relief, cursor))}</strong>
    {excludedCell(relief, cursor) ? msg('Вне игрового поля')
      : difficult && visibleCell(difficult, grid, cursor) ? msg('Трудная местность') : msg('Обычная местность')}
    {transitions.size > 0 && <span>{[...transitions].join(' · ')}</span>}
  </div>;
}

function edgePreview(keys: string[]) {
  return keys.map(key => {
    const [p, q] = edgeCells(key);
    return 'M' + q.x + ' ' + q.y + (p.x === q.x ? 'h1' : 'v1');
  }).join('');
}

// Show the exact raster footprint, including the corners clipped by the
// board. Only the exterior of a multi-cell stamp gets an outline.
function Footprint({ cells, erase, low }: { cells: Cell[]; erase: boolean; low: boolean }) {
  const selected = new Set(cells.map(heightKey));
  let fill = '', rim = '';
  for (const p of cells) {
    fill += 'M' + p.x + ' ' + p.y + 'h1v1h-1Z';
    for (const q of neighbours(p)) if (!selected.has(heightKey(q))) {
      rim += 'M' + Math.max(p.x, q.x) + ' ' + Math.max(p.y, q.y) + (p.x === q.x ? 'h1' : 'v1');
    }
  }
  return <g className="relief-footprint" data-erase={erase} data-low={low}>
    <path d={fill} stroke="none" />
    <path className="footprint-rim" d={rim} fill="none" />
  </g>;
}

const asPoint = ({ x, y }: Cell) => x + ',' + y;
export function ReliefAim(props: Props) {
  const { tool, relief, grid, locked, trial, points, edge, radius, perimeter, select, sample } = props;
  const { cols, rows } = grid;
  const [cursor, aim] = useState<Cell>();
  const [sweep, trace] = useState<Drag>();
  const target = useRef<HTMLButtonElement>(null);
  const [cellPixels, setCellPixels] = useState(65);
  const hotspot = useRef<SVGGElement>(null);
  const pointerAt = useRef<Cell>(undefined);
  const trail = useMemo(() => trial?.cells ?? [trial?.from, trial?.to].filter((p): p is Cell => !!p),
    [trial?.cells, trial?.from, trial?.to]);
  useLayoutEffect(() => {
    const node = target.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      const width = node.getBoundingClientRect().width / cols;
      if (width > 0) setCellPixels(width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [cols]);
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
    const raw = { x: (event.clientX - box.left) * cols / box.width,
      y: (event.clientY - box.top) * rows / box.height };
    // Moving the crosshair within a square does not require rasterising the
    // entire brush trail again. The tool itself still snaps to the grid.
    pointerAt.current = raw;
    hotspot.current?.setAttribute('transform', 'translate(' + asPoint(raw) + ')');
    return normalize(raw, kind);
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
  const stamping = kind === 'brush' || kind === 'erase';
  const preview = stamping ? stamp(grid, { kind: 'brush', radius, points: sweep?.path ?? (position ? [position] : []) })
    : polygon && outline.length >= 3 ? stamp(grid, { kind: 'polygon', radius: 0, points: outline })
    : [];
  const ring = radius + .405;
  const arm = Math.max(.08, Math.min(.22, 5 / cellPixels));
  useLayoutEffect(() => {
    if (!cursor || !stamping || !hotspot.current) return;
    const point = pointerAt.current ?? { x: cursor.x + .5, y: cursor.y + .5 };
    hotspot.current.setAttribute('transform', 'translate(' + asPoint(point) + ')');
  }, [cursor, stamping, locked]);
  const square = kind === 'check' ? trial?.side ?? 1 : 1;
  return <>
    <ReliefInk value={relief} grid={grid} editing highlight={trial?.hit} tokens={props.tokens}
      trail={trail} side={trial?.side} cellPixels={cellPixels} baseline={!props.fog && !trial} />
    <svg className="relief-cursor" viewBox={'0 0 ' + cols + ' ' + rows} preserveAspectRatio="none" aria-hidden="true">
      {trial && <TrialPath {...trial} />}
      {!!props.removed?.length && <path data-testid="relief-removed" d={edgePreview(props.removed)}
        stroke="#ff514e" strokeWidth=".14" strokeDasharray=".17 .08" fill="none" />}
      {cursor && !locked && <>
        {line && <>
          {start && <path className="relief-edge-preview" d={edgePreview(strokeEdges(start, cursor, grid))} fill="none" />}
          {start && <circle cx={start.x} cy={start.y} r=".1" />}
          <circle cx={cursor.x} cy={cursor.y} r=".12" />
        </>}
        {rect && start && <rect className="relief-box" data-low={Number(props.height) < 0}
          {...resizeBox(start, cursor, kind === 'bounds' ? relief.bounds : undefined)} />}
        {polygon && <>
          <polyline fill="none" points={outline.map(asPoint).join(' ')} />
          <circle cx={cursor.x} cy={cursor.y} r=".12" />
        </>}
        {preview.length > 0 && <Footprint cells={preview} erase={kind === 'erase' || kind === 'exclude-polygon'} low={Number(props.height) < 0} />}
        {stamping && <g ref={hotspot} className="relief-brush" data-testid="relief-brush-cursor">
          <circle r={ring} />
          <path d={'M-' + arm + ' 0H' + arm + 'M0 -' + arm + 'V' + arm} />
        </g>}
        {(kind === 'check' || kind === 'sample' || kind === 'fill' || (kind === 'edge' && perimeter) || (rect && !start)) &&
          <rect x={cursor.x} y={cursor.y} width={square} height={square} />}
      </>}
      {polygon && points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={i === 0 ? .15 : .08} />)}
    </svg>
    {position && !locked && inBounds(position, grid) && <Tip grid={grid} cursor={position} relief={relief}
      difficult={props.difficult} fog={props.fog} />}
    <button type="button" ref={target} className="terrain-aim relief-aim" data-testid="relief-aim"
      data-brush={stamping && !!cursor && !locked}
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
      onPointerLeave={() => { pointerAt.current = undefined; aim(undefined); }}
      onPointerCancel={cancel} onLostPointerCapture={cancel}
      onKeyDown={event => {
        if (locked || !event.key.startsWith('Arrow')) return;
        event.preventDefault();
        const p = cursor ?? { x: Math.floor(cols / 2), y: Math.floor(rows / 2) };
        pointerAt.current = undefined;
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
