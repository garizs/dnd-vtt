import { msg } from './i18n.ts';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import {
  BrickWall, Brush, Check, ChevronLeft, ChevronRight, Columns2, DoorClosed, DoorOpen, Eraser,
  MousePointer2, RotateCcw, Trash2, Undo2, Waypoints,
} from 'lucide-react';
import { fillFog, fogPath, paintFog } from '../../../shared/src/table/fog.ts';
import { coord, defaultGrid, sameCell, type Cell, type Grid, type View } from '../../../shared/src/table/protocol.ts';
import { wallPaths, type Strictness, type TerrainChange, type Wall, type WallInk } from '../../../shared/src/table/terrain.ts';
import type { Send } from './connection.ts';
import { useReliefTool } from './Relief.tsx';


const tools = {
  select: { label: msg('Выбор'), icon: MousePointer2 },
  wall: { label: msg('Стена'), icon: BrickWall },
  polyline: { label: msg('Ломаная'), icon: Waypoints },
  door: { label: msg('Дверь'), icon: DoorClosed },
  window: { label: msg('Окно'), icon: Columns2 },
  brush: { label: msg('Местность'), icon: Brush },
};
type Tool = keyof typeof tools;
type Draft = {
  tool: Tool; snap: boolean; radius: number; difficult: boolean; points: Cell[];
  revision: number; reset?: boolean; selection?: { index: number; wall: Wall };
};
export type TerrainPlacement = Pick<Draft, 'tool' | 'snap' | 'radius' | 'difficult' | 'points'> & {
  locked: boolean; selected?: Wall; select: (index: number) => void;
  draw: (points: Cell[]) => void; paint: (points: Cell[]) => void;
};

const position = (p: Cell) => '(' + +p.x.toFixed(2) + ', ' + +p.y.toFixed(2) + ')';
const limit = 256;
// Use the same circular stamp as the server, including the clipped edge rows.
const stamps = [0, 1, 2].map(radius => {
  const square = { cols: 2 * radius + 1, rows: 2 * radius + 1 };
  const shape = { kind: 'brush' as const, radius, points: [{ x: radius, y: radius }] };
  return fogPath(paintFog(undefined, square, shape, false), square);
});

/** A completed segment, polyline or brush stroke is one undoable server command. */
export function useTerrainTool(view: View, send: Send, disabled: boolean) {
  const [draft, edit] = useState<Draft>();
  const { terrainRevision: revision, mapRevision, terrainSource, alternating = false, strictness = 'block' } = view;
  const walls = view.terrain?.walls ?? [];
  const blocked = revision == null || mapRevision == null || !!view.paused || !!view.pendingMove;
  const relief = useReliefTool(view, send, disabled || !!draft);
  const close = () => edit(undefined);
  useEffect(close, [view.locationId, view.activeId, view.curtain, mapRevision, blocked]);
  function open() {
    if (disabled || blocked) return;
    edit({ tool: walls.length ? 'select' : 'wall', snap: true, radius: 0, difficult: true, points: [], revision });
  }
  // Never apply an old index to a segment renumbered after a cut, removal or undo.
  const { selection, points = [] } = draft ?? {};
  const candidate = selection && walls[selection.index];
  const selected = selection && candidate && sameCell(selection.wall.from, candidate.from) && sameCell(selection.wall.to, candidate.to)
    ? candidate : undefined;
  const reset = draft?.reset && draft.revision === revision;
  const conflict = points.length > 0 && draft?.revision !== revision;
  const locked = disabled || blocked || !!reset || conflict;
  function apply(change: TerrainChange) {
    if (!draft || disabled || blocked || conflict || (reset && change.kind !== 'reset')) return;
    send({ type: 'terrain', revision, mapRevision, change }, () => {
      if (change.kind !== 'edit') edit(current => current && { ...current, points: [], selection: undefined, reset: false });
    });
  }
  function undo() {
    if (!draft || disabled || blocked || reset) return;
    if (points.length) edit({ ...draft, points: points.slice(0, -1) });
    else if (view.undo) send({ type: 'undo', id: view.undo.id });
  }
  function remove() {
    if (selected && selection && !locked) apply({ kind: 'remove', index: selection.index });
  }
  const controls = revision != null && <button type="button" className="terrain-open" data-testid="terrain-open"
    aria-pressed={!!draft} aria-keyshortcuts="W" aria-label={msg("Стены и местность")} disabled={disabled || blocked}
    title={draft ? msg('Закрыть редактор стен · Esc') : msg('Стены и местность · W')} onClick={draft ? close : open}>
    <BrickWall /><span>{msg('Стены')}</span>
  </button>;
  if (relief.active) return relief.active;
  const actions = { controls: <>{controls}{!draft && relief.controls}</>, open, close, undo, remove };
  if (!draft || blocked) return { ...actions, panel: undefined, placement: undefined };

  const { tool, radius, snap, difficult } = draft;
  const update = (fields: Partial<Draft>) => edit({ ...draft, ...fields });
  const select = (index: number) => {
    const wall = walls[index];
    if (!locked) update({ selection: wall ? { index, wall } : undefined });
  };
  const draw = (next: Cell[], finish = false) => {
    if (locked || tool === 'select' || tool === 'brush' || next.length > limit) return;
    if (next.length < 2 || (tool === 'polyline' && !finish)) return update({ points: next, revision });
    apply({ kind: 'draw', points: next, material: tool === 'polyline' ? 'wall' : tool,
      closed: tool === 'door' ? true : undefined });
  };
  const placement: TerrainPlacement = {
    tool, snap, radius, difficult, locked, selected, select, draw, points: conflict ? [] : points,
    paint: path => apply({ kind: 'brush', radius, difficult, points: path }),
  };
  const index = selected && selection ? selection.index : -1;
  const rule = (alternate: boolean, level: Strictness) =>
    apply({ kind: 'rules', alternating: alternate, strictness: level });
  const panel = <aside className="panel terrain-editor" data-testid="terrain-editor">
    <header><h2>{msg('Стены и местность')}</h2><b title={msg("Отрезков на карте")}>{walls.length}</b></header>
    <small>{msg('Изменения сохраняются сразу.')}</small>
    <div className="terrain-tools" role="group" aria-label={msg("Инструмент карты")} inert={disabled || !!reset}>
      {(Object.keys(tools) as Tool[]).map(kind => {
        const { label, icon: Icon } = tools[kind];
        return <button key={kind} data-testid={'terrain-' + kind} aria-pressed={tool === kind}
          onClick={() => update({ tool: kind, selection: undefined, points: [], revision })}><Icon />{label}</button>;
      })}
    </div>
    {conflict ? <>
      <small role="alert">{msg('Преграды изменились в другом окне. Начните линию заново.')}</small>
      <button onClick={() => update({ points: [], revision })}>{msg('Сбросить вершины')}</button>
    </> : <div className="terrain-fields" inert={locked}>
      {tool === 'select' ? <>
        <div className="terrain-pick">
          <button className="icon" aria-label={msg("Предыдущий отрезок")} disabled={!walls.length}
            onClick={() => select(index <= 0 ? walls.length - 1 : index - 1)}><ChevronLeft /></button>
          <small role="status">{selected ? <>
            <strong>{tools[selected.kind].label} №{index + 1}
              {selected.kind === 'door' && (selected.closed ? msg(' · закрыта') : msg(' · открыта'))}</strong>
            {position(selected.from)} → {position(selected.to)}
          </> : walls.length ? msg('Нажмите на отрезок или выберите стрелками.') : msg('Выберите инструмент для рисования.')}</small>
          <button className="icon" aria-label={msg("Следующий отрезок")} disabled={!walls.length}
            onClick={() => select((index + 1) % walls.length)}><ChevronRight /></button>
        </div>
        {selected && <>
          <div className="terrain-row" role="group" aria-label={msg("Изменить тип отрезка")}>
            {(['wall', 'door', 'window'] as const).map(material =>
              <button key={material} data-testid={'terrain-edit-' + material} aria-pressed={selected.kind === material}
                onClick={() => selected.kind !== material && apply({ kind: 'edit', index, material,
                  closed: material === 'door' ? true : undefined })}>{tools[material].label}</button>)}
          </div>
          <div className="actions">
            {selected.kind === 'door' && <button className="primary" data-testid="terrain-toggle"
              onClick={() => apply({ kind: 'edit', index, material: 'door', closed: !selected.closed })}>
              {selected.closed ? <DoorOpen /> : <DoorClosed />}{selected.closed ? msg('Открыть дверь') : msg('Закрыть дверь')}
            </button>}
            <button className="danger" data-testid="terrain-delete" onClick={remove} aria-keyshortcuts="Delete">
              <Trash2 />{msg('Удалить')}</button>
          </div>
        </>}
      </> : tool === 'brush' ? <>
        <div className="terrain-row" role="group" aria-label={msg("Трудная местность")}>
          <button data-testid="terrain-paint" aria-pressed={difficult} onClick={() => update({ difficult: true })}>
            <Brush />{msg('Трудная')}</button>
          <button data-testid="terrain-erase" aria-pressed={!difficult} onClick={() => update({ difficult: false })}>
            <Eraser />{msg('Стереть')}</button>
        </div>
        <div className="terrain-radius" role="group" aria-label={msg("Диаметр кисти в клетках")}>
          <small>{msg('Ширина, клеток')}</small>
          {stamps.map((_, r) => <button key={r} data-testid={'terrain-radius-' + r} aria-pressed={radius === r}
            onClick={() => update({ radius: r })}>{2 * r + 1}</button>)}
        </div>
        <p>{msg('Нажмите на клетку или проведите кистью по карте.')}</p>
      </> : <>
        <label className="check"><input type="checkbox" checked={snap} data-testid="terrain-snap"
          onChange={e => update({ snap: e.target.checked })} />{msg('Привязка к углам клеток')}</label>
        <p>{tool === 'polyline' ? msg('Отметьте вершины стены по порядку.')
          : tool === 'wall' ? msg('Укажите начало и конец стены или протяните линию.')
          : msg('Отметьте края проёма на стене. Для наклонной стены отключите привязку к углам.')}</p>
        {tool === 'polyline' && <button className="primary" data-testid="terrain-finish" disabled={points.length < 2}
          onClick={() => draw(points, true)}><Check />{msg('Завершить · ')}{points.length}{msg(' из ')}{limit}</button>}
      </>}
    </div>}
    <div className="terrain-rules" inert={locked || !!points.length}>
      <strong>{msg('Правила кампании')}</strong>
      {/* PHB 2014 p. 192 (grid), DMG 2014 pp. 251–252 (alternating diagonals). */}
      <label className="check" title={msg("PHB 2014, с. 192 · DMG 2014, с. 251–252")}>
        <input type="checkbox" data-testid="terrain-alternating" checked={alternating}
          onChange={e => rule(e.target.checked, strictness)} />{msg('Диагонали 5–10–5 фт')}
      </label>
      <label>{msg('Проверка движения игроков')}
        <select data-testid="terrain-strictness" value={strictness}
          onChange={e => rule(alternating, e.target.value as Strictness)}>
          <option value="block">{msg('Блокировать')}</option><option value="warn">{msg('Предупреждать')}</option>
          <option value="off">{msg('Выключить')}</option>
        </select>
      </label>
      <small>{strictness === 'block' ? msg('Действуют преграды и запас движения.')
        : strictness === 'warn' ? msg('Можно превысить запас движения. Преграды остаются.')
        : msg('Остаются запреты на туман и занятую конечную клетку.')}</small>
    </div>
    <div className="terrain-end">
      {reset ? <>
        <small role="alert">{terrainSource ? msg('Вернуть стены и проёмы из UVTT и убрать трудную местность?')
          : msg('Удалить все преграды и трудную местность на этой карте?')}</small>
        <div className="terrain-row">
          <button disabled={disabled} onClick={() => update({ reset: false })}>{msg('Отмена')}</button>
          <button className="danger" data-testid="terrain-confirm-reset" disabled={disabled}
            onClick={() => apply({ kind: 'reset' })}>{msg('Сбросить')}</button>
        </div>
      </> : <>
        <button className="plain" data-testid="terrain-undo" aria-keyshortcuts="Control+Z"
          disabled={disabled || (!points.length && !view.undo)} onClick={undo}>
          <Undo2 />{points.length ? msg('Убрать вершину') : msg('Отменить ') + (view.undo?.label ?? msg('правку'))} · Ctrl+Z
        </button>
        <div className="actions">
          <button className="plain" data-testid="terrain-reset" disabled={locked || !!points.length ||
            (!terrainSource && !walls.length && !view.terrain?.difficult)} onClick={() => update({ reset: true, revision })}>
            <RotateCcw />{terrainSource ? msg('Вернуть из UVTT') : msg('Очистить')}</button>
          <button data-testid="terrain-close" onClick={close}>{msg('Закрыть')}</button>
        </div>
      </>}
    </div>
  </aside>;
  return { ...actions, panel, placement };
}

// Group by style so even a large UVTT map uses a constant number of SVG paths.
const WallPaths = memo(function WallPaths({ walls, ink }: { walls: Wall[]; ink?: WallInk }) {
  const lines = ink ?? wallPaths(walls);
  const { posts } = lines;
  return <g className="terrain-ink">
    {lines.wall && <><path className="edge" d={lines.wall} /><path className="stone" d={lines.wall} /></>}
    {lines.window && <>
      <path className="frame" d={lines.window} /><path className="glass" d={lines.window} />
      <path className="pane" d={lines.window} />
    </>}
    {lines.door && <><path className="frame" d={lines.door} /><path className="closed" d={lines.door} /></>}
    {lines.open && <><path className="edge gap" d={lines.open} /><path className="open gap" d={lines.open} /></>}
    {posts && <><path className="edge" d={posts} /><path className="post" d={posts} /></>}
  </g>;
});

const RoughCells = memo(function RoughCells({ mask, grid }: { mask: string; grid: Grid }) {
  const pattern = useId();
  // fogPath describes zero bits. Invert its fill inside the board to paint only set bits.
  const path = 'M0 0H' + grid.cols + 'V' + grid.rows + 'H0Z' + fogPath(mask, grid);
  return <>
    <defs><pattern id={pattern} width="1" height="1" patternUnits="userSpaceOnUse">
      <rect width="1" height="1" fill="#ad5c24" opacity=".45" />
      <path d="M.14 .7L.38 .3L.53 .54L.64 .38L.86 .7Z" fill="#432f24"
        stroke="#ffdea0" strokeWidth=".05" strokeLinejoin="round" />
    </pattern></defs>
    <path d={path} fill={'url(#' + pattern + ')'} fillRule="evenodd" data-testid="terrain-difficult" />
  </>;
});

// Project onto the original segment, not a rounded cell. Both ends of a new
// doorway then lie on the UVTT wall even if the artwork is at an angle.
function nearest(walls: Wall[], point: Cell, radius: number) {
  let index = -1, distance = radius ** 2, at = point;
  for (let i = 0; i < walls.length; i++) {
    const { from, to } = walls[i]!;
    if (point.x < Math.min(from.x, to.x) - radius || point.x > Math.max(from.x, to.x) + radius ||
        point.y < Math.min(from.y, to.y) - radius || point.y > Math.max(from.y, to.y) + radius) continue;
    const dx = to.x - from.x, dy = to.y - from.y;
    const t = ((point.x - from.x) * dx + (point.y - from.y) * dy) / (dx * dx + dy * dy);
    const p = t <= 0 ? from : t >= 1 ? to : { x: from.x + t * dx, y: from.y + t * dy };
    const d = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
    if (d <= distance) { index = i; distance = d; at = p; }
  }
  return { index, at };
}

type Drag = { id: number; start: Cell; x: number; y: number; points: Cell[]; mask?: string };
const empty: Wall[] = [];

/** The public layer draws only the server's geometry. A hit target exists only during editing. */
export function TerrainLayer({ view, placement }: { view: View; placement?: TerrainPlacement }) {
  const grid = view.grid ?? defaultGrid;
  const { cols, rows } = grid;
  const walls = view.terrain?.walls ?? empty;
  const count = view.ink?.count ?? walls.length;
  const difficult = view.ground?.difficult ?? view.terrain?.difficult;
  const { selected, tool, points = [], snap, radius = 0, locked } = placement ?? {};
  const [cursor, aim] = useState<Cell>();
  const [first, setFirst] = useState<Cell>();
  const [stroke, setStroke] = useState<string>();
  const drag = useRef<Drag>(undefined);
  const target = useRef<HTMLButtonElement>(null);
  function cancel() {
    drag.current = undefined;
    setStroke(undefined);
    setFirst(undefined);
  }
  // An oversized button's native autoFocus scrolls a zoomed map away from the camera.
  useLayoutEffect(() => {
    target.current?.focus({ preventScroll: true });
    aim(undefined);
  }, [tool, snap, view.locationId, view.mapRevision]);
  useEffect(cancel, [tool, snap, radius, placement?.difficult, view.terrainRevision, view.locationId, view.mapRevision, locked]);
  if (!placement && !count && !difficult) return null;
  const brush = tool === 'brush';
  const line = tool && !brush && tool !== 'select';
  const preview = first && !points.length ? [first] : points;
  const mask = placement && !locked && stroke ? stroke : difficult;
  function normalize(at: Cell, unit: number) {
    function axis(value: number, size: number) {
      const position = brush ? Math.floor(value) : line && snap ? Math.round(value) : +value.toFixed(4);
      return Math.max(0, Math.min(brush ? size - 1 : size, position));
    }
    const p = { x: axis(at.x, cols), y: axis(at.y, rows) };
    return !snap && (tool === 'door' || tool === 'window') ? nearest(walls, p, Math.min(.35, 10 / unit)).at : p;
  }
  function pointer(event: PointerEvent) {
    const box = event.currentTarget.getBoundingClientRect();
    const unit = box.width / cols;
    return normalize({ x: (event.clientX - box.left) / unit, y: (event.clientY - box.top) * rows / box.height }, unit);
  }
  function keyboard(target: HTMLButtonElement) {
    const board = target.getBoundingClientRect();
    const frame = target.closest('.camera-stage')?.getBoundingClientRect() ?? board;
    const unit = board.width / cols;
    // A panned viewport may no longer contain the previous keyboard cursor.
    const left = (frame.left - board.left) / unit, right = (frame.right - board.left) / unit;
    const top = (frame.top - board.top) / unit, bottom = (frame.bottom - board.top) / unit;
    const at = cursor && cursor.x >= left && cursor.x <= right && cursor.y >= top && cursor.y <= bottom
      ? cursor : normalize({ x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) }, unit);
    return { at, unit };
  }
  function choose(at: Cell, unit: number, start?: Cell) {
    if (!placement || locked) return;
    if (tool === 'select') return placement.select(nearest(walls, at, Math.min(1, 12 / unit)).index);
    if (brush) return placement.paint([at]);
    if (points.length && sameCell(points.at(-1)!, at)) return;
    if (!points.length && start && !sameCell(start, at)) placement.draw([start, at]);
    else placement.draw([...points, at]);
  }
  function dab(active: Drag, at: Cell) {
    if (!placement) return;
    const last = active.points.at(-1);
    if ((last && sameCell(last, at)) || active.points.length >= 2000) return;
    active.points.push(at);
    active.mask = paintFog(active.mask ?? difficult ?? fillFog(grid, false), grid,
      { kind: 'brush', radius, points: last ? [last, at] : [at] }, placement.difficult);
    setStroke(active.mask);
  }
  return <>
    <svg className={'terrain-layer' + (placement ? ' editing' : '')} viewBox={'0 0 ' + cols + ' ' + rows}
      preserveAspectRatio="none" aria-hidden="true" data-testid="terrain-layer" data-walls={count}>
      {mask && <RoughCells grid={grid} mask={mask} />}
      {selected && <line className="terrain-glow" x1={selected.from.x} y1={selected.from.y}
        x2={selected.to.x} y2={selected.to.y} />}
      {count > 0 && <WallPaths walls={walls} ink={view.ink} />}
      {selected && [selected.from, selected.to].map(({ x, y }, i) =>
        <circle key={i} className="terrain-point" cx={x} cy={y} r=".11" />)}
      {line && preview.length > 0 && <>
        <polyline className="terrain-line" points={preview.map(p => p.x + ',' + p.y).join(' ')} />
        {cursor && <line className="terrain-line extending" x1={preview.at(-1)!.x} y1={preview.at(-1)!.y}
          x2={cursor.x} y2={cursor.y} />}
        {preview.map(({ x, y }, i) => <circle key={i} className="terrain-point" cx={x} cy={y} r=".09" />)}
      </>}
      {placement && cursor && !locked && (brush
        ? <path className="terrain-line" d={stamps[radius]}
            transform={'translate(' + (cursor.x - radius) + ' ' + (cursor.y - radius) + ')'} />
        : <circle className="terrain-point" cx={cursor.x} cy={cursor.y} r=".1" />)}
    </svg>
    {placement && <button type="button" className="terrain-aim" data-testid="terrain-aim" ref={target}
      aria-disabled={locked} aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Enter"
      aria-label={tools[placement.tool].label + msg(' · Стрелки и Enter') +
        (cursor ? ' · ' + (brush ? coord(cursor) : position(cursor)) : '')}
      onPointerDown={event => {
        if (locked || !event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const start = pointer(event);
        const active = { id: event.pointerId, start, x: event.clientX, y: event.clientY, points: [] };
        drag.current = active;
        aim(start);
        if (brush) dab(active, start);
        else if (line) setFirst(start);
      }}
      onPointerMove={event => {
        if (!event.isPrimary || locked) return;
        const at = pointer(event);
        aim(at);
        if (brush && drag.current?.id === event.pointerId) dab(drag.current, at);
      }}
      onPointerUp={event => {
        const active = drag.current;
        if (!active || locked || active.id !== event.pointerId) return;
        const at = pointer(event);
        if (brush) {
          dab(active, at);
          if (active.mask !== (difficult ?? fillFog(grid, false))) placement.paint(active.points);
        } else {
          const moved = Math.hypot(event.clientX - active.x, event.clientY - active.y) > 4;
          choose(at, event.currentTarget.getBoundingClientRect().width / cols, moved ? active.start : undefined);
        }
        cancel();
      }}
      onPointerLeave={() => aim(undefined)} onLostPointerCapture={cancel} onPointerCancel={cancel}
      onKeyDown={event => {
        if (locked || !event.key.startsWith('Arrow')) return;
        event.preventDefault();
        const { at, unit } = keyboard(event.currentTarget);
        const step = !brush && !snap && event.altKey ? .1 : 1;
        const x = at.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0);
        const y = at.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0);
        aim(normalize({ x, y }, unit));
      }}
      onClick={event => {
        if (event.detail || locked) return;
        const { at, unit } = keyboard(event.currentTarget);
        aim(at);
        choose(at, unit);
      }} />}
  </>;
}
