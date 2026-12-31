import { CellMarks } from '@garizs/dnd-ui/Field';
import { prefersReducedMotion } from '@garizs/dnd-ui/RolledDice';
import { InitiativeTrack } from '@garizs/dnd-ui/table/InitiativeTrack';
import { TvFrame, TvNow, TvPlace, TvTurn, type TvEvent } from '@garizs/dnd-ui/table/TvParts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { displayCamera } from '@vtt/shared/table/camera.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { defaultGrid, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { BattleStage } from '../table/BattleField.tsx';
import { faceOf, onField, seatsOf, tokenView, unitOf, type Pictures } from '../table/battle-model.ts';
import { combatFeed } from '../table/DisplayFeed.ts';
import { useEnding } from '../table/Ending.tsx';
import { signsUnder } from '../table/figure-signs.tsx';
import { msg } from '../table/i18n.ts';
import { waitText } from '../table/links.ts';
import { MoveTrail } from '../table/MoveTrail.tsx';
import { dieMs } from '../table/roll-faces.ts';
import { useToldView } from '../table/told.ts';
import { cellViews } from '../table/unseen.ts';
import { GmUi } from '../table/Ui.tsx';
import { panel, signEdges, tvCamera, type Box, type Cover, type Frame } from './tv-camera.ts';
import { TvRest } from './TvRest.tsx';
import { TvLevel } from './TvLevel.tsx';
import { aimed, fieldFx, impactFx, overhead, rollEvent, stepKey, thrown, tvEvent, untold } from './tv-event.ts';
import './tv-screen.css';

const arrivalMs = 2600, rollMs = 5500;

/** What is happening at this moment. The feed belongs to the connection, so a screen opened in the middle
 * of a fight has nothing to repeat, and the clock of the host ends whatever it has missed. */
function useLive(view: View, offline?: boolean) {
  const [, refresh] = useState(0), now = Date.now(), { arrival } = view;
  const arrived = useMemo(() => arrival ? Math.min(arrival.expiresAt, Date.now() + arrivalMs) : 0, [arrival?.id]);
  // Only a public frame is played: the own frame of the GM or of a player knows more than this screen may show.
  const open = !offline && !view.activeId && !view.self;
  const steps = open ? combatFeed(view).queue.filter(frame => frame.until > now) : [], [step] = steps;
  const seen = (id?: string) => !id || view.tokens.some(token => token.id === id && !token.hidden);
  const latest = open ? view.rolls?.[0] : undefined;
  const roll = latest?.visibility === 'public' && latest.at + rollMs > now && seen(latest.authorId) && seen(latest.targetId) ? latest : undefined;
  const impacts = open ? view.impacts?.filter(hit => hit.expiresAt > now) ?? [] : [];
  const reinforced = open && arrived > now;
  const until = Math.min(step?.until ?? Infinity, roll ? roll.at + rollMs : Infinity, reinforced ? arrived : Infinity, ...impacts.map(hit => hit.expiresAt));
  useEffect(() => {
    if (!Number.isFinite(until)) return;
    const timer = window.setTimeout(() => refresh(n => n + 1), Math.max(0, until - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [until]);
  return { step, steps, roll, impacts, reinforced };
}

/** Where heroes may still stand. */
function entryCells(view: View): Cell[] {
  const grid = view.grid ?? defaultGrid, { cols } = grid;
  return [...revealedCells(view.muster?.zone, grid) ?? []].map(i => ({ x: i % cols, y: Math.floor(i / cols) }));
}
const middleAt = (token: Token, { x, y }: Cell): Cell => ({ x: x + span(token) / 2, y: y + span(token) / 2 });

/** Nothing to say leaves no empty panel. */
function bottomOf(view: View, images: Pictures, { roll }: ReturnType<typeof useLive>, event: TvEvent | undefined, onLanded: () => void) {
  const { muster } = view;
  if (muster) return <TvPlace heroes={muster.heroes.map(({ state, total, ...hero }) =>
    ({ ...faceOf({ ...hero, kind: 'hero', x: 0, y: 0 }, images), state, total }))} />;
  if (event) return <TvNow event={event} onLanded={onLanded} />;
  if (roll) return <TvNow event={rollEvent(view, images, roll)} />;
  if (!view.initiative) return null;
  const awaited = view.hold?.[0], hero = awaited && view.tokens.find(token => token.id === awaited.id);
  if (awaited) return <TvTurn unit={hero ? unitOf(view, hero, images) : { id: awaited.id, name: '', color: '' }} title={waitText(view)!} />;
  if (view.masterTurn) return <TvTurn unit={{ id: 'master', name: '', color: '' }} title={msg('Ход мастера')} />;
  const active = view.tokens.find(token => token.id === view.turn);
  if (!active) return null;
  const unit = unitOf(view, active, images), { ok = 0, fail = 0 } = active.deathSaves ?? {};
  return <TvTurn unit={unit} title={unit.name} death={active.deathSaves && { ok, fail }} />;
}

type Covers = { top?: Cover; bottom?: Cover };
/** Free room between a figure and what lies over the map, as a share of the height. */
const air = .008;
/** What the queue and the panel really take of the map. A name in two lines or a dozen of seats is as tall and as wide as it is. */
function coversOf(map: HTMLElement): Covers {
  const { left, top, width, height } = map.getBoundingClientRect(), frame = map.closest('.tb-tv')!;
  if (!width || !height) return {};
  const [queue, words] = ['.tb-queue-round, .tb-queue-row', '.tb-tv-bottom > *'].map(parts =>
    [...frame.querySelectorAll(parts)].map(node => node.getBoundingClientRect()).filter(box => box.width && box.height));
  const cover = (boxes: DOMRect[], depth: (box: DOMRect) => number): Cover | undefined => boxes.length ? {
    from: (Math.min(...boxes.map(box => box.left)) - left) / width, to: (Math.max(...boxes.map(box => box.right)) - left) / width,
    depth: Math.max(...boxes.map(depth)) / height + air,
  } : undefined;
  return { top: cover(queue!, box => box.bottom - top), bottom: cover(words!, box => top + height - box.top) };
}
const same = (a?: Cover, b?: Cover) => a === b || !!a && !!b && (['from', 'to', 'depth'] as const).every(key => Math.abs(a[key] - b[key]) < .002);
/** The parts change with every step of the fight and the queue measures itself, so they are looked at again after both. */
function useCovers(map: { current: HTMLElement | null }): Covers {
  const [covers, cover] = useState<Covers>({});
  useLayoutEffect(() => {
    const node = map.current!, frame = node.closest('.tb-tv')!;
    const measure = () => { const next = coversOf(node); cover(before => same(before.top, next.top) && same(before.bottom, next.bottom) ? before : next); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    for (const part of [node, ...frame.querySelectorAll('.tb-queue-row, .tb-tv-bottom > *')]) observer.observe(part);
    return () => observer.disconnect();
  });
  return covers;
}

/** The shared screen. The same component draws the frame inside the window of the GM, so it asks for
 * nothing, stores nothing and measures its own document. */
export function TvScreen({ view, images, offline, invite }: {
  view: View; images: Pictures; offline?: boolean; invite?: ReactNode;
}) {
  const map = useRef<HTMLDivElement>(null), [frame, setFrame] = useState<Frame>({ width: 1920, height: 1080 });
  useLayoutEffect(() => {
    const node = map.current!;
    function measure() {
      const { clientWidth: width, clientHeight: height } = node;
      if (width && height) setFrame(before => before.width === width && before.height === height ? before : { width, height });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const live = useLive(view, offline), { step, impacts } = live, end = useEnding(offline ? undefined : view);
  const { muster, trail } = view, fight = !!view.initiative, grid = view.grid ?? defaultGrid, { cols, rows } = grid;

  // The panel says when its dice have stopped. A die over a figure says nothing: its time is counted from the moment
  // it is drawn. Until then nothing over the figures gives the result away.
  const [landed, land] = useState<string>(), key = step && stepKey(step), above = !!step && overhead(step);
  const rolling = !!step && thrown(step, tvEvent(view, images, step)) && landed !== key && !(above && prefersReducedMotion());
  useEffect(() => {
    if (!above || !rolling) return;
    const timer = window.setTimeout(() => land(key), dieMs);
    return () => window.clearTimeout(timer);
  }, [above, rolling, key]);
  const told = useToldView(view, untold(live.steps, rolling));
  const event = step && tvEvent(told, images, step), targets = new Set(step && aimed(step)), over = step && fieldFx(step, rolling);
  const tokens = [...onField(told).map(token => {
    const fx = [...over?.get(token.id) ?? [], ...impacts.filter(hit => hit.token === token.id).map(impactFx)];
    return tokenView(told, token, images, { ...(targets.has(token.id) && { mark: 'target' }), ...(fx.length && { fx }) });
  }), ...cellViews(over ?? new Map(), targets)];
  // A dead mob stays on the map and leaves the queue.
  const seats = useMemo(() => seatsOf(told, images).filter(seat => seat.fate !== 'dead'), [told, images]);
  const zone = useMemo(() => entryCells(view), [muster?.zone, cols, rows]);

  const acting = new Set(step && [step.event.actor, ...step.event.results.map(row => row.id)]);
  const boxes = tokens.map(({ id, at, span = 1, fate }) => ({ id, fate, x: at.x, y: at.y, width: span }));
  // Who has to be in sight between the actions: whoever throws, whoever has the turn, and before the fight everybody with the places to choose from.
  const waited = new Set(live.roll ? [live.roll.authorId, live.roll.targetId] : fight && !view.masterTurn ? [view.turn] : []);
  const stay: Box[] = muster ? [...boxes.filter(box => box.fate !== 'dead'), ...zone.map(({ x, y }) => ({ x, y, width: 1 }))] : boxes.filter(box => waited.has(box.id));
  const { top, bottom } = useCovers(map), dice = !!(event || live.roll);
  const camera = tvCamera({
    cols, rows, cell: Math.min(frame.width / cols, frame.height / rows), frame, saved: view.camera && displayCamera(view, grid),
    visible: boxes.filter(box => box.fate !== 'dead'), focus: boxes.filter(box => acting.has(box.id)), stay,
    top, bottom: bottom && { ...bottom, depth: Math.max(dice ? panel : 0, bottom.depth) },
  });

  // The QR code would take a third of the map away from the fight, and lie on the word over its end. A late player gets it from the GM.
  const invited = !!invite && !fight && !muster && !end;
  return <main className="tv-screen" data-testid={testId('next-tv')} data-invite={invited || undefined}>
    <GmUi screen="tv">
      <TvFrame map={<div ref={map} className="tv-map">
        <BattleStage view={view} images={images} tokens={tokens} gestures="none" fit="contain" camera={camera} signs={signEdges(frame, top?.depth, bottom?.depth)} tokenChildren={signsUnder(view)} under={<>
          {zone.length > 0 && <CellMarks cells={zone} look="entry" />}
          {trail && !view.self && <MoveTrail key={trail.id} view={view} trail={trail} center={middleAt} />}
        </>} />
      </div>} title={view.locationName}
        top={fight && seats.length > 0 && <InitiativeTrack view="tv" phase="fight" round={view.initiative?.round} seats={seats} />}
        bottom={bottomOf(told, images, live, event, () => { if (!above) land(key); })}
        banner={live.reinforced ? msg('Подкрепление') : undefined} end={end} />
    </GmUi>
    {invited && <div className="display tv-invite">{invite}</div>}
    <TvRest view={view} images={images} />
    <TvLevel view={view} images={images} />
  </main>;
}
