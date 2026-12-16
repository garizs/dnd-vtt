import { useLayoutEffect, useState, type ReactNode } from 'react';
import { Eraser, Ruler, Send as SendIcon, Undo2, X } from 'lucide-react';
import { coord, defaultGrid, sameCell, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { clearLine, distance, maxSignalPoints } from '@vtt/shared/table/distance.ts';
import type { Send } from './connection.ts';
import './signals.css';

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
  const controls = <button type="button" className="ruler-open" data-testid="ruler-open" aria-label="Линейка"
    aria-keyshortcuts={gm ? 'R' : undefined} aria-pressed={active} disabled={locked}
    title={active ? 'Закрыть линейку' : 'Линейка' + (gm ? ' · R' : '') + '. Удерживайте клетку, чтобы указать её группе.'}
    onClick={active ? close : open}><Ruler /><span>Линейка</span></button>;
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
      if (!canShare(view, next)) return warn('Выберите открытый путь и видимые цели.');
      update(next);
    },
  };
  const obscured = active && points.length > 0 && !canShare(view, points);
  const panel = active ? <div className="ruler-panel" data-testid="ruler-panel">
    <div role="status">
      <strong data-testid="ruler-distance">{distance(points, view.alternating)} фт</strong>
      <small>{warning || (obscured ? 'Цель скрыта. Измените путь.' : points.length === 0 ? 'Укажите начало пути.' : points.length === 1
        ? 'Укажите следующую клетку.' : points.length >= maxSignalPoints ? `Максимальное число точек — ${maxSignalPoints}.`
        : 'Добавьте точки или покажите путь без перемещения.')}</small>
    </div>
    <button type="button" data-testid="ruler-undo" disabled={locked || !points.length}
      title="Убрать последнюю точку" aria-label="Убрать последнюю точку" onClick={undo}><Undo2 /></button>
    <button type="button" data-testid="ruler-clear" disabled={locked || !points.length}
      title="Очистить путь" aria-label="Очистить путь" onClick={() => update([])}><Eraser /></button>
    <button type="button" className="primary" data-testid="ruler-send" disabled={locked || points.length < 2 || obscured}
      onClick={() => send({ type: 'signal', points }, close)}><SendIcon />Показать всем</button>
    <button type="button" data-testid="ruler-close" title="Закрыть линейку" aria-label="Закрыть линейку"
      onClick={close}><X /></button>
  </div> : undefined;
  return { board, active, controls, panel, open, close, undo };
}

export function SignalLayer({ view, draft }: { view: View; draft?: Cell[] }) {
  const signal = view.signal;
  const points = draft ?? signal?.points;
  if (!points?.length || view.paused || view.curtain || !clearLine(points, view.grid ?? defaultGrid, view.fog)) return null;
  const { cols, rows } = view.grid ?? defaultGrid;
  const actor = !draft && signal?.from ? view.tokens.find(t => t.id === signal.from && !t.hidden) : undefined;
  const author = actor?.name ?? (signal?.from ? 'Игрок' : 'Мастер');
  const end = points.at(-1)!;
  const left = (end.x + .5) * 100 / cols;
  const top = (end.y + .5) * 100 / rows;
  // Keep the caption off the final segment unless the map edge leaves no room.
  const previous = points.at(-2);
  const right = previous && previous.x !== end.x && left > 35 && left < 65 ? previous.x > end.x : left >= 50;
  const above = previous && previous.y !== end.y && top > 35 && top < 65 ? previous.y > end.y : top >= 50;
  const route = points.length > 1;
  const line = points.map(p => (p.x + .5) + ',' + (p.y + .5)).join(' ');
  const label = route ? distance(points, view.alternating) + ' фт' : coord(end);
  return <div className={'signal-layer' + (draft ? ' draft' : '')} style={{ color: actor?.color ?? (draft ? '#87f4de' : '#ffda7d') }}
    data-testid={draft ? 'ruler-draft' : route ? 'signal-route' : 'signal-ping'}
    role="img" aria-label={(draft ? 'Линейка' : author) + ' · ' + label}>
    {route && <svg viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={line} stroke="#10191e" strokeWidth=".145" />
      <polyline points={line} stroke="currentColor" strokeWidth=".078" />
      {points.slice(0, -1).map((p, i) => <circle key={i} cx={p.x + .5} cy={p.y + .5} r={i ? .11 : .17}
        fill="currentColor" stroke="#10191e" strokeWidth=".045" />)}
    </svg>}
    <span className={'signal-ring' + (draft || route ? '' : ' pulse')} style={{ left: left + '%', top: top + '%' }} />
    {!draft && <span className="signal-label" style={{
      [right ? 'right' : 'left']: (right ? 100 - left : left) + '%',
      [above ? 'bottom' : 'top']: (above ? 100 - top : top) + '%',
      maxWidth: (right ? left : 100 - left) + '%',
    }}>{author} · {label}</span>}
  </div>;
}
