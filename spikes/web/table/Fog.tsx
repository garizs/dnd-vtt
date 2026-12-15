import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Brush, Check, CloudFog, Eye, EyeOff, Pentagon, RectangleHorizontal, Undo2 } from 'lucide-react';
import { defaultGrid, sameCell, type Cell, type Grid, type View } from '../../src/table/protocol.ts';
import { fillFog, fogPath, paintFog, revealedCells, type FogShape } from '../../src/table/fog.ts';
import type { Send } from './connection.ts';
import './fog.css';

const tools = {
  brush: { label: 'Кисть', icon: Brush, hint: 'Нажмите на клетку или проведите кистью по карте.' },
  rect: { label: 'Прямоугольник', icon: RectangleHorizontal, hint: 'Протяните от одной угловой клетки до противоположной.' },
  polygon: { label: 'Контур', icon: Pentagon, hint: 'Отметьте вершины многоугольника на узлах сетки. Нажмите на первую вершину, чтобы замкнуть контур.' },
};
type Draft = FogShape & {
  mask: string; history: string[]; reveal: boolean; revision: number; mapRevision: number;
};
export type FogPlacement = FogShape & {
  mask?: string; reveal: boolean; locked: boolean;
  vertex: (point: Cell) => void; commit: (mask: string) => void;
};

/** Keep the original revisions for the entire edit. Only Apply writes to the table. */
export function useFogTool(view: View, send: Send, disabled: boolean) {
  const [draft, edit] = useState<Draft>();
  const grid = view.grid ?? defaultGrid;
  const { fogRevision: revision, mapRevision } = view;
  const blocked = revision == null || mapRevision == null || !!view.paused || !!view.pendingMove;
  const close = () => edit(undefined);
  useEffect(close, [view.locationId, view.activeId, view.curtain, blocked]);
  function open() {
    if (blocked || disabled) return;
    edit({ mask: view.fog ?? fillFog(grid, true), history: [], reveal: !!view.fog,
      kind: 'brush', radius: 0, points: [], revision, mapRevision });
  }
  const conflict = !!draft && (draft.revision !== revision || draft.mapRevision !== mapRevision);
  const locked = disabled || conflict;
  function undo() {
    if (!draft || locked) return;
    if (draft.points.length) edit({ ...draft, points: draft.points.slice(0, -1) });
    else if (draft.history.length) edit({ ...draft, mask: draft.history.at(-1)!, history: draft.history.slice(0, -1) });
  }
  const controls = revision != null && <button type="button" className="fog-open" data-testid="fog-open"
    disabled={disabled || blocked} aria-pressed={!!draft} aria-keyshortcuts="F"
    aria-label="Туман войны" title={draft ? 'Отменить правки тумана · Esc' : 'Туман войны · F'} onClick={draft ? close : open}>
    <CloudFog /><span>Туман</span>
  </button>;
  if (!draft || blocked) return { controls, open, close, undo };

  const { kind, radius, reveal, points, history } = draft;
  const preview = points.length >= 3 && !conflict ? paintFog(draft.mask, grid, draft, reveal) : draft.mask;
  const all = fillFog(grid, true);
  const changed = preview !== (view.fog ?? all);
  const unfinished = points.length > 0 && points.length < 3;
  const shown = revealedCells(conflict ? view.fog : preview, grid);
  const total = grid.rows * grid.cols;
  const waiting = view.tokens.filter(t => t.kind === 'hero' && shown && !shown.has(t.y * grid.cols + t.x));
  const privateScene = view.activeId !== view.locationId || view.curtain;
  const commit = (mask: string, nextReveal = reveal) => {
    if (!locked) edit({ ...draft, mask, points: [], reveal: nextReveal,
      history: mask === draft.mask ? history : [...history.slice(-63), draft.mask] });
  };
  const placement: FogPlacement = {
    mask: conflict ? view.fog : preview, kind, radius, reveal, locked, points: conflict ? [] : points,
    commit,
    vertex: point => {
      if (points.length >= 3 && sameCell(point, points[0]!)) commit(preview);
      else if (!points.length || !sameCell(point, points.at(-1)!)) edit({ ...draft, points: [...points, point] });
    },
  };
  const panel = <aside className="panel fog-editor" data-testid="fog-editor">
    <header><h2>Туман войны</h2><b>Черновик</b></header>
    <small className="fog-note"><EyeOff />Изменения видите только вы</small>
    <div className="fog-options" inert={locked}>
      <div className="fog-row" role="group" aria-label="Видимость клеток">
        <button data-testid="fog-reveal" aria-pressed={reveal} disabled={!!points.length}
          onClick={() => edit({ ...draft, reveal: true })}><Eye />Открывать</button>
        <button data-testid="fog-hide" aria-pressed={!reveal} disabled={!!points.length}
          onClick={() => edit({ ...draft, reveal: false })}><EyeOff />Закрывать</button>
      </div>
      <div className="fog-row fog-tools" role="group" aria-label="Инструмент">
        {(['brush', 'rect', 'polygon'] as const).map(tool => {
          const { icon: Icon, label } = tools[tool];
          return <button key={tool} aria-pressed={kind === tool} disabled={!!points.length}
            data-testid={'fog-' + tool} onClick={() => edit({ ...draft, kind: tool })}><Icon />{label}</button>;
        })}
      </div>
      {kind === 'brush' && <div className="fog-width" role="group" aria-label="Ширина кисти в клетках">
        <small>Ширина, клеток</small>
        {[0, 1, 2].map(r => <button key={r} aria-pressed={radius === r}
          onClick={() => edit({ ...draft, radius: r })}>{2 * r + 1}</button>)}
      </div>}
      <p>{tools[kind].hint}</p>
      {kind === 'polygon' && <button data-testid="fog-finish" disabled={points.length < 3}
        onClick={() => commit(preview)}>Замкнуть контур · {points.length}</button>}
      <div className="fog-row">
        <button data-testid="fog-reveal-all" disabled={!!points.length} onClick={() => commit(all, false)}>Открыть всё</button>
        <button data-testid="fog-hide-all" disabled={!!points.length} onClick={() => commit(fillFog(grid, false), true)}>Закрыть всё</button>
      </div>
      <button className="plain" data-testid="fog-undo" aria-keyshortcuts="Control+Z"
        disabled={!points.length && !history.length} onClick={undo}>
        <Undo2 />{points.length ? 'Убрать вершину' : 'Отменить правку'} · Ctrl+Z
      </button>
    </div>
    <header className="fog-count"><strong>Открыто клеток</strong><b>{shown?.size ?? total} из {total}</b></header>
    {conflict ? <>
      <small role="alert">Карта или туман изменились в другом окне. На столе уже новая версия. Этот черновик применить нельзя.</small>
      <button disabled={disabled} onClick={open}>Начать заново</button>
    </> : <>
      {!!waiting.length && <small className="fog-warning" role="status">Под туманом · {waiting.map(t => t.name).join(', ')}.
        {' '}{waiting.length === 1 ? 'Игрок увидит карту на телефоне, когда вы откроете клетку героя.'
          : 'Игроки увидят карту на телефонах, когда вы откроете клетки их героев.'}</small>}
      <small>{privateScene ? 'Игроки увидят изменения при показе карты.' : 'После подтверждения карта обновится на ТВ и телефонах.'}</small>
    </>}
    <div className="actions">
      <button data-testid="fog-cancel" disabled={disabled} onClick={close}>Отмена</button>
      <button className="primary" data-testid="fog-apply" disabled={locked || !changed || unfinished}
        onClick={() => send({ type: 'fog', mask: preview === all ? null : preview,
          revision: draft.revision, mapRevision: draft.mapRevision }, close)}>
        <Check />{privateScene ? 'Сохранить' : 'Применить'}
      </button>
    </div>
  </aside>;
  return { controls, panel, placement, open, close, undo };
}

type Drag = { start: Cell; last: Cell; mask: string; id: number };

/** The board handles no token gestures while this transparent hit target is active. */
export function FogLayer({ grid, mask, master, placement }: {
  grid: Grid; mask?: string; master: boolean; placement?: FogPlacement;
}) {
  const { cols, rows } = grid;
  const pattern = useId();
  const drag = useRef<Drag>(undefined);
  const [stroke, setStroke] = useState<string>();
  const cancel = () => { drag.current = undefined; setStroke(undefined); };
  useEffect(cancel, [placement?.mask, placement?.kind, placement?.locked]);
  const visible = placement ? (placement.locked ? placement.mask : stroke ?? placement.mask) : mask;
  const path = useMemo(() => fogPath(visible, grid), [visible, grid]);
  const points = placement?.points ?? [];
  function point(event: PointerEvent, node = false) {
    const box = event.currentTarget.getBoundingClientRect();
    const snap = (offset: number, span: number, count: number) => {
      const units = offset * count / span;
      return Math.max(0, node ? Math.min(count, Math.round(units)) : Math.min(count - 1, Math.floor(units)));
    };
    return { x: snap(event.clientX - box.left, box.width, cols), y: snap(event.clientY - box.top, box.height, rows) };
  }
  function paint(event: PointerEvent, end = false) {
    const active = drag.current;
    if (!placement || placement.locked || active?.id !== event.pointerId) return;
    const at = point(event);
    if (!sameCell(at, active.last)) {
      const brush = placement.kind === 'brush';
      // Brush samples accumulate. A shrinking rectangle always starts at the pre-drag mask.
      active.mask = paintFog(brush ? active.mask : placement.mask, grid,
        { ...placement, points: [brush ? active.last : active.start, at] }, placement.reveal);
      active.last = at;
      setStroke(active.mask);
    }
    if (end) {
      placement.commit(active.mask);
      cancel();
    }
  }
  return <>
    <svg className={'fog-layer' + (master ? ' master' : '')} data-testid={placement ? 'fog-draft' : 'fog-shared'}
      viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden="true">
      {master && <defs>
        <pattern id={pattern} width="1" height="1" patternUnits="userSpaceOnUse">
          <rect width="1" height="1" fill="#07131e" opacity=".55" />
          <path d="M0 .5L.5 0M0 1L1 0M.5 1L1 .5" stroke="#b0d0db" opacity=".25" strokeWidth=".022" />
        </pattern>
      </defs>}
      <path d={path} fill={master ? `url(#${pattern})` : '#101a20'} shapeRendering="crispEdges" />
      {points.length > 0 && <g fill="none" stroke="#ffda99" strokeWidth=".045">
        <polyline points={points.map(p => p.x + ',' + p.y).join(' ')} />
        {points.length >= 3 && <line x1={points[0]!.x} y1={points[0]!.y}
          x2={points.at(-1)!.x} y2={points.at(-1)!.y} strokeDasharray=".15 .1" />}
        {points.map(({ x, y }, i) => <circle key={i} cx={x} cy={y} r={i ? '.1' : '.15'} fill="#112324" />)}
      </g>}
    </svg>
    {placement && <div className="fog-aim" data-testid="fog-aim" onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || placement.locked) return;
      if (placement.kind === 'polygon') return placement.vertex(point(event, true));
      event.currentTarget.setPointerCapture(event.pointerId);
      const start = point(event);
      const mask = paintFog(placement.mask, grid, { ...placement, points: [start, start] }, placement.reveal);
      drag.current = { start, last: start, mask, id: event.pointerId };
      setStroke(mask);
    }} onPointerMove={event => paint(event)} onPointerUp={event => paint(event, true)}
      onPointerCancel={cancel} onLostPointerCapture={cancel} />}
  </>;
}
