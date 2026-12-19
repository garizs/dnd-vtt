import { msg } from '../src/table/i18n.ts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, LocateFixed, Maximize, Minimize, Swords } from 'lucide-react';
import { areaCells } from '../../shared/src/table/areas.ts';
import { canPlace, clearPath, effectCells } from '../../shared/src/table/effect-path.ts';
import { spellRule } from '../../shared/src/table/combat-spells.ts';
import { contains, span } from '../../shared/src/table/footprint.ts';
import type { SpellRange } from '../../shared/src/table/casting.ts';
import { feetPerCell, planMove, type MovePlan } from '../../shared/src/table/movement.ts';
import { area, coord, defaultGrid, sameCell, type Area, type Cell, type Token, type View } from '../../shared/src/table/protocol.ts';
import { combatFeed } from '../src/table/DisplayFeed.ts';
import { effectiveSpeed } from '../../shared/src/table/movement-speed.ts';
import { Board } from '../src/table/Board.tsx';
import { EnemyList } from '../src/table/EnemyList.tsx';
import { useSignals } from '../src/table/Signals.tsx';
import { areaTargets, type AreaPlacement } from '../src/table/Areas.tsx';
import type { Send } from '../src/table/connection.ts';
import { PhoneInitiative } from '../src/table/Initiative.tsx';
import { Meter, MovePreview } from '../src/table/Movement.tsx';
import { PendingMove } from '../src/table/Opportunities.tsx';
import { ru } from '../src/table/ru.ts';
import { useMapZoom } from './useMapZoom.ts';
import { useRouteCamera } from './route-camera.ts';
import { targetDistance, visibleSpellTokens } from './spellTargets.ts';
import { AimLayer, friendlyFire } from './AimLayer.tsx';
import styles from './TableMap.css?inline';

type MapProps = { view: View; images: Map<string, string>; disabled: boolean };
type TableProps = MapProps & { send: Send; error: string };
export type SpellSelection = { targets: string[]; area?: Area };
type SpellProps = MapProps & {
  value: SpellSelection;
  onChange: (value: SpellSelection) => void;
  aoe?: { type: string; size: number; name?: string } | null;
  range?: SpellRange;
  single?: boolean;
  harmful?: boolean;
  immersive?: boolean;
  spellId?: string;
  ability?: boolean;
};

// The two apps use global rules for buttons, avatars, etc. Keep React context
// and the document viewport, but give the board its own stylesheet.
function MapContainer({ spell, immersive, hud, choosing, children }: { spell?: boolean; immersive?: boolean; hud?: boolean; choosing?: boolean; children: ReactNode }) {
  const [root, setRoot] = useState<ShadowRoot>();
  const attach = useCallback((host: HTMLDivElement | null) => {
    if (host) setRoot(host.shadowRoot ?? host.attachShadow({ mode: 'open' }));
  }, []);
  return <div ref={attach} data-testid={spell ? 'spell-map' : 'table-map'} data-immersive={immersive || undefined}
    data-hud={hud || undefined} data-choosing={hud && choosing || undefined}>
    {root && createPortal(<>
      <style>{styles}</style>
      <section className={spell ? 'phone spell-targeting' : 'phone full-map'} data-hud={hud || undefined}
        data-choosing={hud && choosing || undefined} aria-label={spell ? msg('Выбор целей на карте') : msg('Карта и очередь')}>{children}</section>
    </>, root)}
  </div>;
}

type MapBoardProps = ComponentProps<typeof Board> & {
  me: Token; hint: string; onArrow?: (dx: number, dy: number) => Cell;
  immersive?: boolean;
  focusTarget?: Token;
  focusArea?: Area;
  previewArea?: (area?: Area) => void;
};

function MapBoard({ me, hint, immersive, onArrow, focusTarget, focusArea, previewArea, ...board }: MapBoardProps) {
  const { view, placement } = board;
  const grid = view.grid ?? defaultGrid;
  const hud = !!board.signals;
  const camera = view.initiative && (hud || immersive) ? {
    key: JSON.stringify([view.locationId, view.art?.id, view.map, grid.cols, grid.rows, me.id, me.x, me.y]),
    session: combatFeed(view).session, aiming: !!immersive,
  } : undefined;
  const { scroller, zoom, toggleZoom, pinching } = useMapZoom(grid.cols, grid.rows, camera);
  const [pan, setPan] = useState(false);
  const title = view.locationName ?? (view.map || view.art ? ru.custom : ru.scene);
  useRouteCamera(scroller, hud && !view.pendingMove ? board.plan?.path?.cells : undefined,
    span(me), grid.cols, grid.rows, zoom, board.plan?.reason === 'range');
  function centreOnHero() {
    if (!zoom) { toggleZoom(); return; }
    const frame = scroller.current;
    const piece = frame?.querySelector<HTMLElement>('.piece[data-id="' + CSS.escape(me.id) + '"]');
    if (!frame || !piece) return;
    const box = piece.getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    const style = getComputedStyle(frame);
    const top = parseFloat(style.scrollPaddingTop) || 0;
    const bottom = parseFloat(style.scrollPaddingBottom) || 0;
    frame.scrollBy(box.left + box.width / 2 - outer.left - frame.clientWidth / 2,
      box.top + box.height / 2 - outer.top - (frame.clientHeight + top - bottom) / 2);
  }
  useEffect(() => { setPan(false); }, [placement?.preview?.kind]);

  // Use the actual unobstructed window between the floating controls.
  // A nearby tap must not pull the field out from under a player's finger.
  const focusId = focusTarget?.id;
  useLayoutEffect(() => {
    const frame = scroller.current!;
    if (!zoom || (!focusId && !focusArea)) return;
    function reveal() {
      if (frame.hasAttribute('data-map-gesture') || frame.querySelector('.area-aim:active')) return;
      const rect = frame.getBoundingClientRect();
      const styles = getComputedStyle(frame);
      const l = rect.left + (parseFloat(styles.scrollPaddingLeft) || 0);
      const r = rect.left + frame.clientWidth - (parseFloat(styles.scrollPaddingRight) || 0);
      const t = rect.top + (parseFloat(styles.scrollPaddingTop) || 0);
      const b = rect.top + frame.clientHeight - (parseFloat(styles.scrollPaddingBottom) || 0);
      const piece = focusId && frame.querySelector<HTMLElement>('.piece[data-id="' + CSS.escape(focusId) + '"]');
      if (piece) {
        const box = piece.getBoundingClientRect();
        if (box.left >= l && box.right <= r && box.top >= t && box.bottom <= b) return;
        frame.scrollBy((box.left + box.right - l - r) / 2, (box.top + box.bottom - t - b) / 2);
      } else if (focusArea) {
        const map = frame.querySelector('.board')!.getBoundingClientRect();
        // After a rotation show the intersection and the visible hits together.
        // Looking at the rendered pieces also accounts for tiny and large figures.
        let left = map.left + focusArea.origin.x * map.width / grid.cols;
        let top = map.top + focusArea.origin.y * map.height / grid.rows;
        let right = left, bottom = top;
        for (const hit of frame.querySelectorAll('.piece.area-hit')) {
          const box = hit.getBoundingClientRect();
          left = Math.min(left, box.left);
          top = Math.min(top, box.top);
          right = Math.max(right, box.right);
          bottom = Math.max(bottom, box.bottom);
        }
        if (left >= l && right <= r && top >= t && bottom <= b) return;
        frame.scrollBy((left + right - l - r) / 2, (top + bottom - t - b) / 2);
      }
    }
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [zoom, focusId, focusArea, grid.cols, grid.rows, scroller]);

  // AimArea starts on pointerdown. The first finger may instead be the
  // beginning of a pinch. Preview drags locally and commit only a solo lift.
  const touch = useRef<{ id: number; area?: Area } | null>(null);
  function endAim(commit: boolean) {
    const area = touch.current?.area;
    touch.current = null;
    previewArea?.();
    if (commit && area) placement?.change({
      x: String(area.origin.x), y: String(area.origin.y), angle: String(area.angle),
    });
  }
  const aim: AreaPlacement | undefined = placement && {
    ...placement,
    change(fields) {
      if (pinching.current) return;
      if (!touch.current || !placement.preview) return placement.change(fields);
      const { x, y, angle } = fields;
      const previous = touch.current.area;
      const next = { ...(previous ?? placement.preview),
        ...(x != null && y != null ? { origin: { x: Number(x), y: Number(y) } } : {}),
        ...(angle != null ? { angle: Number(angle) } : {}),
      };
      // A first contact alone must not move the visible template.
      if (previous) previewArea?.(next);
      touch.current.area = next;
    },
  };
  function navigate(event: KeyboardEvent) {
    if (!onArrow || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (!dx && !dy) return;
    event.preventDefault();
    const cell = onArrow(dx, dy);
    if (!zoom) return;
    // Arrow keys move the cursor, so keep its square in the scroll viewport.
    const scroller = event.currentTarget;
    const map = scroller.querySelector('.board')!.getBoundingClientRect();
    const frame = scroller.getBoundingClientRect();
    const { cols, rows } = view.grid ?? defaultGrid;
    const delta = placement ? 0 : 0.5;
    function reveal(p: number, span: number, size: number) {
      return Math.min(0, p - span / 2) + Math.max(0, p + span / 2 - size);
    }
    const style = getComputedStyle(scroller);
    const top = parseFloat(style.scrollPaddingTop) || 0;
    const bottom = parseFloat(style.scrollPaddingBottom) || 0;
    scroller.scrollBy(
      reveal(map.left - frame.left + (cell.x + delta) * map.width / cols, map.width / cols, scroller.clientWidth),
      reveal(map.top - frame.top - top + (cell.y + delta) * map.height / rows, map.height / rows, scroller.clientHeight - top - bottom),
    );
  }
  return <>
    <div ref={scroller} className={'scroller' + (pan && zoom && placement ? ' pan' : '')} data-battle={hud || immersive || undefined}
      role="group" tabIndex={0} aria-label={title + ' · ' + coord(me) + '. ' + hint + msg(' Масштаб меняется двумя пальцами.')}
      onKeyDown={navigate}
      onPointerDownCapture={event => {
        if (event.pointerType !== 'touch') return;
        if (!event.isPrimary || pinching.current) {
          if (touch.current) endAim(false);
          event.stopPropagation();
        } else if (placement && event.target instanceof Element && event.target.closest('.area-aim')) {
          touch.current = { id: event.pointerId };
        }
      }}
      onPointerUp={event => { if (touch.current?.id === event.pointerId) endAim(!pinching.current); }}
      onPointerCancel={event => { if (touch.current?.id === event.pointerId) endAim(false); }}
      onLostPointerCapture={event => { if (touch.current?.id === event.pointerId) endAim(false); }}>
      <Board {...board} placement={aim} zoom={zoom} />
    </div>
    <footer>
      {focusTarget ? <span role="status" data-testid="spell-focus">
        <span className="phone-location">{focusTarget.name}</span>
        {msg` · ${targetDistance(me, focusTarget, undefined, view.alternating).feet} фт`}
      </span> : <span><span className="phone-location">{board.selected === me.id ? msg('Вы') : title}</span> · {coord(me)}</span>}
      {(hud || immersive) && <button type="button" onClick={centreOnHero} data-testid="hud-focus" aria-label={msg("К герою")} title={msg("К герою")}><LocateFixed /></button>}
      {board.signals?.controls}
      {board.signals && <EnemyList key={view.locationId} view={view} images={board.images} />}
      {placement && zoom && <button type="button" title={msg("Сдвигать карту, сохраняя область")} aria-pressed={pan}
        onClick={() => setPan(!pan)}>{msg('Сдвиг')}</button>}
      <button type="button" className="plain" onClick={() => { toggleZoom(); setPan(false); }}
        aria-label={zoom ? ru.overview : ru.closer} title={zoom ? ru.overview : ru.closer}>
        {zoom ? <Minimize /> : <Maximize />}{!hud && !immersive && (zoom ? ru.overview : ru.closer)}
      </button>
    </footer>
  </>;
}

function offset(from: Cell, dx: number, dy: number, view: View, crossing = false): Cell {
  const { cols, rows } = view.grid ?? defaultGrid;
  const edge = crossing ? 0 : 1;
  return { x: Math.max(0, Math.min(cols - edge, from.x + dx)), y: Math.max(0, Math.min(rows - edge, from.y + dy)) };
}

/** Both ways of joining use the same map, camera, turn queue and movement preview.
 * A guest without a sheet supplies manual action counters in the bottom dock. */
export function PlayerMap({ view, images, disabled, send, me, setChoosing, manualTurn }: TableProps & {
  me: Token; setChoosing: (value: boolean) => void; manualTurn?: (plan: MovePlan) => ReactNode;
}) {
  const [at, place] = useState<Cell>();
  const [waypoints, setWaypoints] = useState<Cell[]>([]);
  function cancelPlan() { place(undefined); setWaypoints([]); }
  const pending = view.pendingMove;
  const allowed = !me.defeated && (!view.initiative || view.turn === me.id);
  const signals = useSignals(view, send, disabled);
  const canChoose = allowed && !disabled && !pending && !signals.active;
  useEffect(cancelPlan, [me.x, me.y, view.turn, me.defeated, pending?.request, view.art?.id]);
  const destination = pending?.at ?? at;
  const showPlan = allowed || (!!manualTurn && !me.defeated);
  const plan = useMemo(() => showPlan ? planMove(view.tokens, me, view.turn, destination, false, view.grid, view.fog,
    { ground: view.ground, strictness: view.strictness, alternating: view.alternating, waypoints: pending ? pending.waypoints : waypoints }) : undefined,
    [showPlan, view.tokens, me, view.turn, destination, view.grid, view.fog, view.ground, view.strictness, view.alternating, pending, waypoints]);
  const previewing = !!plan && !!at && (!sameCell(at, me) || waypoints.length > 0);
  const choosing = previewing || !!pending || signals.active;
  useLayoutEffect(() => {
    setChoosing(choosing);
    return () => setChoosing(false);
  }, [choosing, setChoosing]);
  function select(cell: Cell) {
    place(sameCell(cell, me) && !waypoints.length ? undefined : cell);
    return cell;
  }
  return <>
    {view.turn && view.initiative
      ? <PhoneInitiative view={view} send={send} images={images} disabled={disabled || !!pending} />
      : <div className="turn"><Swords />{view.initiative ? msg('Ход мастера') : ru.free}</div>}
    <MapBoard {...{ view, images, me }} signals={signals.board} plan={!allowed || signals.active ? undefined : plan}
      selected={me.id} at={allowed && !signals.active ? destination : undefined}
      target={canChoose ? select : undefined} hint={canChoose ? msg('Выберите клетку касанием или стрелками.') : ''}
      onArrow={canChoose ? (dx, dy) => select(offset(at ?? me, dx, dy, view)) : undefined} />
    {!manualTurn && !allowed && !me.defeated && view.initiative && <div className="meter waiting-meter">
      <span>{msg('Скорость')}</span><strong>{effectiveSpeed(me)} {ru.feet}</strong>
    </div>}
    {plan && !signals.active && (manualTurn ? manualTurn(plan) : <Meter actor={me} plan={plan} view={view} send={send} disabled={disabled || !!pending} />)}
    {signals.active ? signals.panel : pending ? <PendingMove actor={me} pending={pending} send={send} disabled={disabled} />
      : me.defeated ? <p className="defeated-note">{msg('Вы повержены. Мастер может вернуть вас в бой.')}</p>
      : !plan ? <p>{ru.waiting}</p>
      : previewing ? <MovePreview actor={me} view={view} plan={plan} at={at} send={send}
        disabled={disabled} setWaypoints={setWaypoints} cancel={cancelPlan} />
      : <p>{ru.phoneHint} {plan.mine ? ru.reach : ru.freeHint}</p>}
  </>;
}

export function TableMap(props: TableProps) {
  const { view, error } = props;
  const me = view.tokens.find(token => token.id === view.self);
  const [choosing, setChoosing] = useState(false);
  return <MapContainer hud choosing={choosing}>
    {view.paused || !me?.movement ? <p role="status">{ru.paused}</p>
      : <PlayerMap key={view.locationId + ':' + me.id} {...props} me={me} setChoosing={setChoosing} />}
    {error && <p role="alert">{error}</p>}
  </MapContainer>;
}

const shapeNames = { sphere: msg('Сфера'), cylinder: msg('Цилиндр'), cube: msg('Куб'), line: msg('Линия'), cone: msg('Конус') };

/** The spell card owns this draft. No network commands, even while dragging. */
export function SpellMap({ view, images, disabled, aoe, range, value, onChange, harmful, single, immersive, spellId, ability }: SpellProps) {
  const { area: template, targets } = value;
  const grid = view.grid ?? defaultGrid;
  const tokens = useMemo(() => visibleSpellTokens(view), [view]);
  const me = tokens.find(token => token.id === view.self);
  const visible = targets.filter(id => tokens.some(token => token.id === id));
  const [draft, setDraft] = useState<Area>();
  const preview = template && !disabled ? draft ?? template : template;
  const rule = spellId ? spellRule(spellId) : undefined;
  const cells = useMemo(() => {
    if (!preview || !me) return [];
    if (!rule?.area && !ability) return areaCells(preview, grid);
    if (!canPlace(view, me, preview)) return [];
    return effectCells(view, preview, spellId === 'fireball');
  }, [preview, me, view, grid, rule, spellId, ability]);
  if (view.paused || !me) return <p role="status">{ru.paused}</p>;

  // SRD 5.1 p. 152. Gust of Wind is twice as wide as Lightning Bolt.
  // The sheet stores only the length of the line.
  const initialWidth = spellId === 'gust-of-wind' ? 10 : feetPerCell;
  const preset = aoe && area.safeParse({
    kind: aoe.type, size: aoe.size, width: initialWidth, angle: 0, origin: { x: me.x, y: me.y },
  }).data;
  const footprint = aoe?.name === msg('квадрат на земле') ? msg('Квадрат на земле')
    : aoe?.name === msg('круг на земле') ? msg('Круг на земле')
    : aoe?.name === msg('купол') ? msg('Купол') : undefined;
  const directed = preview && preview.kind !== 'sphere' && preview.kind !== 'cylinder';
  function aim(fields: Partial<Area>) {
    if (template && !disabled) onChange({ targets: [], area: { ...template, ...fields } });
  }
  const placement: AreaPlacement | undefined = preview && {
    grid, preview, cells, directed: !!directed,
    change: ({ x, y, angle }) => {
      aim({
        ...(x != null && y != null ? { origin: { x: Number(x), y: Number(y) } } : {}),
        ...(angle != null ? { angle: Number(angle) } : {}),
      });
    },
  };
  const exclude = (ability ? range : rule?.range) === 'self' ? me.id : undefined;
  const hits = areaTargets(tokens, cells).filter(t => t.id !== exclude);
  const selected = tokens.filter(t => visible.includes(t.id));
  function unavailable(t: Token) {
    if (t.id === me?.id && (single && !spellId && !ability || spellId === 'hellish-rebuke')) return true;
    if (rule?.maxTargets && selected.length >= rule.maxTargets) return true;
    const gap = rule?.targetGap;
    if (gap && selected.some(a => targetDistance(a, t, gap, view.alternating).distant)) return true;
    return distance(t).distant || !clearPath(view, me!, t);
  }
  const risk = harmful ? friendlyFire(me, preview ? hits : selected) : [];
  const focusTarget = tokens.find(t => t.id === visible.at(-1));
  const distance = (t: Token) => targetDistance(me, t, range, view.alternating);
  function toggle(id: string) {
    // Keep a missing target in the draft until the player acknowledges it.
    // The spell card blocks submission, even if the last target disappears.
    if (!disabled) onChange({ targets: targets.includes(id) ? targets.filter(other => other !== id) : single ? [id] : [...targets, id] });
  }
  function select(cell: Cell, id?: string) {
    // A tap between small pieces must not pick an arbitrary neighbour.
    const matches = tokens.filter(t => (id === undefined || t.id === id) && contains(t, cell));
    if (matches.length === 1) toggle(matches[0]!.id);
  }
  const hint = !template ? msg('Коснитесь фигуры для выбора. Повторное касание снимет выбор.')
    : msg('Укажите начало на сетке касанием или стрелками.') + (directed ? msg(' Потяните для поворота.') : '');
  return <MapContainer spell immersive={immersive}>
    {preset && <div className="modes" role="group" aria-label={msg("Выбор целей")}>
      <button type="button" disabled={disabled} aria-pressed={!template}
        onClick={() => template && onChange({ targets: [] })}>{msg('Цели')}</button>
      <button type="button" disabled={disabled} aria-pressed={!!template}
        onClick={() => !template && onChange({ targets: [], area: preset })}>
        {footprint ?? shapeNames[preset.kind]} · {preset.size}{msg(' фт')}
      </button>
    </div>}
    <p className="aim-hint">{aoe && !preset ? msg('Для этой области нет шаблона. Укажите цели вручную.') : hint}</p>
    <MapBoard view={view} immersive={immersive} spellTokens={tokens} images={images} me={me} placement={placement}
      focusTarget={focusTarget} focusArea={template} previewArea={setDraft}
      aimOverlay={center => <AimLayer actor={me} targets={selected} origin={preview?.origin} grid={grid}
        range={range} alternating={view.alternating} center={center} />}
      aimRisk={new Set(risk.map(t => t.id))}
      aimExclude={exclude}
      getTargetState={template ? undefined : t => visible.includes(t.id) ? 'selected'
        : unavailable(t) ? 'distant' : 'available'}
      hint={hint} target={!disabled && !template ? select : undefined}
      onArrow={!disabled && template ? (dx, dy) => {
        const origin = offset(template.origin, dx, dy, view, true);
        aim({ origin });
        return origin;
      } : undefined} />
    {(preview || risk.length > 0) && <div className="aim-summary">
      {risk.length > 0 && <p className="aim-risk" role="status" data-testid="aim-risk">
        {msg('Риск для своих · ')}{risk.map(t => t.id === me.id ? msg('вы') : t.name).join(', ')}
      </p>}
      {preview && <p role="status" className="area-summary" data-testid="spell-hits">{hits.length
        ? msg('В области · ') + hits.map(t => t.name).join(', ') : msg('В области нет видимых фигур')}</p>}
    </div>}
    {preview ? <>
      <details className="aim-options" open={!immersive}>
      {immersive && <summary>{directed ? msg`Угол ${preview.angle}°` : msg('Начало')}</summary>}
      <div className="aim-controls">
        <span aria-live="polite">X {preview.origin.x} · Y {preview.origin.y}</span>
        {directed && <div className="aim-angle">
          <span>{msg('Угол ')}{preview.angle}°</span>
          <button type="button" aria-label={msg("Уменьшить угол на один градус")} disabled={disabled}
            onClick={() => aim({ angle: (preview.angle + 359) % 360 })}>−</button>
          <input type="range" min="0" max="359" value={preview.angle} disabled={disabled}
            aria-label={msg("Угол")} aria-valuetext={preview.angle + '°'}
            onChange={e => aim({ angle: e.target.valueAsNumber })} />
          <button type="button" aria-label={msg("Увеличить угол на один градус")} disabled={disabled}
            onClick={() => aim({ angle: (preview.angle + 1) % 360 })}>+</button>
        </div>}
        {preview.kind === 'line' && <label>{msg('Ширина, фт')}
          <input type="number" min="1" max="999" required defaultValue={preview.width} disabled={disabled}
            onChange={e => { if (e.target.validity.valid) aim({ width: e.target.valueAsNumber }); }}
            onBlur={e => { e.target.value = String(preview.width); }} />
        </label>}
      </div>
      </details>
    </> : <>
      {visible.length !== targets.length && <div className="aim-missing">
        <p role="alert">{msg('Часть выбранных целей больше не видна. Проверьте выбор перед применением.')}</p>
        <button type="button" disabled={disabled} onClick={() => onChange({ targets: visible })}>{msg('Убрать недоступные цели')}</button>
      </div>}
      <details className="aim-options" open={!immersive}>
      {immersive && <summary>{msg('Выбрать из списка')}</summary>}
      <div className="targets" role="group" aria-label={msg("Видимые участники")}>
        {tokens.map(token => {
          const { feet, distant } = distance(token);
          const selected = visible.includes(token.id);
          return <button type="button" key={token.id} aria-pressed={selected}
            disabled={disabled} onClick={event => {
              toggle(token.id);
              if (immersive) event.currentTarget.closest('details')?.removeAttribute('open');
              if (!selected) event.currentTarget.closest('.spell-targeting')?.querySelector('.scroller')
                ?.scrollIntoView({ block: 'nearest' });
            }}>
            {selected && <Check aria-hidden="true" />}
            <span>{token.name} · {coord(token)}
              <small>{feet} {ru.feet}{distant && <strong>{' · '}{range === 'self' ? msg('На себя')
                : range === 'touch' ? msg('Касание') : msg('Вне дальности')}</strong>}
                {!clearPath(view, me, token) && <strong>{msg(' · Преграда')}</strong>}</small>
            </span>
          </button>;
        })}
      </div>
      </details>
    </>}
  </MapContainer>;
}
