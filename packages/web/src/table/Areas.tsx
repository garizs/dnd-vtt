import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Box, Circle, Cone, Cylinder, Eye, EyeOff, MoveHorizontal, Shapes, X } from 'lucide-react';
import { area, defaultGrid, coord, type Area, type Cell, type Grid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { areaCells, areaPolygon } from '@vtt/shared/table/areas.ts';
import { footprint, fullyVisible } from '@vtt/shared/table/footprint.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { feetPerCell } from '@vtt/shared/table/movement.ts';
import type { Send } from './connection.ts';
import './areas.css';

const shapes = {
  cone: { name: 'Конус', icon: Cone, size: 'Длина' },
  cube: { name: 'Куб', icon: Box, size: 'Ребро' },
  sphere: { name: 'Сфера', icon: Circle, size: 'Радиус' },
  cylinder: { name: 'Цилиндр', icon: Cylinder, size: 'Радиус' },
  line: { name: 'Линия', icon: MoveHorizontal, size: 'Длина' },
};
const radial = (kind: Area['kind']) => kind === 'sphere' || kind === 'cylinder';

/** Count each affected creature once, including each miniature sharing a cell. */
export function areaTargets(tokens: Token[], cells: Cell[]) {
  if (!cells.length) return [];
  const covered = new Set(cells.map(coord));
  return tokens.filter(token => footprint(token).some(cell => covered.has(coord(cell))));
}

// Keep empty fields distinct from zero (a valid coordinate or angle).
function start(revision: number, saved?: Area) {
  return {
    revision,
    kind: saved?.kind ?? 'cone',
    x: String(saved?.origin.x ?? ''), y: String(saved?.origin.y ?? ''),
    // Editor starting values in grid squares, independent of any specific spell.
    size: String(saved?.size ?? 3 * feetPerCell), width: String(saved?.width ?? feetPerCell),
    angle: String(saved?.angle ?? 0),
  };
}
type Draft = ReturnType<typeof start>;
export type AreaPlacement = {
  grid: Grid;
  preview?: Area;
  cells: Cell[];
  directed: boolean;
  change: (fields: Partial<Omit<Draft, 'revision'>>) => void;
};

function read(draft: Draft) {
  const { kind } = draft;
  return area.safeParse({
    kind, size: Number(draft.size), width: kind === 'line' ? Number(draft.width) : feetPerCell,
    angle: radial(kind) ? 0 : Number(draft.angle || NaN),
    origin: { x: Number(draft.x || NaN), y: Number(draft.y || NaN) },
  });
}

/** Only explicit confirmation sends the draft. A second GM can change the shared template meanwhile. */
export function useAreaTool(view: View, send: Send, disabled: boolean) {
  const [draft, edit] = useState<Draft>();
  const grid = view.grid ?? defaultGrid;
  const revision = view.areaRevision;
  const blocked = revision == null || view.paused || !!view.pendingMove;
  useEffect(() => { edit(undefined); }, [view.locationId, view.map, view.activeId, view.curtain, blocked,
    grid.cols, grid.rows, grid.cellPx, grid.offsetX, grid.offsetY]);
  const close = () => edit(undefined);
  const locked = disabled || blocked;
  const controls = revision != null && <div className="area-toolbar">
    <button data-testid="area-open" aria-pressed={!!draft} disabled={locked}
      title={draft ? 'Отменить примерку' : view.area ? 'Изменить область' : 'Примерить область заклинания'}
      onClick={() => edit(draft ? undefined : start(revision, view.area))}>
      <Shapes />{view.area ? shapes[view.area.kind].name + ' · ' + view.area.size + ' фт' : 'Область'}
    </button>
    {view.area && <button className="icon" data-testid="area-clear" title="Снять область" aria-label="Снять область"
      disabled={locked || !!draft} onClick={() => send({ type: 'area', area: null, revision })}><X /></button>}
  </div>;
  if (!draft || blocked) return { controls, close };

  const result = read(draft);
  const errors = new Set(result.error?.issues.map(issue => issue.path.at(-1)));
  if (Number(draft.x) > grid.cols) errors.add('x');
  if (Number(draft.y) > grid.rows) errors.add('y');
  const preview = errors.size ? undefined : result.data;
  const placement: AreaPlacement = {
    grid, preview,
    cells: preview ? areaCells(preview, grid) : [],
    directed: !radial(draft.kind),
    change: fields => edit(previous => previous && { ...previous, ...fields }),
  };
  const panel = <AreaEditor {...{ view, send, disabled, draft, placement, close, errors }} />;
  return { controls, close, panel, placement };
}

function AreaEditor({ view, send, disabled, draft, placement, close, errors }: {
  view: View; send: Send; disabled: boolean; draft: Draft;
  placement: AreaPlacement; close: () => void; errors: Set<PropertyKey | undefined>;
}) {
  const { kind } = draft;
  const { preview, cells, directed, change } = placement;
  const { cols, rows } = placement.grid;
  const open = useMemo(() => revealedCells(view.fog, placement.grid), [view.fog, placement.grid]);
  const targets = areaTargets(view.tokens, cells);
  const conflict = view.areaRevision !== draft.revision;
  const privateScene = view.activeId !== view.locationId || view.curtain;
  function field(key: 'size' | 'width' | 'angle' | 'x' | 'y', label: string, min: number, max: number) {
    return <label>{label}<input data-testid={'area-' + key} type="number" min={min} max={max}
      step={key === 'angle' ? 'any' : 1} placeholder="—" value={draft[key]}
      aria-invalid={errors.has(key) && (key !== 'x' && key !== 'y' || draft[key] !== '')}
      onChange={event => change({ [key]: event.target.value })} /></label>;
  }
  return <aside className="panel area-editor" data-testid="area-editor">
    <header><h2>Область заклинания</h2></header>
    <small className="area-private"><EyeOff />Примерку видите только вы</small>
    <div className="area-shapes" role="group" aria-label="Форма">
      {area.shape.kind.options.map(id => {
        const { name, icon: Icon } = shapes[id];
        return <button key={id} data-testid={'area-kind-' + id} aria-pressed={kind === id}
          onClick={() => change({ kind: id })}><Icon />{name}</button>;
      })}
    </div>
    <div className="area-fields">
      {field('size', shapes[kind].size + ', фт', 1, 999)}
      {kind === 'line' && field('width', 'Ширина, фт', 1, 999)}
      {directed && field('angle', 'Угол, °', 0, 360)}
    </div>
    <div className="area-origin">
      <strong>{kind === 'cube' ? 'Центр грани' : directed ? 'Начало' : 'Центр'}</strong>
      {field('x', 'X → 0–' + cols, 0, cols)}
      {field('y', 'Y ↓ 0–' + rows, 0, rows)}
    </div>
    <p>Нажмите на пересечение линий сетки.{directed && ' Потяните от него, чтобы задать направление. 0° — вправо, 90° — вниз.'}</p>
    {((errors.has('x') && draft.x !== '') || (errors.has('y') && draft.y !== '')) &&
      <small role="alert">Укажите целые координаты в пределах сетки.</small>}
    {(errors.has('size') || errors.has('width')) && <small role="alert">Размер в футах — целое число от 1 до 999.</small>}
    {errors.has('angle') && <small role="alert">Угол от 0° до 360°, не включая 360°.</small>}
    <header className="area-count"><strong>В области <b>{targets.length}</b></strong><small>Клеток {cells.length}</small></header>
    <div className="area-targets" data-testid="area-targets">
      {!targets.length && <p>{preview ? 'Никого не задевает' : 'Укажите точку и размер области'}</p>}
      {targets.map(token => <div key={token.id}>
        <small>{coord(token)}</small><span>{token.name}</span>
        {token.hidden ? <small><EyeOff />Скрыт</small>
          : !fullyVisible(token, placement.grid, open) && <small><EyeOff />В тумане</small>}
      </div>)}
    </div>
    <p>Урон и другие эффекты примените вручную.</p>
    {conflict ? <small role="alert">Область изменилась в другом окне. Закройте примерку и откройте её заново.</small>
      : privateScene ? <small>Игроки увидят область при открытии карты.</small>
      : view.area && <small>Игроки видят прежнюю область до замены.</small>}
    <div className="actions">
      <button data-testid="area-cancel" disabled={disabled} onClick={close}>Отмена</button>
      <button className="primary" data-testid="area-show" disabled={!preview || disabled || conflict}
        onClick={() => preview && send({ type: 'area', area: preview, revision: draft.revision }, close)}>
        <Eye />{privateScene ? 'Сохранить на карте' : 'Показать игрокам'}
      </button>
    </div>
  </aside>;
}

/** This layer intercepts the pointer even above a token. Never start a move while aiming. */
export function AimArea({ grid: { cols, rows }, directed, change }: AreaPlacement) {
  const drag = useRef<Cell | null>(null);
  function point(event: PointerEvent) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * cols / rect.width, y: (event.clientY - rect.top) * rows / rect.height };
  }
  function snap(p: Cell) {
    return { x: Math.max(0, Math.min(cols, Math.round(p.x))), y: Math.max(0, Math.min(rows, Math.round(p.y))) };
  }
  function aim(event: PointerEvent) {
    if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const p = point(event);
    if (!directed) {
      const { x, y } = snap(p);
      change({ x: String(x), y: String(y) });
    } else {
      const dx = p.x - drag.current.x, dy = p.y - drag.current.y;
      if (Math.hypot(dx, dy) > .75) change({ angle: String((Math.round(Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360) });
    }
  }
  return <div className="area-aim" onPointerDown={event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = snap(point(event));
    change({ x: String(drag.current.x), y: String(drag.current.y) });
  }} onPointerMove={aim} onPointerUp={aim} onLostPointerCapture={() => { drag.current = null; }} />;
}

export function AreaLayer({ grid, template, cells, draft }: { grid: Grid; template: Area; cells: Cell[]; draft: boolean }) {
  const { kind, size, origin } = template;
  const outline = radial(kind)
    ? <circle cx={origin.x} cy={origin.y} r={size / feetPerCell} />
    : <polygon points={areaPolygon(template).map(p => p.x + ',' + p.y).join(' ')} />;
  return <svg className="area-layer" data-testid={draft ? 'area-draft' : 'area-shared'}
    viewBox={`0 0 ${grid.cols} ${grid.rows}`} preserveAspectRatio="none" role="img" aria-label={shapes[kind].name + ' · ' + size + ' фт'}>
    {cells.length > 512
      ? <path className="area-cell" d={cells.map(p => `M${p.x} ${p.y}h1v1h-1Z`).join('')} />
      : cells.map(p => <rect className="area-cell" key={coord(p)} x={p.x} y={p.y} width="1" height="1" />)}
    <g fill="none" strokeLinejoin="round">
      <g stroke="#361d22" strokeWidth=".095">{outline}</g>
      <g stroke="#fff1db" strokeWidth=".047" strokeDasharray={draft ? '.17 .09' : undefined}>{outline}</g>
    </g>
    <circle cx={origin.x} cy={origin.y} r=".115" fill="#ff754d" stroke="#fff1db" strokeWidth=".045" />
  </svg>;
}
