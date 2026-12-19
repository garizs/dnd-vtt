import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  Brush, Check, ChevronLeft, Eraser, Eye, FolderOpen, Footprints, Minus, Scan,
  Monitor, Mountain, PaintBucket, Pentagon, Pipette, Plus, RectangleHorizontal, Redo2, Save, Undo2, X,
} from 'lucide-react';
import { coord, defaultGrid, sameCell, type Cell, type Token, type View } from '../../../shared/src/table/protocol.ts';
import { fits, span } from '../../../shared/src/table/footprint.ts';
import { planMove, spansWall } from '../../../shared/src/table/movement.ts';
import { visibleCell } from '../../../shared/src/table/fog.ts';
import { spansExcluded, spansRelief, visibleRelief, type Relief } from '../../../shared/src/table/relief.ts';
import { msg } from './i18n.ts';
import { currentMap, type Send } from './connection.ts';
import { loadRelief, ReliefLibraryError, saveRelief } from './relief-library.ts';
import { routePortion } from './route-portion.ts';
import { assignEdges, atHeight, edgeCells, fillHeight, obstacle, paintHeight, stamp, strokeEdges, zoneAt, type Edit } from './relief-draft.ts';
import { edgeNames, routeNote, signedFeet } from './ReliefInk.tsx';
import { ReliefAim, type Gesture, type Tool, type Trial } from './ReliefAim.tsx';
import { excludeCells, resizeBox, suggestedBounds } from './relief-bounds.ts';
import './relief.css';

const boundaries = {
  bounds: msg('Границы поля'), exclude: msg('Исключить рамкой'), 'exclude-polygon': msg('Исключить контуром'), restore: msg('Вернуть клетки'),
};

const instruments = {
  brush: { icon: Brush, label: msg('Кисть'), hint: msg('Колесо меняет размер, правая кнопка стирает. Alt и щелчок берут высоту клетки.') },
  polygon: { icon: Pentagon, label: msg('Контур'), hint: msg('Обведите зону мышью или отметьте углы по очереди. Нажмите на первую точку, чтобы замкнуть контур.') },
  rect: { icon: RectangleHorizontal, label: msg('Рамка'), hint: msg('Протяните прямоугольник между клетками или укажите два угла.') },
  fill: { icon: PaintBucket, label: msg('Заливка'), hint: msg('Нажмите внутри области. Заливка остановится у стены, перехода или другой высоты.') },
  erase: { icon: Eraser, label: msg('Ластик'), hint: msg('Вернуть высоту к нулю. Стены, туман и трудная местность сохранятся.') },
};
const edgeTools = ['gentle', 'steep', 'ledge', 'cliff', 'stairs', 'pass', 'clear'] as const;
const quickEdges = ['gentle', 'ledge', 'pass'] as const;
const directions = ['pass', 'forward', 'back', 'ask'] as const;
const hints = {
  ledge: msg('Пеший маршрут пройдёт в обход.'), cliff: msg('Пеший переход закрыт в обе стороны.'),
  stairs: msg('Откроет проход по лестнице.'), gentle: msg('Обычный пеший переход.'),
  steep: msg('Расход как на трудной местности.'), pass: msg('Стены и закрытые двери останутся на месте.'),
  forward: msg('Вправо через вертикаль, вниз через горизонталь.'),
  back: msg('Влево через вертикаль, вверх через горизонталь.'),
  ask: msg('До разрешения мастера путь идёт в обход.'),
  clear: msg('Убрать переход, сохранив высоты.'),
};
const empty: Relief = { heights: {}, edges: {} };
type Pending = { candidate: Edit; message: string; confirm: string };
type Draft = Gesture & {
  tab: 'height' | 'edge' | 'field';
  revision: number; value: Relief; past: Relief[]; future: Relief[];
  height: string; notice?: string; pending?: Pending;
  side: number; from?: Cell; to?: Cell; hero?: string;
};
export type ReliefPlacement = { tool: 'relief'; layer: ReactNode; toolbar: ReactNode; preview?: View };

function probe(view: View, draft: Draft, actor: Token | undefined, value: Relief) {
  const grid = view.grid ?? defaultGrid;
  const { side, from, to } = draft;
  const start = actor && { x: actor.x, y: actor.y } || from;
  const trial: Trial = { from: start, to, side: actor ? span(actor) : side };
  if (!start || !to) return { trial };
  // PHB 2014 pp. 191–192, SRD 5.1 p. 92. The anchor is the upper left
  // corner. The probe's nominal speed is irrelevant outside the turn order.
  const sample: Token = actor ?? {
    ...start, id: 'trial', kind: 'hero', name: '', portrait: null, color: '#68dcca',
    movement: { speed: 1, spent: 0 },
    figure: { size: side >= 4 ? 'gargantuan' : side === 3 ? 'huge' : side === 2 ? 'large' : 'medium',
      space: side >= 4 ? side : undefined, side: 'party', facing: 0 },
  };
  const ground = { ...view.ground, relief: value };
  const tokens = actor ? view.tokens : view.tokens.filter(t => !sameCell(t, start));
  const fog = actor ? view.fog : undefined;
  const plan = fits(sample, grid) && !spansWall(sample, start, grid, ground)
    ? planMove(tokens, sample, actor ? view.turn : null, to, false, grid, fog,
      { ground, alternating: view.alternating, strictness: view.strictness }) : undefined;
  const path = plan?.path;
  trial.cells = path?.cells;
  // Replay the same legal stopping points as the phone, including edited
  // (not yet applied) transitions and the selected hero's personal roster.
  if (actor && plan) trial.player = { actor, plan, view: { ...view, ground, self: actor.id } };
  const portion = trial.player && routePortion(trial.player.plan, trial.player.view, trial.player.actor);
  trial.hit = obstacle(value, start, to, trial.side, grid, fog)?.key;
  return { trial, plan, path, portion, note: routeNote(value, start, to, trial.side, grid, fog, trial.cells) };
}

function EdgeGlyph({ kind }: { kind: typeof edgeTools[number] }) {
  const strokes = {
    ledge: 'M2 14h5V10h5V6h5V2h5', cliff: 'M2 5h20M2 8h20M4 8v5m5-5v5m6-5v5m5-5v5',
    gentle: 'M2 13 22 5', steep: 'M6 15 18 2m-7 8 4 4m-1-7 4 4', stairs: 'M2 15h6V9h6V3h8',
    pass: 'M1 9h3m3 0h3m3 0h3m3 0h3', clear: 'M6 3l12 12m0-12L6 15',
  };
  return <svg aria-hidden="true" viewBox="0 0 24 18" className={'relief-icon ' + kind}>
    <path d={strokes[kind]} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </svg>;
}

function Templates({ view, value, locked, restore }: { view: View; value: Relief; locked: boolean; restore: (v: Relief) => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  async function run(save: boolean) {
    if (busy || locked) return;
    setBusy(true);
    setResult('');
    try {
      if (save) {
        await saveRelief(view, value);
        setResult(msg('Разметка сохранена в библиотеке.'));
      } else {
        const template = await loadRelief(view);
        if (template) restore(template);
        else setResult(msg('Для этой карты и сетки ещё нет сохранённого рельефа.'));
      }
    } catch (error) {
      setResult(error instanceof ReliefLibraryError ? error.message : msg('Не удалось прочитать разметку. Проверьте связь со столом и попробуйте ещё раз.'));
    } finally {
      setBusy(false);
      setOverwrite(false);
    }
  }
  return <details className="relief-library">
    <summary>{msg('Разметка в библиотеке')}</summary>
    <p>{overwrite ? msg('Сохранить текущий черновик вместо прежней разметки в библиотеке?')
      : msg('Сохраняет сетку и рельеф для новых локаций с этой картой. Сохранение пустого слоя удаляет шаблон.')}</p>
    <div className="actions">
      <button type="button" data-testid="relief-save" disabled={busy || locked}
        onClick={() => overwrite ? void run(true) : setOverwrite(true)}>
        <Save />{overwrite ? msg('Подтвердить') : msg('Сохранить')}</button>
      <button type="button" data-testid="relief-load" disabled={busy || locked}
        onClick={() => overwrite ? setOverwrite(false) : void run(false)}>
        <FolderOpen />{overwrite ? msg('Отмена') : msg('Загрузить')}</button>
    </div>
    {result && <small role="status">{result}</small>}
  </details>;
}

export function useReliefTool(view: View, send: Send, disabled: boolean) {
  const [draft, edit] = useState<Draft>();
  const [saved, setSaved] = useState(false);
  const sidebar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (sidebar.current) sidebar.current.scrollTop = 0;
  }, [draft?.tab, draft?.tool === 'check']);
  const { terrainRevision: revision, mapRevision } = view;
  const blocked = revision == null || mapRevision == null || !!view.paused || !!view.pendingMove;
  const close = () => { edit(undefined); setSaved(false); };
  useEffect(close, [view.locationId, view.activeId, view.curtain, mapRevision, blocked]);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3500);
    return () => clearTimeout(timer);
  }, [saved]);
  function open() {
    if (disabled || blocked) return;
    setSaved(false);
    edit({ revision, value: view.terrain?.relief ?? empty, past: [], future: [], height: '10',
      tab: 'height', tool: 'brush', edge: 'ledge', radius: 0, points: [], perimeter: false, side: 1 });
  }
  const controls = revision != null && <div className="relief-shortcut">
    <button type="button" className="terrain-open relief-open" data-testid="relief-open"
      aria-pressed={!!draft} aria-label={msg('Рельеф')} disabled={disabled || blocked}
      title={draft ? msg('Отменить изменения · Esc') : msg('Рельеф · Высоты, уступы и проходы')} onClick={draft ? close : open}>
      <Mountain /><span>{msg('Рельеф')}</span>
    </button>
    {saved && <small className="relief-saved" role="status" data-testid="relief-saved"><Check />{msg('Рельеф сохранён')}</small>}
  </div>;
  if (!draft || blocked) return { controls, active: undefined };
  const { tool, tab, height, radius, edge, perimeter, points, pending, value, past, future, side, hero } = draft;
  const conflict = revision !== draft.revision;
  const locked = disabled || conflict || !!pending;
  const grid = view.grid ?? defaultGrid;
  const current = pending?.candidate.value ?? value;
  const checking = tool === 'check';
  const roster = view.preview?.tokens.filter(t => t.kind === 'hero') ?? [];
  const actor = checking && hero && roster.some(t => t.id === hero) ? view.tokens.find(t => t.id === hero) : undefined;
  const seen = actor && view.heroSight?.[actor.id];
  const masks = actor && view.heroMasks?.[actor.id];
  const preview = actor && view.preview && seen
    ? { ...view.preview, tokens: view.preview.tokens.filter(t => seen.includes(t.id)),
      turn: view.preview.turn && seen.includes(view.preview.turn) ? view.preview.turn : null,
      sightMask: masks?.sightMask, brightMask: masks?.brightMask }
    : actor ? view.preview : undefined;
  const source = preview ?? view;
  const relief = preview ? visibleRelief(current, grid, preview.fog) ?? empty : current;
  const { trial, path, plan, portion, note } = checking ? probe(source, draft, actor, relief) : {};
  const polygon = tool === 'polygon' || tool === 'exclude-polygon';
  const blockedToken = view.tokens.find(t => spansRelief(value, t, span(t)));
  const byPass = directions.some(dir => dir === edge);
  const valid = !!height && Number.isInteger(Number(height)) && Math.abs(Number(height)) <= 100000;

  function update(fields: Partial<Draft>) {
    edit(prev => prev && { ...prev, notice: undefined, ...fields });
  }
  function choose(next: Tool, fields?: Partial<Draft>) {
    update({ tool: next, points: [], from: undefined, to: undefined, hero: undefined, ...fields });
  }
  function setHeight(next: string) {
    const preserve = tool === 'fill' || tool === 'rect' || tool === 'polygon';
    choose(preserve ? tool : 'brush', { height: next, points: preserve ? points : [] });
  }
  async function suggest() {
    const original = draft;
    try {
      const source = await currentMap();
      // The private asset's id and the current rendering's id intentionally
      // differ. A location or map change invalidates this draft by identity.
      const bounds = await suggestedBounds(source, grid);
      edit(prev => prev && prev === original ? bounds ? { ...prev, points: [], pending: {
        candidate: { value: { ...prev.value, bounds } },
        message: msg('Проверьте предложенные границы. Затем можно перетащить любой край.'), confirm: msg('Принять'),
      } } : { ...prev, notice: msg('Явной рамки нет. Укажите границы прямоугольником.') } : prev);
    } catch {
      edit(prev => prev && prev === original ? { ...prev, notice: msg('Не удалось прочитать изображение. Укажите границы вручную.') } : prev);
    }
  }
  function record(next: Relief) {
    if (next === value) return update({ points: [], notice: msg('Разметка уже совпадает.') });
    update({ value: next, past: [...past.slice(-39), value], future: [], points: [], pending: undefined });
  }
  function stage(candidate: Edit, contour = false) {
    if (candidate.value === value) return record(value);
    const { exposed, removed, flood } = candidate;
    if (contour || flood || removed?.length) {
      const loss = removed?.slice(0, 3).map(key =>
        edgeNames[value.edges[key]!] + ' ' + edgeCells(key).map(coord).join('–')).join(', ');
      const text = [contour && msg('Заполнить выделенный контур?'), flood && msg`Заливка затронет клеток — ${flood}.`,
        exposed && msg('Область выходит к краю карты. Проверьте границу.'),
        removed?.length && msg`Исчезнут переходы на прежнем краю — ${removed.length}. Проверьте красные отметки (${loss}${removed.length > 3 ? '…' : ''}).`].filter(Boolean).join(' ');
      update({ pending: { candidate, message: text, confirm: msg('Принять') }, points: [] });
    } else record(candidate.value);
  }
  function undo() {
    if (disabled || conflict) return;
    if (pending) update({ pending: undefined });
    else if (points.length) update({ points: points.slice(0, -1) });
    else if (past.length) update({ value: past.at(-1), past: past.slice(0, -1), future: [...future, value] });
  }
  function redo() {
    if (!locked && future.length) update({ value: future.at(-1), future: future.slice(0, -1), past: [...past, value], points: [] });
  }
  function apply() {
    if (blockedToken || locked || !past.length || points.length || revision == null || mapRevision == null) return;
    send({ type: 'terrain', revision, mapRevision, change: { kind: 'relief', relief: value } }, () => {
      edit(undefined);
      setSaved(true);
    });
  }
  function plot(active: Tool, track: Cell[], stroke = false) {
    if (locked) return;
    const last = track.at(-1)!;
    if (active === 'sample') return setHeight(String(atHeight(value, last)));
    if (active === 'check') {
      if (actor && !visibleCell(preview?.fog, grid, last)) return update({ notice: msg('Эта клетка закрыта туманом.') });
      if (actor) return update({ to: last });
      if (stroke) return update({ from: track[0], to: last });
      if (!trial?.from || trial.to) return update({ from: last, to: undefined });
      return update({ to: last });
    }
    if (active === 'edge' && perimeter) {
      const { keys } = zoneAt(value, last, grid);
      if (!keys.length) return update({ notice: msg('Здесь нет перепада высот. Выберите линию или закрасьте зону.') });
      return stage(assignEdges(value, keys, edge));
    }
    if (active === 'edge' || active === 'rect' || active === 'bounds' || active === 'exclude' || active === 'restore') {
      const start = points[0] ?? (stroke ? track[0] : undefined);
      if (!start) return update({ points: [last] });
      if (active === 'edge') {
        const keys = strokeEdges(start, last, grid);
        if (!keys.length) return update({ points: [], notice: msg('Проведите линию по границе соседних клеток.') });
        return stage(assignEdges(value, keys, edge));
      }
      if (active === 'bounds') return record({ ...value, bounds: resizeBox(start, last, value.bounds) });
      if (active === 'exclude' || active === 'restore') {
        const cells = stamp(grid, { kind: 'rect', points: [start, last], radius: 0 });
        return record(excludeCells(value, cells, active === 'restore'));
      }
      track = [start, last];
    }
    if (active !== 'erase' && active !== 'exclude-polygon' && !valid) return update({ notice: msg('Укажите целую высоту от −100 000 до 100 000 фт.') });
    if (active === 'fill') return stage(fillHeight(value, last, Number(height), grid, view.ground?.blocked));
    if (active === 'polygon' || active === 'exclude-polygon') {
      const next = [...points, ...track];
      if (!stroke && (points.length < 3 || !sameCell(last, points[0]!))) return update({ points: next });
      if (next.length < 3) return update({ points: next });
      track = next;
    }
    const cells = stamp(grid, { kind: active === 'erase' ? 'brush' : active === 'exclude-polygon' ? 'polygon' : active, radius, points: track });
    if (!cells.length) return update({ points: [], notice: msg('В контур не попали центры клеток.') });
    if (active === 'exclude-polygon') return stage({ value: excludeCells(value, cells, false) }, true);
    stage(paintHeight(value, cells, active === 'erase' ? 0 : Number(height)), active === 'polygon');
  }
  const layer = <ReliefAim {...draft} {...{ relief, grid, locked, trial }} tokens={source.tokens} select={plot}
      difficult={source.ground?.difficult} fog={preview?.fog} removed={pending?.candidate.removed} resize={n => update({ radius: n })}
      sample={n => choose('brush', { height: String(n), tab: 'height' })} />;
  const hint = tool === 'check'
    ? (actor || (trial?.from && !trial.to) ? msg('Укажите цель на карте.') : msg('Укажите начало и цель. Пробная фигура не расходует движение.'))
    : tool === 'sample' ? msg('Выберите клетку, чтобы взять её высоту для кисти.')
    : tool === 'edge' ? hints[edge] + ' ' + (perimeter ? msg('Нажмите внутри зоны.')
      : points.length ? msg('Укажите конец линии.') : msg('Протяните линию по краю клеток.'))
    : tool === 'bounds' ? msg('Укажите два угла поля. Для коррекции перетащите клетку на краю рамки.')
    : tool === 'exclude' || tool === 'restore' ? msg('Выделите прямоугольник на карте. Исходная иллюстрация сохранится.')
    : instruments[tool === 'exclude-polygon' ? 'polygon' : tool].hint;

  function switchTab(next: Draft['tab']) {
    choose(next === 'field' ? 'bounds' : next === 'edge' ? 'edge' : 'brush',
      { tab: next, perimeter: false });
  }
  const toolbar = <>
    <div className="relief-history">
      <button type="button" className="icon" data-testid="relief-undo" title={msg('Отменить правку · Ctrl+Z')}
        disabled={disabled || conflict || (!points.length && !past.length && !pending)} onClick={undo}>
        <Undo2 /></button>
      <button type="button" className="icon" data-testid="relief-redo" title={msg('Повторить правку')}
        disabled={!future.length || locked || !!points.length} onClick={redo}><Redo2 /></button>
    </div>
    <div className="relief-modes" inert={locked}>
      <button data-testid="relief-field" aria-pressed={!checking && tab === 'field'}
        onClick={() => switchTab(!checking && tab === 'field' ? 'height' : 'field')}
        title={msg('Границы, исключения, библиотека и показ на ТВ')} aria-label={msg('Игровое поле')}>
        <Scan /><span>{msg('Поле')}</span>
      </button>
      <button data-testid="relief-check" aria-pressed={checking && !actor}
        onClick={() => choose('check')} title={msg('Проверить пробной фигурой')} aria-label={msg('Проверить маршрут')}>
        <Footprints /><span>{msg('Проверить маршрут')}</span>
      </button>
      <button data-testid="relief-player" aria-pressed={!!actor} disabled={!roster.length}
        title={roster.length ? msg('Проверить маршрут глазами героя') : msg('В этой локации пока нет героев')}
        aria-label={msg('Вид игрока')} onClick={() => actor ? switchTab(tab) : choose('check', { hero: roster[0]?.id })}>
        <Eye /><span>{msg('Вид игрока')}</span>
      </button>
    </div>
  </>;
  const placement: ReliefPlacement = { tool: 'relief', preview, toolbar, layer };
  function shape(key: keyof typeof instruments) {
    const { icon: Icon, label, hint: title } = instruments[key];
    return <button key={key} data-testid={'relief-' + key} title={title}
      onClick={() => choose(key)} aria-pressed={tool === key}><Icon />{label}</button>;
  }
  const width = radius * 2 + 1;
  const recentEdge = tool !== 'edge' && edge !== 'clear' && past.length > 0
    && Object.values(value.edges).includes(edge);
  const panel = <aside className="panel relief-editor" data-testid="relief-editor" data-checking={checking}>
    <header>
      <h2>{checking ? msg('Маршрут') : tab === 'field' ? msg('Игровое поле') : msg('Рельеф')}</h2>
      <button type="button" className="icon" data-testid="relief-close" aria-label={msg('Выйти без применения')}
        title={msg('Выйти без применения · Esc')} onClick={close}><X /></button>
    </header>
    <div className="relief-fields" inert={locked} ref={sidebar}>
      {checking || tab === 'field'
        ? <button className="relief-back" data-testid="relief-back" onClick={() => switchTab(checking ? tab : 'height')}>
          <ChevronLeft />{checking && tab === 'field' ? msg('К настройкам поля') : msg('К рельефу')}</button>
        : <div className="relief-tabs" role="group" aria-label={msg('Режим разметки')}>
          <button data-testid="relief-tab-height" aria-pressed={tab === 'height'} onClick={() => switchTab('height')}>{msg('Высота')}</button>
          <button data-testid="relief-tab-edge" aria-pressed={tab === 'edge'} onClick={() => switchTab('edge')}>{msg('Преграды')}</button>
        </div>}
      {!checking && tab === 'height' && <>
        <div className="relief-shapes" role="group" aria-label={msg('Инструменты зон высоты')}>
          {shape('brush')}{shape('polygon')}{shape('erase')}
          {shape('rect')}{shape('fill')}
        </div>
        <div className="relief-height">
          <div className="relief-tools-header">
            <label htmlFor="relief-height">{msg('Высота зоны')}</label>
            <button type="button" data-testid="relief-sample" aria-pressed={tool === 'sample'}
              onClick={() => choose(tool === 'sample' ? 'brush' : 'sample')}
              title={msg('Взять высоту с карты · Alt и щелчок')}><Pipette />{msg('Взять с карты')}</button>
          </div>
          <div className="relief-stepper">
            <button aria-label={msg('Понизить на 5 фт')} onClick={() => setHeight(String(Math.max(-100000, (Number(height) || 0) - 5)))}><Minus /></button>
            <div className="relief-number">
              <input id="relief-height" type="number" min="-100000" max="100000" step="1"
                aria-invalid={!valid} data-testid="relief-height" value={height} onFocus={e => e.currentTarget.select()} onChange={e => setHeight(e.target.value)} />
              <span aria-hidden="true">{valid ? signedFeet(Number(height)) : msg('Введите высоту')}</span>
            </div>
            <button aria-label={msg('Повысить на 5 фт')} onClick={() => setHeight(String(Math.min(100000, (Number(height) || 0) + 5)))}><Plus /></button>
          </div>
          <small>{valid ? msg('Базовая высота 0 фт') : msg('Целое число от −100 000 до 100 000 фт')}</small>
        </div>
        {(tool === 'brush' || tool === 'erase') && <label className="relief-radius">
          <span>{msg('Размер кисти')}</span>
          <input type="range" value={radius} min={0} max={6} data-testid="relief-radius"
            onChange={e => update({ radius: Number(e.target.value) })} />
          <output>{width === 1 ? msg('1 клетка') : width === 3 ? msg('3 клетки') : msg`${width} клеток`}</output>
        </label>}
      </>}
      {!checking && tab !== 'field' && <div className="relief-edge-section">
        <div className="relief-tools-header">
          <strong>{tab === 'height' ? msg('Край зоны') : msg('Переходы')}</strong>
          {(tool === 'edge' || tab === 'edge') && <label className="check"><input type="checkbox" data-testid="relief-perimeter" checked={perimeter}
            onChange={e => choose('edge', { perimeter: e.target.checked })}/>{msg('Весь край зоны')}</label>}
        </div>
        <div className="relief-edges" role="group" aria-label={msg('Переходы на краю зоны')}>
          {(tab === 'edge' ? edgeTools : quickEdges).map(kind => {
            const label = kind === 'clear' ? msg('Стереть край') : edgeNames[kind];
            const selected = kind === edge || (kind === 'pass' && byPass);
            return <button key={kind} data-testid={'relief-' + (kind === 'pass' ? 'passage' : kind)} title={hints[kind]}
              aria-pressed={tool === 'edge' && selected} data-recent={selected && recentEdge}
              onClick={() => choose('edge', { edge: kind, perimeter: tool === 'edge' && perimeter })}>
              <EdgeGlyph kind={kind}/>{label}
            </button>;
          })}
        </div>
      {tool === 'edge' && byPass && <select data-testid="relief-direction" aria-label={msg('Направление и условие прохода')}
        value={edge} onChange={e => update({ edge: e.target.value as Gesture['edge'] })}>
        {directions.map(dir => <option key={dir} value={dir}>{dir === 'pass' ? msg('В обе стороны') : edgeNames[dir]}</option>)}
      </select>}
      </div>}
      {checking && <div className="relief-probe">
        <label>{msg('Вид игрока')}<select data-testid="relief-view" value={hero ?? ''}
          onChange={e => choose('check', { hero: e.target.value })}>
          <option value="">{msg('Пробная фигура')}</option>
          {roster.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>
        {!actor && <label>{msg('Размер фигуры')}<select data-testid="relief-size" value={side}
          onChange={e => update({ side: Number(e.target.value) })}>
          {Array.from({ length: 8 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} × {n}</option>)}
        </select></label>}
        {trial?.from && trial.to && <div className="relief-result" role="status" data-testid="relief-result"
          data-cost={path?.cost ?? 'none'} data-path={JSON.stringify(path?.cells ?? [])}>
          <strong>{coord(trial.from)} → {coord(trial.to)} · {path ? msg`${path.cost} фт` : msg('Нет пути')}</strong>
          {actor && plan?.mine && <small>{msg`Доступно ${plan.remaining} фт`}
            {path && (path.cost <= plan.remaining ? msg` · останется ${plan.remaining - path.cost} фт`
              : msg` · не хватает ${path.cost - plan.remaining} фт`)}</small>}
          {portion && plan && <small data-testid="relief-stop">{msg`В этот ход до ${coord(portion.at)} · ${portion.cost} фт · останется ${plan.remaining - portion.cost} фт`}</small>}
          {note && <small>{note}</small>}
          {plan?.reason === 'occupied' && <small>{msg('Конечная клетка занята.')}</small>}
        </div>}
      </div>}
      {!checking && tab === 'field' && <>
      <label className="check"><input type="checkbox" data-testid="relief-show" checked={!!value.show}
        onChange={e => record({ ...value, show: e.target.checked || undefined })} /><Monitor />{msg('Показать рельеф на ТВ')}</label>
      <details className="relief-board">
        <summary>{msg('Игровое поле и исключения')}</summary>
        <div className="relief-edges">
          {(Object.keys(boundaries) as (keyof typeof boundaries)[]).map(key =>
            <button key={key} data-testid={'relief-' + key} aria-pressed={tool === key}
              onClick={() => choose(key)}>{boundaries[key]}</button>)}
          {view.art && <button data-testid="relief-suggest" onClick={() => void suggest()}>{msg('Найти границы')}</button>}
          <button data-testid="relief-bounds-reset" disabled={!value.bounds} onClick={() => record({ ...value, bounds: undefined })}>
            {msg('Сбросить границы')}</button>
        </div>
        <small>{msg('Заштрихованные участки недоступны для фигур. Исходная карта сохраняется.')}</small>
      </details>
      {view.art && <Templates view={view} value={value} locked={locked}
        restore={saved => update({ pending: { candidate: { value: saved },
          message: msg('Заменить черновик разметкой из библиотеки?'), confirm: msg('Загрузить') } })} />}
      </>}
      {polygon && <button data-testid="relief-finish" disabled={points.length < 3}
        onClick={() => plot(tool, [points[0]!])}><Check />{msg`Замкнуть контур · ${points.length}`}</button>}
      <p className="relief-hint">{hint}</p>
    </div>
    <div className="relief-footer">
      {conflict ? <><p role="alert">{msg('Эта карта изменена в другом окне. Откройте свежую версию.')}</p>
        <button onClick={open}>{msg('Обновить')}</button></> : pending ? <>
        <p role="status">{pending.message}</p>
        <div className="actions">
          <button data-testid="relief-decline" onClick={() => update({ pending: undefined })}>{msg('Отмена')}</button>
          <button className="primary" data-testid="relief-accept" onClick={() => record(pending.candidate.value)}>{pending.confirm}</button>
        </div>
      </> : <>
        {blockedToken && <p role="alert">{spansExcluded(value, blockedToken, span(blockedToken))
          ? msg`Вне поля осталась фигура «${blockedToken.name}». Верните клетки или переместите фигуру перед разметкой.`
          : msg`Преграда пересекает фигуру «${blockedToken.name}». Сдвиньте преграду или переместите фигуру перед разметкой.`}</p>}
        {draft.notice && <p role="status">{draft.notice}</p>}
        <button className="primary wide" data-testid="relief-apply"
          title={msg('Сохранить всю разметку и вернуться за стол')}
          disabled={disabled || !!blockedToken || !past.length || !!points.length} onClick={apply}>{msg('Применить')}</button>
        <button className="relief-cancel" data-testid="relief-cancel" onClick={close}>{msg('Отмена')}</button>
        {points.length > 0 && <small>{msg('Завершите линию или нажмите Ctrl+Z.')}</small>}
      </>}
    </div>
  </aside>;
  return { controls, active: { panel, placement, controls, open, close, undo, remove: () => {} } };
}
