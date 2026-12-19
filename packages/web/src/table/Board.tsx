import { msg } from './i18n.ts';
import { memo, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type DragEvent } from 'react';
import { EnemyCard } from './EnemyCard.tsx';
import { classNameOf, HeroSymbol } from './HeroSymbol.tsx';
import { boardMarkers, ConditionRing, type Marker } from './ConditionRing.tsx';
import { CircleSlash2, EyeOff, LockKeyhole } from 'lucide-react';
import { defaultGrid, coord, type Grid, type Token, type View, type Cell } from '../../../shared/src/table/protocol.ts';
import { contains, fits, footprint, sideNames, sideOf, sizeOf, span } from '../../../shared/src/table/footprint.ts';
import type { MovePlan } from '../../../shared/src/table/movement.ts';
import { paint } from './landscape.ts';
import { SightLayer } from './Lighting.tsx';
import { mode } from './connection.ts';
import { areaCells } from '../../../shared/src/table/areas.ts';
import { AimArea, AreaLayer, type AreaPlacement } from './Areas.tsx';
import { FogLayer, type FogPlacement } from './Fog.tsx';
import { MarksLayer, type MarkPlacement } from './Marks.tsx';
import { SignalLayer, type BoardSignals } from './Signals.tsx';
import { MoveTrail } from './MoveTrail.tsx';
import { TerrainLayer, type TerrainPlacement } from './Terrain.tsx';
import type { ReliefPlacement } from './Relief.tsx';
import { ReliefInk } from './ReliefInk.tsx';
import { obstacle } from './relief-draft.ts';
import { RouteInk, RouteTarget } from './RouteInk.tsx';
import { TileLayer } from './TileLayer.tsx';


// Reuse the generated artwork across the board, TV preview and returns from a pause.
let background: HTMLCanvasElement | undefined;
const Landscape = memo(function Landscape() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const target = canvas.current!;
    if (!background) {
      background = document.createElement('canvas');
      background.width = target.width;
      background.height = target.height;
      paint(background);
    }
    target.getContext('2d')!.drawImage(background, 0, 0);
  }, []);
  return <canvas ref={canvas} width="1600" height="900" />;
});

export function Avatar({ token, images, marker, view }: {
  token: Token; images: Map<string, string>; marker?: Marker; view?: View;
}) {
  const number = token.kind === 'mob' && / (\d{1,3})$/.exec(token.name)?.[1];
  return <span className={'avatar ' + token.kind + (token.defeated ? ' defeated' : '')} style={{ color: token.color, borderColor: token.color }}>
    {token.portrait ? <img alt="" src={images.get(token.portrait)} /> : token.name[0]?.toUpperCase()}
    {token.defeated && <CircleSlash2 aria-label={msg("Повержен")} className="defeated-mark" />}
    {marker?.kind && <ConditionRing kind={marker.kind} facing={token.figure?.facing ?? 0} />}
    {marker?.gauge && <span className="token-health" data-mode={marker.gauge.mode} aria-hidden="true">
      <span style={{ width: marker.gauge.percent + '%' }} />
    </span>}
    {number && <span className="badge">{number}</span>}
    {token.hidden && <EyeOff className="eye" />}
    {view && <HeroSymbol token={token} />}
  </span>;
}

type Props = {
  view: View;
  spellTokens?: Token[];
  images: Map<string, string>;
  selected?: string;
  at?: Cell;
  select?: (id: string) => void;
  tokenMenu?: (id: string, x: number, y: number) => void;
  target?: (cell: Cell, dragged?: string) => void;
  getTargetState?: (token: Token) => 'available' | 'distant' | 'selected';
  aimOverlay?: (center: (token: Token, at: Cell) => Cell) => React.ReactNode;
  aimRisk?: ReadonlySet<string>;
  aimExclude?: string;
  dragHero?: (id: string | null) => void;
  zoom?: boolean;
  plan?: MovePlan;
  drop?: (file: File, dest: Cell) => void;
  dropMonster?: (id: string, dest: Cell) => void;
  placement?: AreaPlacement;
  fogPlacement?: FogPlacement;
  markPlacement?: MarkPlacement;
  terrainPlacement?: TerrainPlacement | ReliefPlacement;
  signals?: BoardSignals;
};
type Press = Cell & {
  pointer: number; id?: string; threshold: number; moved: boolean; timer: number; events: AbortController;
  grab?: Cell;
  release?: () => void;
};

// The server stores the upper-left cell. A tiny figure's quarter is purely
// visual, derived from the same roster order for previews and actual moves.
function figureLayout(tokens: Token[]) {
  const occupied = new Set<string>();
  const tiny = new Map<string, number[]>();
  const rank = new Map<Token, number>();
  const cellKey = (token: Token, at: Cell) => (token.hidden ? 'hidden-' : '') + coord(at);
  tokens.forEach((token, i) => {
    for (const p of footprint(token)) occupied.add(coord(p));
    if (sizeOf(token) !== 'tiny') return;
    rank.set(token, i);
    const key = cellKey(token, token);
    const group = tiny.get(key) ?? [];
    group.push(i);
    tiny.set(key, group);
  });
  function box(token: Token | undefined, at: Cell) {
    if (!token || sizeOf(token) !== 'tiny') return { x: at.x, y: at.y, width: token ? span(token) : 1 };
    const order = rank.get(token)!;
    const others = tiny.get(cellKey(token, at))?.filter(i => i !== order) ?? [];
    if (!others.length) return { x: at.x + .25, y: at.y + .25, width: .5 };
    const quarter = others.filter(i => i < order).length % 4;
    return { x: at.x + (quarter % 2) / 2, y: at.y + Math.floor(quarter / 2) / 2, width: .5, quarter };
  }
  function center(token: Token | undefined, at: Cell) {
    const { x, y, width } = box(token, at);
    return { x: x + width / 2, y: y + width / 2 };
  }
  return { occupied, box, center };
}
// SVG keeps fractional cell boundaries aligned with tokens even on a dense grid.
function GridLines({ cols, rows, color, opacity, thickness }: Grid) {
  const vertical = Array.from({ length: cols + 1 }, (_, x) => `M${x} 0V${rows}`).join('');
  const horizontal = Array.from({ length: rows + 1 }, (_, y) => `M0 ${y}H${cols}`).join('');
  return <svg className="grid" viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden="true">
    <path d={vertical + horizontal} stroke={color} strokeWidth={thickness} opacity={opacity} vectorEffect="non-scaling-stroke" />
  </svg>;
}

export function Board({ view: source, spellTokens, images, selected, at, select, tokenMenu, target, getTargetState, aimOverlay, aimRisk, aimExclude, dragHero, zoom, drop, dropMonster, plan, placement, fogPlacement, markPlacement, terrainPlacement, signals }: Props) {
  // Tile authorization and reconnects are bound to the exact socket view.
  // Only the targeting overlay gets a filtered roster and its own template.
  const editor = terrainPlacement?.tool === 'relief' ? terrainPlacement : undefined;
  const picture = editor?.preview ?? source;
  const view = spellTokens ? { ...picture, tokens: spellTokens, area: undefined } : picture;
  const grid = view.grid ?? defaultGrid;
  const { cols, rows } = grid;
  const aiming = !!(placement || fogPlacement || markPlacement || terrainPlacement);
  const ref = useRef<HTMLDivElement>(null);
  const measuring = !!signals?.points;
  // The separate targeting board for spells must keep its normal tap gesture.
  const inspect = mode === 'play' && !!signals && !measuring && !aiming;
  const menu = mode === 'gm' && !measuring && !aiming ? tokenMenu : undefined;
  const [details, setDetails] = useState<string>();
  const enemy = inspect && details ? view.tokens.find(t => t.id === details && t.kind === 'mob') : undefined;
  useLayoutEffect(() => { if (!enemy && details) setDetails(undefined); }, [enemy, details]);
  const start = useRef<Press | null>(null);
  const ping = useRef(signals?.ping);
  function cancel() {
    if (!start.current) return;
    clearTimeout(start.current.timer);
    start.current.events.abort();
    // On pointer-up the drop handler sends the actual move synchronously.
    // Its command must reach the server before the reservation is released.
    if (start.current.release) queueMicrotask(start.current.release);
    start.current = null;
  }
  useLayoutEffect(() => { ping.current = signals?.ping; });
  useLayoutEffect(() => cancel, [aiming, measuring, !!signals?.ping, zoom, view.locationId, view.mapRevision,
    view.map, view.art?.id, view.fog, view.turn, cols, rows]);
  const self = view.tokens.find(t => t.id === view.self);
  const { occupied, box, center } = figureLayout(view.tokens);
  const markers = boardMarkers(view);
  const focus = self && center(self, self);
  const inCombat = !!view.initiative;
  const myTurn = view.turn === view.self;
  useLayoutEffect(() => {
    const board = ref.current;
    if (!zoom || !board || !focus) return;
    const scroller = board.parentElement!;
    // Center synchronously when turn controls change the height. The first tap
    // can arrive before ResizeObserver handles a new layout.
    const center = () => {
      // In the battle HUD the player can drag each corner clear of controls.
      const style = scroller.hasAttribute('data-battle') ? getComputedStyle(scroller) : undefined;
      const visible = (point: number, size: number, frame: number, pad: number, start = 0, end = 0) => {
        const desired = point * size - (start + frame - end) / 2;
        if (!style) return desired;
        return pad + Math.max(-start, Math.min(size - frame + end, desired));
      };
      scroller.scrollTo({
        left: visible(focus.x / cols, board.clientWidth, scroller.clientWidth, board.offsetLeft),
        top: visible(focus.y / rows, board.clientHeight, scroller.clientHeight, board.offsetTop,
          parseFloat(style?.scrollPaddingTop ?? '') || 0, parseFloat(style?.scrollPaddingBottom ?? '') || 0),
      });
    };
    center();
    const observer = new ResizeObserver(() => {
      // The sheet keeps the point between two fingers stationary while resizing.
      if (!scroller.hasAttribute('data-map-gesture') && !scroller.hasAttribute('data-route-camera')) center();
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [zoom, focus?.x, focus?.y, self?.defeated, cols, rows, inCombat, myTurn]);
  const pathBox = `0 0 ${cols * 100} ${rows * 100}`;
  const actor = plan && view.tokens.find(t => t.id === selected);
  const relief = view.ground?.relief ?? view.terrain?.relief;
  const highlight = relief && at && actor && obstacle(relief, actor, at, span(actor), grid, view.self ? view.fog : undefined);
  const largeRoute = actor && span(actor) > 1;
  const route = plan?.path?.cells.map(p => center(actor, p));
  const points = route?.map(p => p.x*100+','+p.y*100).join(' ');
  // Cut only reachable cells out of the shade, avoiding up to 40,000 SVG nodes.
  const reachable = plan?.mine && Array.from(plan.reachable.values(), ({ at: { x, y } }) =>
    `M${100*x+2} ${100*y+2}h96v96h-96Z`).join('');
  const template = placement ? placement.preview : view.area;
  const cells = placement?.cells ?? (template ? areaCells(template, grid) : []);
  const covered = new Set(cells.map(coord));
  function position(p: Cell, token?: Token): CSSProperties {
    const { x, y, width } = box(token, p);
    return {
      left: x * 100 / cols + '%', top: y * 100 / rows + '%',
      width: Math.min(width, cols - x) * 100 / cols + '%',
      height: Math.min(width, rows - y) * 100 / rows + '%',
      '--facing': (token?.figure?.facing ?? 0) + 'deg',
    } as CSSProperties;
  }
  function label(t: Token) {
    const width = span(t), y = t.y + width - 1;
    // Let the longer private tooltip open toward the centre at map edges.
    if (view.preview && markers.has(t.id)) {
      const middle = t.x + width / 2;
      return {
        left: middle < cols / 3 ? 0 : undefined,
        right: middle > cols * 2 / 3 ? 0 : undefined,
        ...(t.y + width / 2 > rows / 2 ? { top: 'auto', bottom: '95%' } : {}),
      };
    }
    // Share each open cell between its two neighbours. A name can
    // extend away from a cluster, never into another piece's caption.
    function space(x: number, step: number) {
      let n = 0;
      while (n < 4 && x >= 0 && x < cols && !occupied.has(coord({ x, y }))) {
        n++;
        x += step;
      }
      return n;
    }
    const left = space(t.x - 1, -1), right = space(t.x + width, 1);
    const extension = left && right ? Math.min(left, right) : (left + right) / 2;
    return {
      left: !left ? 0 : undefined,
      right: !right ? 0 : undefined,
      '--tag-room': Math.min(300, 100 + extension * 100 / width) + 'cqw',
    } as CSSProperties;
  }
  function cell(e: PointerEvent | DragEvent): Cell | undefined {
    const rect = ref.current!.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) * cols / rect.width);
    const y = Math.floor((e.clientY - rect.top) * rows / rect.height);
    if (x >= 0 && y >= 0 && x < cols && y < rows) return { x, y };
  }
  return <><div className={'board' + (zoom ? ' enlarged' : '') + (measuring ? ' measuring' : '') + (largeRoute ? ' figure-route' : '')} ref={ref}
    style={{ '--cols': cols, '--rows': rows } as CSSProperties}
    // Mark the board as a touch target. Otherwise Chromium redirects taps on
    // the last row of a dense overview to the nearby zoom button.
    onClick={mode === 'play' ? () => {} : undefined}
    onContextMenu={e => { if (signals && !aiming) e.preventDefault(); }}
    onDragStart={cancel}
    onDragOver={e => {
      if (dropMonster && e.dataTransfer.types.includes('application/x-vtt-srd')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      } else if (drop) e.preventDefault();
    }}
    onDrop={e => {
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      const dest = cell(e);
      if (aiming || measuring || !dest) return;
      const monster = e.dataTransfer.getData('application/x-vtt-srd');
      if (monster) dropMonster?.(monster, dest);
      else if (file) drop?.(file, dest);
    }}
    onPointerDown={e => {
      if (aiming || !e.isPrimary || e.button !== 0 || (!target && !signals)) return;
      const dest = cell(e);
      if (!dest) return;
      // Touch target adjustment can send a tap on the empty square next
      // to a small token to its focusable element. Respect the map position.
      const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      const id = hit && view.tokens.some(t => t.id === hit && contains(t, dest)) ? hit : undefined;
      const threshold = id && !measuring && mode === 'gm' ? Math.min(7, ref.current!.getBoundingClientRect().width / cols / 2) : 7;
      const events = new AbortController();
      const opts = { signal: events.signal };
      // Scroll does not cross the sheet's shadow root. Watch both viewports,
      // and cancel a hold as soon as a second finger starts a pinch.
      window.addEventListener('scroll', cancel, { ...opts, capture: true });
      ref.current!.parentElement?.addEventListener('scroll', cancel, opts);
      window.addEventListener('pointerdown', cancel, { ...opts, capture: true });
      window.addEventListener('blur', cancel, opts);
      if (mode === 'gm' && id && !measuring) {
        const piece = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
        events.signal.addEventListener('abort', () => { if (piece) piece.style.transform = ''; }, { once: true });
        window.addEventListener('keydown', event => {
          if (event.key === 'Escape' && start.current?.moved) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        }, { ...opts, capture: true });
      }
      document.addEventListener('visibilitychange', cancel, opts);
      const timer = window.setTimeout(() => {
        // Consume the gesture even if the cell is private or the tool is locked.
        cancel();
        ping.current?.(dest);
      }, 550);
      const token = id && view.tokens.find(t => t.id === id);
      const grab = token && contains(token, dest) ? { x: dest.x - token.x, y: dest.y - token.y } : undefined;
      start.current = { x: e.clientX, y: e.clientY, pointer: e.pointerId, id, grab, threshold, events, timer, moved: false };
    }}
    onPointerCancel={cancel}
    onPointerLeave={cancel}
    onLostPointerCapture={cancel}
    onPointerMoveCapture={e => {
      const from = start.current;
      if (!from || from.moved || from.pointer !== e.pointerId) return;
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > from.threshold) {
        clearTimeout(from.timer);
        from.moved = true;
        if (dragHero && !measuring && from.id && view.tokens.some(t => t.id === from.id && t.kind === 'hero')) {
          dragHero(from.id);
          from.release = () => dragHero(null);
        }
      }
    }}
    onPointerUp={e => {
      const from = start.current;
      if (!from || from.pointer !== e.pointerId) return;
      cancel();
      if (aiming || e.button !== 0) return;
      const dest = cell(e);
      if (!dest) return;
      if (from.moved || Math.hypot(e.clientX - from.x, e.clientY - from.y) > from.threshold) {
        if (from.id && !measuring && mode === 'gm') {
          const token = view.tokens.find(t => t.id === from.id);
          const anchor = from.grab ? { x: dest.x - from.grab.x, y: dest.y - from.grab.y } : dest;
          if (token && fits(token, grid, anchor)) target?.(anchor, from.id);
        }
      } else if (measuring) signals?.add(dest);
      else if (from.id && mode === 'gm') select?.(from.id);
      else if (from.id && mode === 'play' && !signals) target?.(dest, from.id);
      else if (inspect && from.id && view.tokens.some(t => t.kind === 'mob' && t.id === from.id)) setDetails(from.id);
      else target?.(dest);
    }}>
    {picture.art && picture.grid ? <TileLayer view={picture} />
      : view.map ? <img src={images.get(view.map)} alt="" /> : view.blank ? null : <Landscape />}
    <GridLines {...grid} />
    <TerrainLayer view={view} placement={terrainPlacement?.tool === 'relief' ? undefined : terrainPlacement} />
    {editor ? editor.layer : relief && (at || relief.show && !view.self && view.terrainRevision == null) &&
      <ReliefInk value={relief} grid={grid} highlight={highlight?.key} avoid={at} targetBadge={!!plan && !!actor && actor.id === view.self} side={actor && span(actor)} />}
    <SightLayer view={view} />
    {plan?.mine && <svg className="path" viewBox={pathBox} preserveAspectRatio="none" aria-hidden="true">
      <path fill="#07171c62" fillRule="evenodd" d={`M0 0H${100*cols}V${100*rows}H0Z${reachable}`} />
      {reachable && <path d={reachable} fill="#42edcc30" stroke="#9af5d9aa" strokeWidth="2" />}
    </svg>}
    {view.trail && mode !== 'play' && !view.preview && !view.self &&
      <MoveTrail key={view.trail.id} view={view} trail={view.trail} center={center} />}
    {(view.fog || fogPlacement) && <FogLayer grid={grid} mask={view.fog} master={view.fogRevision != null} placement={fogPlacement} />}
    {template && <AreaLayer grid={grid} template={template} cells={cells} draft={!!placement} />}
    {aimOverlay?.(center)}
    {plan && route && <svg className="path" viewBox={pathBox} preserveAspectRatio="none" aria-hidden="true">
      {actor && view.self === actor.id && points
        ? <RouteInk plan={plan} view={view} actor={actor} route={route} points={points} />
        : <g fill={plan.reason ? '#ff977f' : '#ffde8e'} stroke="#192726">
        <polyline fill="none" strokeWidth="14" points={points} />
        <polyline fill="none" stroke={plan.reason ? '#ff977f' : '#ffde8e'} strokeWidth="7"
          strokeDasharray={plan.reason ? '14 8' : undefined}
          points={points} />
        {route.slice(1, -1).map((p, i) => <circle key={i} cx={p.x*100} cy={p.y*100} r="10" strokeWidth="4" />)}
      </g>}
    </svg>}
    {!!plan?.waypoints?.length && <svg className="path" viewBox={pathBox} preserveAspectRatio="none" aria-hidden="true">
      {plan.waypoints.map(p => center(actor, p)).map((p, i) => <g key={i} transform={'translate(' + 100 * p.x + ',' + 100 * p.y + ')'}>
        <circle r="30" fill="#172322" stroke="#ffde8e" strokeWidth="5" />
        <text fill="#ffde8e" textAnchor="middle" y="14" fontSize="42" fontWeight="bold">{i + 1}</text>
      </g>)}
    </svg>}
    {at && (actor && plan && view.self === actor.id
      ? <RouteTarget plan={plan} view={view} actor={actor} at={at} style={position(at, actor)} />
      : <div className={'spot' + (plan?.reason ? ' denied' : '')} style={position(at, actor)}>
      <span>{plan?.reason ? '×' : coord(at)}</span>
    </div>)}
    {view.tokens.map(t => {
      const marker = markers.get(t.id);
      const name = t.name + ' · ' + coord(t);
      const identity = [sideNames[sideOf(t)], classNameOf(t)].filter(Boolean).join(' · ');
      return <div key={t.id} data-id={t.id} title={name + ' · ' + identity}
        data-spell-target={getTargetState?.(t)}
        data-aim-risk={aimRisk?.has(t.id) || undefined}
        data-side={sideOf(t)} data-size={sizeOf(t)} data-span={span(t)}
        data-facing={t.figure?.facing ?? 0} data-quarter={box(t, t).quarter}
        aria-description={[identity, (t.figure?.facing ?? 0) + '°', marker?.label, marker?.restriction].filter(Boolean).join(' · ')}
        {...(menu ? {
          role: 'button', tabIndex: 0, 'aria-haspopup': 'menu', 'aria-keyshortcuts': 'Shift+F10',
          'aria-label': msg('Меню фигуры · ') + name,
          onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => {
            // Keep long presses on touch screens available for pings.
            if ('pointerType' in e.nativeEvent && e.nativeEvent.pointerType === 'touch') return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
            e.currentTarget.focus({ preventScroll: true });
            menu(t.id, e.clientX, e.clientY);
          },
          onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
            if (!(e.key === 'F10' && e.shiftKey) && !['ContextMenu', 'Enter', ' '].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
            const rect = e.currentTarget.getBoundingClientRect();
            menu(t.id, rect.left + rect.width / 2, rect.top + rect.height / 2);
          },
        } : inspect && t.kind === 'mob' ? {
          role: 'button', tabIndex: 0, 'aria-label': msg('Карточка · ') + name,
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            setDetails(t.id);
          },
        } : marker ? { role: 'img', 'aria-label': name } : {})}
        className={['piece', t.id === selected ? 'selected' : '', t.hidden ? 'hidden' : '', t.id === view.turn ? 'active' : '',
          t.id !== aimExclude && covered.size && footprint(t).some(p => covered.has(coord(p))) ? 'area-hit' : ''].join(' ')}
        style={position(t, t)}
        onPointerDown={e => {
          if (mode === 'gm' && !aiming && !measuring && target && e.isPrimary && e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
          const el = e.currentTarget;
          if (mode !== 'gm' || measuring || !start.current?.moved || !el.hasPointerCapture(e.pointerId)) return;
          el.style.transform = `translate(${e.clientX-start.current.x}px,${e.clientY-start.current.y}px)`;
        }}
        onLostPointerCapture={e => { e.currentTarget.style.transform = ''; }}>
        <Avatar token={t} images={images} marker={marker} />
        {aimRisk?.has(t.id) && <span className="aim-warning-badge" aria-hidden="true">!</span>}
        <span className="figure-side" aria-hidden="true" />
        <HeroSymbol token={t} />
        {marker?.restriction && <LockKeyhole className="token-locked" aria-hidden="true" />}
        <span className="tag" style={label(t)}>{t.name}
          {view.preview && marker && <span className="token-summary">{marker.label}
            {marker.restriction && <span>{msg('Для группы · ')}{marker.restriction}</span>}
          </span>}
        </span>
      </div>;
    })}
    <MarksLayer view={view} placement={markPlacement} />
    {view.signal && <SignalLayer key={view.signal.id} view={view} />}
    {signals?.points && <SignalLayer view={view} draft={signals.points} />}
    {placement && <AimArea {...placement} />}
  </div>
    {enemy && <EnemyCard token={enemy} images={images} close={() => setDetails(undefined)} />}
  </>;
}
