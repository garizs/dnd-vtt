import { areaPolygon } from '@garizs/dnd-core/geometry/areas';
import { AreaMark, Field } from '@garizs/dnd-ui/Field';
import type { Spot, TokenView } from '@garizs/dnd-ui/play';
import { Token as Figure } from '@garizs/dnd-ui/Token';
import {
  memo, useCallback, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef,
  type CSSProperties, type JSX, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type Ref, type TransitionEvent,
} from 'react';
import { feetPerCell } from '../../../shared/src/table/distance.ts';
import { effectCells } from '../../../shared/src/table/effect-path.ts';
import { span } from '../../../shared/src/table/footprint.ts';
import { defaultGrid, type Area, type Cell, type Token, type View } from '../../../shared/src/table/protocol.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';
import { aim, cellSize, cleared, covered, covers, fitted, placed, settle, within, zoomed, type Box, type Edges, type Eye, type Fit, type Size } from './battle-camera.ts';
import { figureIn, type Pictures } from './battle-model.ts';
import { GridLines, Landscape } from './Board.tsx';
import { FieldLayer } from './FieldLayer.tsx';
import { FogLayer } from './Fog.tsx';
import { msg } from './i18n.ts';
import { SightLayer } from './Lighting.tsx';
import { MarksLayer } from './Marks.tsx';
import { ReliefView, type ReliefWay } from './ReliefInk.tsx';
import { placeSigns, type Place, type Signed } from './sign-places.ts';
import { SignalLayer } from './Signals.tsx';
import { TerrainLayer } from './Terrain.tsx';
import { TileLayer } from './TileLayer.tsx';
import './battle-field.css';

/** x and y are cells with fractions. shift is held together with the press. outside: the drag points past the map,
 * and this is the nearest point of its edge. */
export type StagePoint = { x: number; y: number; cell: Cell; token?: string; shift: boolean; alt?: true; outside?: true };
/** After every movement of the camera the frame fires «scroll». It does not bubble: whoever keeps
 * a panel beside a figure listens with onScrollCapture on a parent and asks place() again. */
export type StageHandle = {
  /** A point of the window into cells, undefined outside the map. */
  at(clientX: number, clientY: number): { x: number; y: number } | undefined;
  /** Cells into points of the frame. */
  place(p: Spot): { x: number; y: number };
  readonly scale: number;
  /** Moves the point into the middle of the free part, as far as the edges of the map allow. zoom is the new scale. */
  show(p: Spot, zoom?: number): void;
  /** Brings these cells out from under the panels, which are in points of the frame. Nothing moves while all are in sight.
   * least: how far the map may go away when there is no room for all, see cleared. */
  clear(wanted: readonly Box[], panels: readonly Box[], least?: number): void;
  /** The same until lower() puts the map back. bottom: how much of the frame is covered from below meanwhile. */
  raise(wanted: readonly Box[], panels: readonly Box[], bottom: number): void;
  /** Back to where the map was before raise(), or only within its usual edges when somebody has moved it since. Whether it has moved. */
  lower(): boolean;
};
export type StageProps = {
  view: View; images: Pictures; tokens: readonly TokenView[];
  /** Whoever is drawn, when the view does not have them all: a wave has not come to the map yet. */
  standing?: readonly Token[];
  /** Where somebody is led now: the edges and the heights are drawn. Keep the object while the cell is the same. */
  way?: ReliefWay;
  /** Under the figures and over them: CellMarks, AreaMark, RouteLayer, ReachRing. */
  under?: ReactNode; over?: ReactNode;
  tokenChildren?(id: string): ReactNode;
  /** The GM takes a place away by the cross on it. */
  onRemovePlace?(uid: string): void;
  /** The place the GM has chosen. */
  pickedPlace?: string;
  gestures: 'mouse' | 'touch' | 'none';
  fit: Fit;
  /** Edges covered by panels, in points. The map can be moved there, but is not centred there. */
  inset?: Partial<Edges>;
  /** Edges no sign over a figure goes under. Those of the inset by itself. */
  signs?: Partial<Edges>;
  /** What lies over the map for a moment, a question or an aim: no sign over a figure goes under that either. */
  plates?(): readonly Box[];
  /** The corner with the arc of actions. A caption of a pointer or of a ruler keeps off its circle. */
  arc?: 'left' | 'right';
  /** The map takes the whole frame, under the panels too: the inset only tells where a figure is shown. The viewer's
   * own fingers still pull any corner out from under them. */
  full?: boolean;
  /** For gestures 'none'. x and y are shares of the map from 0 to 1, zoom 1 is the scale of `fit`, as in
   * camera.ts. It is taken as it is: whoever sets it keeps it within the map. Every change is smooth. */
  camera?: { x: number; y: number; zoom: number };
  handle?: Ref<StageHandle>;
  /** A press without a shift, the left button or a finger. Enter on a figure gives its middle. */
  onPoint?(p: StagePoint): void;
  /** A mouse only, null when it leaves the map. */
  onHover?(p: StagePoint | null): void;
  /** A figure is held by a finger or pressed with the right button. */
  onHold?(id: string): void;
  /** A finger held where nobody stands, and where it goes until it is lifted: end. Without `to` the gesture is off. */
  onMeasure?(from: StagePoint, to: StagePoint | undefined, end: boolean): void;
  /** The left button or one finger with a shift. Every drag ends with end: true. A cancelled one, and only it, gets
   * `from` itself for `to`. A figure may not leave the map: whoever carries one looks at to.outside. */
  onDrag?(from: StagePoint, to: StagePoint, end: boolean): void;
  /** The right button without a shift, not over a figure. */
  onBack?(): void;
  className?: string; children?: ReactNode;
};

const slop = { mouse: 8, finger: 10 }, holdMs = 460, glideMs = 600;

type Press = {
  id: number; button: number; from?: StagePoint; x: number; y: number; eye: Eye; moved: boolean; slop: number;
  timer?: number; /** The finger has been still long enough and measures now. */ measures?: boolean; events: AbortController;
};
type Point = { x: number; y: number };
type Pinch = Point & { eye: Eye; distance: number };

const shapes: Record<Area['kind'], string> = {
  cone: msg('Конус'), cube: msg('Куб'), sphere: msg('Сфера'), cylinder: msg('Цилиндр'), line: msg('Линия'),
};
function SharedArea({ view, area }: { view: View; area: Area }) {
  const { terrain, ink, grid } = view, { kind, origin, size } = area;
  const cells = useMemo(() => effectCells({ terrain, ink, grid }, area), [terrain, ink, grid, area]);
  const shape = kind === 'sphere' || kind === 'cylinder' ? { circle: origin, radius: size / feetPerCell } : { polygon: areaPolygon(area) };
  return <AreaMark shape={shape} cells={cells} label={msg`${shapes[kind]} · ${size} фт`} />;
}

/** Everything drawn on the ground. The view itself goes down to the tiles: their access is bound to this very object. */
const Ground = memo(function Ground({ view, images, way }: { view: View; images: Pictures; way?: ReliefWay }) {
  const grid = view.grid ?? defaultGrid;
  return <div className="bf-map">
    {view.art && view.grid ? <TileLayer view={view} />
      : view.map ? <img src={images.get(view.map)} alt="" /> : view.blank ? null : <Landscape />}
    <GridLines {...grid} />
    <TerrainLayer view={view} />
    <ReliefView view={view} way={way} />
    <SightLayer view={view} />
  </div>;
});

const Piece = memo(function Piece({ token, tap, children }: {
  token: TokenView; tap?(id: string, shift: boolean): void; children?: ReactNode;
}) {
  return <Figure token={token} onTap={tap && (({ shift }) => tap(token.id, shift))}>{children}</Figure>;
});

const bounded = (n: number, max: number) => Math.max(0, Math.min(max, n));

/** The live map for the GM, the phone and the television. The frame takes all the room of its positioned parent. */
export function BattleStage({
  view, images, tokens, standing = view.tokens, way, under, over, tokenChildren, onRemovePlace, pickedPlace, gestures, fit, inset, signs, plates, arc, full, camera, handle,
  onPoint, onHover, onHold, onMeasure, onDrag, onBack, className, children,
}: StageProps): JSX.Element {
  const grid = view.grid ?? defaultGrid, { cols, rows } = grid;
  const { top = 0, right = 0, bottom = 0, left = 0 } = inset ?? {}, edges = { top, right, bottom, left };
  const stage = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null);
  const eye = useRef<Eye>({ x: 0, y: 0, scale: 1 }), frame = useRef<Size>({ width: 0, height: 0 });
  /** The viewer has touched the map or has been taken to a place. Until then the map is fitted again to every new frame. */
  const chosen = useRef(false);
  /** The map makes way for a panel that will be gone soon: how it stood and where it has been put. */
  const raised = useRef<{ from: Eye; fitted: boolean; to: Eye; bottom: number }>(undefined);
  const roomy = (edges: Edges): Edges => raised.current ? { ...edges, bottom: Math.max(edges.bottom, raised.current.bottom) } : edges;
  const press = useRef<Press>(undefined), fingers = useRef(new Map<number, Point>()), pinch = useRef<Pinch>(undefined);
  const hovering = useRef(false), animation = useRef(0), gliding = useRef(0), painted = useRef(false);
  // A drag and a hold outlive the render they began in.
  const calls = useRef({ onDrag, onHold, onMeasure });
  calls.current = { onDrag, onHold, onMeasure };

  // Camera. It lives outside React: a dragged map must not draw thirty figures again on every step.
  const page = () => stage.current!.ownerDocument.defaultView!;
  /** The signs over the figures are put beside them together with the camera: only what is drawn has a size, and only
   * the frame knows the panels. */
  const places = useRef<ReadonlyMap<string, Place>>(new Map());
  function arrangeSigns() {
    const nodes = new Map([...world.current!.querySelectorAll<HTMLElement>('.ui-token-fx')].map(node => [node.parentElement!.dataset.token!, node]));
    if (!nodes.size) return void (places.current = new Map());
    const { x, y, scale } = eye.current, { width, height } = frame.current, { tokens, quiet: { top = 0, right = 0, bottom = 0, left = 0 } } = latest.current;
    const unit = cellSize * scale, others: Box[] = [], signed: Signed[] = [];
    for (const { id, at, span = 1 } of tokens) {
      const figure = { x: x + at.x * unit, y: y + at.y * unit, width: span * unit, height: span * unit }, node = nodes.get(id);
      if (!node) { others.push(figure); continue; }
      // The size the screen asks for, without what has been taken from it here. A line that has just appeared has no place yet.
      const was = node.dataset.at ? places.current.get(id) : undefined;
      const usual = scale * (parseFloat(page().getComputedStyle(node).scale) || 1) / (parseFloat(node.style.getPropertyValue('--ui-fx-fit')) || 1);
      const crown = node.parentElement!.querySelector<HTMLElement>('.ui-token-statuses')?.offsetHeight;
      signed.push({ id, figure, ...(crown && { crown: crown * 23 / 19 * scale }), sign: { width: node.offsetWidth * usual, height: node.offsetHeight * usual }, ...(was && { was }) });
    }
    places.current = placeSigns(signed, others, { x: left, y: top, width: width - left - right, height: height - top - bottom }, unit, plates?.());
    for (const [id, { at, fit, slide }] of places.current) {
      const node = nodes.get(id)!;
      node.dataset.at = at;
      node.style.setProperty('--ui-fx-fit', String(fit));
      node.style.setProperty('--ui-fx-slide', slide / scale + 'px');
    }
  }
  /** TileLayer looks for new tiles on scroll and resize only, so every movement is announced once a frame. */
  function announce() {
    if (animation.current) return;
    const win = page();
    const tick = () => {
      animation.current = 0;
      const node = stage.current;
      if (!node) return;
      painted.current = true;
      const moving = win.performance.now() < gliding.current;
      if (moving) animation.current = win.requestAnimationFrame(tick);
      else node.removeAttribute('data-gliding');
      node.dispatchEvent(new win.Event('scroll'));
    };
    animation.current = win.requestAnimationFrame(tick);
  }
  // The compositor can finish after the last scheduled frame, especially on a busy phone.
  // TileLayer must measure the final transform even if the player never touches the map.
  function settled(event: TransitionEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && event.propertyName === 'transform') announce();
  }
  function look(next: Eye, smooth = false) {
    const node = stage.current!, map = world.current!;
    node.toggleAttribute('data-gliding', smooth);
    gliding.current = smooth ? page().performance.now() + glideMs : 0;
    if (next.scale !== eye.current.scale) map.style.setProperty('--bf-scale', String(next.scale));
    map.style.transform = `translate(${next.x}px,${next.y}px) scale(${next.scale})`;
    eye.current = next;
    arrangeSigns();
    announce();
  }
  const measure = () => ({ width: stage.current!.clientWidth, height: stage.current!.clientHeight });
  const kept = (next: Eye) => settle(next, grid, frame.current, roomy(edges));
  function arrange(smooth: boolean) {
    const before = frame.current, now = measure();
    if (!now.width || !now.height) return;
    frame.current = now;
    const whole = fitted(fit, grid, now, edges);
    if (gestures === 'none' && camera) return look(aim({ x: camera.x * cols, y: camera.y * rows }, whole.scale * camera.zoom, now, edges), smooth);
    if (!chosen.current) return look(whole);
    // The middle of the frame stays in the middle.
    const { x, y, scale } = eye.current, fits = within(scale, grid, now, edges);
    const moved = { scale, x: x + (now.width - before.width) / 2, y: y + (now.height - before.height) / 2 };
    const next = zoomed(moved, fits, now.width / 2, now.height / 2);
    look(full && covers(eye.current, grid, before) ? covered(next, grid, now) : kept(next));
  }
  const scene = [view.locationId, cols, rows].join(':'), shown = useRef<string>(undefined);
  useLayoutEffect(() => {
    const same = shown.current === scene;
    shown.current = scene;
    if (!same) {
      cancelPress();
      chosen.current = painted.current = false;
      raised.current = undefined;
    }
    // A panel that grows does not take the map from under a finger.
    if (full && same && (press.current || fingers.current.size)) return;
    // A map nobody has seen yet has nowhere to glide from.
    arrange(painted.current);
  }, [scene, gestures, fit, top, right, bottom, left, camera?.x, camera?.y, camera?.zoom]);
  const resized = useEffectEvent(() => {
    const { width, height } = measure();
    if (width !== frame.current.width || height !== frame.current.height) arrange(false);
  });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => resized());
    observer.observe(stage.current!);
    return () => {
      observer.disconnect();
      cancelPress();
    };
  }, []);
  // A die that has landed gets its total, a number is wider than a die: the line is put anew for every size.
  useLayoutEffect(() => {
    const lines = world.current!.querySelectorAll('.ui-token-fx');
    arrangeSigns();
    if (!lines.length) return;
    const observer = new ResizeObserver(() => { if (stage.current) arrangeSigns(); });
    for (const line of lines) observer.observe(line);
    return () => observer.disconnect();
  }, [tokens]);
  // A plate comes and goes without a word about the figures.
  useLayoutEffect(() => { if (plates && places.current.size) arrangeSigns(); });

  /** Through the drawn box, so it also holds in the middle of a smooth movement. */
  function locate(clientX: number, clientY: number): Spot {
    const box = world.current!.getBoundingClientRect();
    return { x: (clientX - box.left) * cols / box.width, y: (clientY - box.top) * rows / box.height };
  }
  const onMap = ({ x, y }: Spot) => x >= 0 && y >= 0 && x < cols && y < rows;
  const now = { grid, edges, full, locate, onMap, tokens, quiet: signs ?? edges };
  const latest = useRef(now);
  latest.current = now;
  useImperativeHandle(handle, () => ({
    at(clientX, clientY) {
      const p = latest.current.locate(clientX, clientY);
      return latest.current.onMap(p) ? p : undefined;
    },
    place(p) {
      const { x, y, scale } = eye.current;
      return { x: x + p.x * cellSize * scale, y: y + p.y * cellSize * scale };
    },
    get scale() { return eye.current.scale; },
    show(p, zoom = eye.current.scale) {
      const { grid, edges, full } = latest.current, now = frame.current = measure();
      chosen.current = true;
      look(full ? placed(p, zoom, grid, now, edges) : settle(aim(p, within(zoom, grid, now, edges), now, edges), grid, now, edges), true);
    },
    clear(wanted, panels, least) {
      const { grid, edges } = latest.current, next = cleared(eye.current, wanted, panels, grid, frame.current = measure(), edges, least);
      if (next === eye.current) return;
      chosen.current = true;
      look(next, true);
    },
    raise(wanted, panels, bottom) {
      const { grid, edges } = latest.current, now = eye.current, was = raised.current;
      // One panel after another: the map goes back to where it stood before the first of them.
      const { from, fitted } = was?.to === now ? was : { from: now, fitted: !chosen.current };
      raised.current = { from, fitted, to: now, bottom: Math.max(bottom, was?.bottom ?? 0) };
      const next = cleared(now, wanted, panels, grid, frame.current = measure(), roomy(edges));
      raised.current.to = next;
      if (next === now) return;
      chosen.current = true;
      look(next, true);
    },
    lower() {
      const { grid, edges } = latest.current, was = raised.current, now = eye.current;
      if (!was) return false;
      raised.current = undefined;
      const back = was.to === now, next = back ? was.from : settle(now, grid, frame.current, edges);
      if (back) chosen.current = !was.fitted;
      if (next.x === now.x && next.y === now.y && next.scale === now.scale) return false;
      look(next, true);
      return true;
    },
  }), []);

  // Gestures. Figures are buttons for the keyboard, the pointer belongs to the frame.
  /** The map, a figure or the empty room around. Panels and buttons over the map keep their own presses. */
  function ours(target: EventTarget) {
    const node = target as Element;
    if (node === stage.current) return true;
    const control = world.current!.contains(node) ? node.closest('button, a, input, select, textarea, [role=button]') : node;
    return !control || control.classList.contains('ui-token-body');
  }
  const figureAt = (cell: Cell, p: Spot, target: EventTarget, aiming: boolean) =>
    figureIn(standing, tokens, cell, p, (target as Element).closest<HTMLElement>('[data-token]')?.dataset.token, aiming);
  type Pointed = Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey' | 'target'>;
  /** aiming: a press that chooses a target, the right button only asks who stands there. */
  function pointAt({ clientX, clientY, shiftKey, altKey, target }: Pointed, aiming = true): StagePoint | undefined {
    const p = locate(clientX, clientY);
    if (!onMap(p)) return;
    const cell = { x: Math.floor(p.x), y: Math.floor(p.y) }, token = figureAt(cell, p, target, aiming);
    return { ...p, cell, ...(token !== undefined && { token }), shift: shiftKey, ...(altKey && { alt: true }) };
  }
  function dropAt(event: Pointed): StagePoint {
    const p = locate(event.clientX, event.clientY);
    if (onMap(p)) return pointAt(event)!;
    const cell = { x: bounded(Math.floor(p.x), cols - 1), y: bounded(Math.floor(p.y), rows - 1) };
    return { x: bounded(p.x, cols), y: bounded(p.y, rows), cell, shift: event.shiftKey, outside: true };
  }

  function letGo() {
    const was = press.current;
    press.current = undefined;
    if (!was) return;
    page().clearTimeout(was.timer);
    // The browser asks for its menu after the right button has been released.
    if (was.button === 2) page().setTimeout(() => was.events.abort(), 100);
    else was.events.abort();
    return was;
  }
  /** Whoever has heard the beginning of a drag always hears its end. */
  function cancelPress() {
    const was = stage.current ? letGo() : undefined;
    if (was?.measures) calls.current.onMeasure?.(was.from!, undefined, true);
    else if (was?.moved && was.from && was.button === 0) calls.current.onDrag?.(was.from, was.from, true);
  }
  function begin(event: PointerEvent<HTMLDivElement>, slop: number) {
    const from = pointAt(event, event.button !== 2), win = page(), events = new AbortController();
    press.current = { id: event.pointerId, button: event.button, from, x: event.clientX, y: event.clientY, eye: eye.current, moved: false, slop, events };
    win.addEventListener('keydown', key => {
      if (key.key !== 'Escape' || !press.current?.moved) return;
      key.preventDefault();
      key.stopPropagation();
      cancelPress();
    }, { capture: true, signal: events.signal });
    // The menu would open where a dragged map is let go, or over a panel that has just appeared there.
    if (event.button === 2) win.addEventListener('contextmenu', menu => menu.preventDefault(), { capture: true, signal: events.signal });
    return press.current;
  }
  function down(event: PointerEvent<HTMLDivElement>) {
    if (gestures === 'none' || !ours(event.target)) return;
    // From now on the map stays where the viewer has seen it, whatever the panels do.
    chosen.current = true;
    // Otherwise a quick mouse leaves the frame, and a figure removed under a finger takes the gesture along.
    if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
    if (event.pointerType === 'mouse') {
      if (!press.current) begin(event, slop.mouse);
      return;
    }
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size === 1) {
      const started = begin(event, slop.finger), { from } = started, id = from?.token;
      if (from && (id !== undefined ? onHold : onMeasure)) started.timer = page().setTimeout(() => {
        page().navigator.vibrate?.(12);
        if (id !== undefined) {
          letGo();
          calls.current.onHold?.(id);
        } else {
          started.measures = true;
          calls.current.onMeasure?.(from, from, false);
        }
      }, holdMs);
    } else if (fingers.current.size === 2) {
      cancelPress();
      pinch.current = { ...pair(), eye: eye.current };
    }
  }
  /** The middle between two fingers in points of the frame, and how far apart they are. */
  function pair() {
    const [a, b] = [...fingers.current.values()] as [Point, Point], box = stage.current!.getBoundingClientRect();
    return { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const finger = fingers.current.get(event.pointerId);
    if (finger) Object.assign(finger, { x: event.clientX, y: event.clientY });
    if (pinch.current && finger) {
      const { eye: from, x, y, distance } = pinch.current, to = pair();
      const next = zoomed(from, within(from.scale * to.distance / distance, grid, frame.current, edges), x, y);
      look(kept({ ...next, x: next.x + to.x - x, y: next.y + to.y - y }));
      return;
    }
    const at = press.current;
    if (!at) return hover(event);
    if (at.id !== event.pointerId) return;
    if (at.measures) return onMeasure?.(at.from!, dropAt(event), false);
    const dx = event.clientX - at.x, dy = event.clientY - at.y;
    if (!at.moved) {
      if (Math.hypot(dx, dy) <= at.slop) return;
      at.moved = true;
      page().clearTimeout(at.timer);
    }
    if (at.button === 0) {
      if (at.from) onDrag?.(at.from, dropAt(event), false);
    } else {
      look(kept({ ...at.eye, x: at.eye.x + dx, y: at.eye.y + dy }));
    }
  }
  /** True when the finger was one of a pair. The one that is left does nothing until it is lifted too. */
  function lifted(id: number) {
    if (!fingers.current.delete(id) || !pinch.current) return false;
    pinch.current = fingers.current.size < 2 ? undefined : { ...pair(), eye: eye.current };
    return true;
  }
  /** After the finger is lifted the browser sends a click to whatever lies under it by then. The press has already been
   * answered, so a button that has just appeared there must not take it: an enemy's window would begin a check by itself. */
  function spend() {
    const win = page(), events = new AbortController(), options = { capture: true, signal: events.signal };
    const stop = (event: globalThis.MouseEvent) => {
      if (!event.isTrusted || !event.detail) return;
      if (event.type === 'click') events.abort();
      if (stage.current && world.current && ours(event.target!)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    for (const type of ['mousedown', 'mouseup', 'click'] as const) win.addEventListener(type, stop, options);
    win.addEventListener('pointerdown', () => events.abort(), options);
  }
  function up(event: PointerEvent<HTMLDivElement>) {
    if (fingers.current.has(event.pointerId)) spend();
    if (lifted(event.pointerId)) return;
    const at = press.current;
    if (at?.id !== event.pointerId) return;
    const { from, button, moved, measures } = at;
    letGo();
    if (measures) onMeasure?.(from!, dropAt(event), true);
    else if (moved) {
      if (button === 0 && from) onDrag?.(from, dropAt(event), true);
    } else if (button === 2) {
      if (from?.token !== undefined && onHold) onHold(from.token);
      else onBack?.();
    } else if (button === 0 && from) onPoint?.({ ...from, shift: event.shiftKey });
  }
  function lost(event: PointerEvent<HTMLDivElement>) {
    lifted(event.pointerId);
    if (press.current?.id === event.pointerId) cancelPress();
  }
  function hover(event: PointerEvent<HTMLDivElement>) {
    if (!onHover || gestures === 'none' || event.pointerType !== 'mouse') return;
    const p = ours(event.target) ? pointAt(event) : undefined;
    if (p || hovering.current) onHover(p ?? null);
    hovering.current = !!p;
  }
  const wheel = useEffectEvent((event: WheelEvent) => {
    // Ctrl with the wheel belongs to the browser: it enlarges the whole page.
    if (event.ctrlKey || event.metaKey || !event.deltaY || !ours(event.target!)) return;
    event.preventDefault();
    if (press.current) return;
    const node = stage.current!, box = node.getBoundingClientRect(), { scale } = eye.current;
    const step = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientHeight : 1);
    const next = within(scale * 2 ** (-Math.max(-300, Math.min(300, step)) / 600), grid, frame.current, edges);
    chosen.current = true;
    look(kept(zoomed(eye.current, next, event.clientX - box.left, event.clientY - box.top)));
  });
  useLayoutEffect(() => {
    const node = stage.current!;
    if (gestures === 'none') return;
    // React hears the wheel passively.
    const listen = (event: WheelEvent) => wheel(event);
    node.addEventListener('wheel', listen, { passive: false });
    return () => node.removeEventListener('wheel', listen);
  }, [gestures]);

  const pressed = useRef<(id: string, shift: boolean) => void>(undefined);
  pressed.current = (id, shift) => {
    const token = standing.find(t => t.id === id);
    if (!token) return;
    const { x, y } = token, half = span(token) / 2;
    onPoint?.({ x: x + half, y: y + half, cell: { x, y }, token: id, shift });
  };
  const tap = useCallback((id: string, shift: boolean) => pressed.current?.(id, shift), []);
  const crossed = useRef(onRemovePlace);
  crossed.current = onRemovePlace;
  const remove = useCallback((uid: string) => crossed.current?.(uid), []);

  // Whoever is in the space of a larger one lies over it.
  const layered = useMemo(() => {
    const spans = new Map(standing.map(t => [t.id, span(t)])), of = ({ id }: TokenView) => spans.get(id) ?? 1;
    return [...tokens].sort((a, b) => of(b) - of(a));
  }, [standing, tokens]);

  const active = gestures !== 'none', body = (target: EventTarget) => (target as Element).closest('.ui-token-body');
  return <div ref={stage} className={'bf-stage scroller' + (className ? ' ' + className : '')} data-testid={testId('next-field')} data-gestures={gestures}
    {...(active && {
      onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: lost, onLostPointerCapture: lost,
      onPointerLeave: () => { if (hovering.current && !press.current) { hovering.current = false; onHover?.(null); } },
      // Nothing to do here, but a phone browser gives a tap to the nearest thing that can be clicked within 16 points.
      // Without this a step into the row under the queue would press a portrait of the queue.
      onClick: () => {},
      // Pointer presses have already been answered. A click without one comes from the keyboard.
      onClickCapture: (event: MouseEvent) => { if (event.detail && body(event.target)) event.stopPropagation(); },
      onContextMenu: (event: MouseEvent) => { if (ours(event.target)) event.preventDefault(); },
      onMouseDown: (event: MouseEvent<HTMLDivElement>) => {
        if (!ours(event.target)) return;
        // The space bar must go on belonging to the screen, not to the figure pressed last. An open field closes as usual.
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
      },
      onKeyDown: (event: KeyboardEvent) => {
        const id = (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) && body(event.target)
          ? (event.target as Element).closest<HTMLElement>('[data-token]')?.dataset.token : undefined;
        if (id === undefined || !onHold) return;
        event.preventDefault();
        onHold(id);
      },
    })}>
    <div ref={world} className="bf-world" onTransitionEnd={settled} onTransitionCancel={settled}>
      <Field cols={cols} rows={rows} cell={cellSize} className="bf-field" data-part="cells" style={{ '--cols': cols, '--rows': rows } as CSSProperties}>
        <Ground view={view} images={images} way={way} />
        {view.fog && <FogLayer grid={grid} mask={view.fog} master={view.fogRevision != null} />}
        {view.area && <SharedArea view={view} area={view.area} />}
        <FieldLayer view={view} picked={pickedPlace} onRemove={onRemovePlace && remove} />
        {under}
        {layered.map(token => <Piece key={token.id} token={token} tap={active && onPoint ? tap : undefined}>{tokenChildren?.(token.id)}</Piece>)}
        {over && <div className="bf-over">{over}</div>}
        <MarksLayer view={view} />
        {view.signal && <SignalLayer key={view.signal.id} view={view} arc={arc} edges={{ ...edges, top: Math.max(top, signs?.top ?? 0) }} />}
      </Field>
    </div>
    {children}
  </div>;
}
