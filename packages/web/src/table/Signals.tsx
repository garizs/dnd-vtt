import { msg } from './i18n.ts';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Eraser, Ruler, Send as SendIcon, Undo2, X } from 'lucide-react';
import { coord, defaultGrid, sameCell, type Cell, type View } from '../../../shared/src/table/protocol.ts';
import { clearLine, distance, maxSignalPoints } from '../../../shared/src/table/distance.ts';
import { visibleToken } from '../../../shared/src/table/fog.ts';
import type { Send } from './connection.ts';
import { ToolButton } from './GMHints.tsx';


export type BoardSignals = {
  controls: ReactNode;
  ping?: (cell: Cell) => void;
  points?: Cell[];
  add: (cell: Cell) => void;
};

// Only the GM has hidden tokens. Never derive points from token objects or
// include token IDs, labels or other private fields in a command.
function canShare(view: View, points: Cell[]) {
  return clearLine(points, view.grid ?? defaultGrid, view.fog) && points.every(p =>
    !view.tokens.some(t => t.hidden && sameCell(t, p)) || view.tokens.some(t => !t.hidden && sameCell(t, p)));
}

export function useSignals(view: View, send: Send, disabled: boolean) {
  const [points, edit] = useState<Cell[]>();
  const [warning, warn] = useState('');
  const grid = view.grid ?? defaultGrid;
  const gm = view.activeId != null;
  const blocked = !!(view.paused || view.pendingMove || view.curtain || (gm && view.activeId !== view.locationId));
  const active = !!points && !blocked;
  const update = (next?: Cell[]) => { edit(next); warn(''); };
  const close = () => update();
  useLayoutEffect(close, [view.locationId, view.mapRevision, view.map, view.art?.id, view.fog, grid.cols, grid.rows, blocked]);
  const open = () => { if (!disabled && !blocked) update([]); };
  const undo = () => { if (points?.length && !disabled) update(points.slice(0, -1)); };
  const locked = blocked || disabled;
  const Button = gm ? ToolButton : 'button';
  const reason = view.curtain ? msg('Сначала верните карту игрокам.')
    : gm && view.activeId !== view.locationId ? msg('Линейка доступна в локации, которую видят игроки.')
    : locked ? msg('Дождитесь завершения движения и возобновления игры.') : undefined;
  const controls = <Button type="button" className="ruler-open" data-testid="ruler-open" aria-label={msg("Линейка")}
    aria-keyshortcuts={gm ? 'R' : undefined} aria-pressed={active} disabled={locked}
    title={reason ?? (active ? msg('Закрыть линейку') : msg('Линейка') + (gm ? ' · R' : '') + msg('. Удерживайте клетку, чтобы указать её группе.'))}
    onClick={active ? close : open}><Ruler /><span>{msg('Линейка')}</span></Button>;
  const board: BoardSignals = {
    controls,
    points: active ? points : undefined,
    ping: locked || active ? undefined : cell => {
      if (canShare(view, [cell])) send({ type: 'signal', points: [cell] });
    },
    add(cell) {
      if (!active || locked || points.length >= maxSignalPoints) return;
      if (points.length && sameCell(points.at(-1)!, cell)) return;
      const next = [...points, cell];
      if (!canShare(view, next)) return warn(msg('Выберите открытый путь и видимые цели.'));
      update(next);
    },
  };
  const obscured = active && points.length > 0 && !canShare(view, points);
  const panel = active ? <div className="ruler-panel" data-testid="ruler-panel">
    <div role="status">
      <strong data-testid="ruler-distance">{distance(points, view.alternating)}{msg(' фт')}</strong>
      <small>{warning || (obscured ? msg('Цель скрыта. Измените путь.') : points.length === 0 ? msg('Укажите начало пути.') : points.length === 1
        ? msg('Укажите следующую клетку.') : points.length >= maxSignalPoints ? msg`Максимальное число точек — ${maxSignalPoints}.`
        : msg('Добавьте точки или покажите путь без перемещения.'))}</small>
    </div>
    <Button type="button" data-testid="ruler-undo" disabled={locked || !points.length}
      title={reason ?? (points.length ? msg('Убрать последнюю точку') : msg('Для отмены сначала укажите точку.'))}
      aria-label={msg("Убрать последнюю точку")} onClick={undo}><Undo2 /></Button>
    <Button type="button" data-testid="ruler-clear" disabled={locked || !points.length}
      title={reason ?? (points.length ? msg('Очистить путь') : msg('Путь уже пуст.'))}
      aria-label={msg("Очистить путь")} onClick={() => update([])}><Eraser /></Button>
    <Button type="button" className="primary" data-testid="ruler-send" disabled={locked || points.length < 2 || obscured}
      title={reason ?? (obscured ? msg('Выберите открытый путь.') : points.length < 2 ? msg('Укажите начало и конец пути.')
        : msg('Показать путь группе без перемещения фигур.'))}
      onClick={() => send({ type: 'signal', points }, close)}><SendIcon />{msg('Показать всем')}</Button>
    <button type="button" data-testid="ruler-close" title={msg("Закрыть линейку")} aria-label={msg("Закрыть линейку")}
      onClick={close}><X /></button>
  </div> : undefined;
  return { board, active, controls, panel, open, close, undo };
}

// Aim from the roomy side of the visible board. A phone can be scrolled to a
// different crop than the TV. Neither the direction nor the tip needs a target ID.
function PingPointer({ left, top, author, label }: {
  left: number; top: number; author: string; label: string;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [side, setSide] = useState<{ west: boolean; north: boolean; width?: number }>({
    west: left >= 50, north: top >= 50,
  });
  useLayoutEffect(() => {
    const point = anchor.current!;
    const layer = point.parentElement!;
    const frame = layer.closest('.scroller') ?? layer;
    function place() {
      const p = point.getBoundingClientRect(), board = layer.getBoundingClientRect(), box = frame.getBoundingClientRect();
      const west = p.left - Math.max(board.left, box.left), east = Math.min(board.right, box.right) - p.left;
      const north = p.top - Math.max(board.top, box.top), south = Math.min(board.bottom, box.bottom) - p.top;
      setSide({ west: west >= east, north: north >= south, width: Math.max(west, east) });
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(frame);
    observer.observe(layer);
    frame.addEventListener('scroll', place);
    return () => { frame.removeEventListener('scroll', place); observer.disconnect(); };
  }, [left, top]);
  return <span className="signal-anchor" ref={anchor} style={{ left: left + '%', top: top + '%' }}
    data-west={side.west} data-north={side.north}>
    <svg className="signal-arrow" data-testid="signal-arrow" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M2 2 25 7 16 11 30 25 25 30 11 16 7 25Z" fill="currentColor" stroke="#0b1416" strokeWidth="2.6" />
    </svg>
    <span className="signal-label" style={{ maxWidth: side.width }}><span>{author}</span> · {label}</span>
  </span>;
}

export function SignalLayer({ view, draft }: { view: View; draft?: Cell[] }) {
  const signal = view.signal;
  const points = draft ?? signal?.points;
  const grid = view.grid ?? defaultGrid;
  if (!points?.length || view.paused || view.curtain || view.fogged || !clearLine(points, grid, view.fog)) return null;
  const { cols, rows } = grid;
  const actor = !draft && signal?.from ? view.tokens.find(t => t.id === signal.from) : undefined;
  if (!draft && signal?.from && (!actor || !visibleToken(view.fog, grid, actor))) return null;
  const author = actor?.name ?? msg('Мастер');
  const end = points.at(-1)!;
  const left = (end.x + .5) * 100 / cols;
  const top = (end.y + .5) * 100 / rows;
  // Keep the caption off the final segment unless the map edge leaves no room.
  const previous = points.at(-2);
  const right = previous && previous.x !== end.x && left > 35 && left < 65 ? previous.x > end.x : left >= 50;
  const above = previous && previous.y !== end.y && top > 35 && top < 65 ? previous.y > end.y : top >= 50;
  const route = points.length > 1;
  const line = points.map(p => (p.x + .5) + ',' + (p.y + .5)).join(' ');
  const label = route ? distance(points, view.alternating) + msg(' фт') : coord(end);
  return <div className={'signal-layer' + (draft ? ' draft' : '')} style={{ color: actor?.color ?? (draft ? '#87f4de' : '#ffda7d') }}
    data-testid={draft ? 'ruler-draft' : route ? 'signal-route' : 'signal-ping'}
    role="img" aria-label={(draft ? msg('Линейка') : author) + ' · ' + label}>
    {route && <svg viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={line} stroke="#10191e" strokeWidth=".145" />
      <polyline points={line} stroke="currentColor" strokeWidth=".078" />
      {points.slice(0, -1).map((p, i) => <circle key={i} cx={p.x + .5} cy={p.y + .5} r={i ? .11 : .17}
        fill="currentColor" stroke="#10191e" strokeWidth=".045" />)}
    </svg>}
    <span className={'signal-ring' + (draft || route ? '' : ' pulse')} style={{ left: left + '%', top: top + '%' }} />
    {!draft && !route && <PingPointer {...{ left, top, author, label }} />}
    {!draft && route && <span className="signal-label" style={{
      [right ? 'right' : 'left']: (right ? 100 - left : left) + '%',
      [above ? 'bottom' : 'top']: (above ? 100 - top : top) + '%',
      maxWidth: (right ? left : 100 - left) + '%',
    }}>{author} · {label}</span>}
  </div>;
}
