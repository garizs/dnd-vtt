import { AreaMark, CellMarks, ReachRing, RouteLayer } from '@garizs/dnd-ui/Field';
import type { Spot, TokenView } from '@garizs/dnd-ui/play';
import { EndFight, WaveCalls } from '@garizs/dnd-ui/table/FightTools';
import { InitiativeTrack } from '@garizs/dnd-ui/table/InitiativeTrack';
import { useEffect, useMemo, useRef, useState } from 'react';
import { feetPerCell } from '@vtt/shared/table/distance.ts';
import { canPlace, footprint, span } from '@vtt/shared/table/footprint.ts';
import { coord, defaultGrid, sameCell, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { trial } from '../mode.ts';
import { PrepDoor } from '../prep/Prep.tsx';
import { Lamps } from '../prep/tools/light.tsx';
import { BattleStage, type StageHandle, type StagePoint } from '../table/BattleField.tsx';
import { cellSize } from '../table/battle-camera.ts';
import { faceOf, lairSeat, onField, partyOf, seatsOf, spot, tokenView, withLair, type Pictures } from '../table/battle-model.ts';
import { confirmDesktop, type Send } from '../table/connection.ts';
import { signsUnder } from '../table/figure-signs.tsx';
import { msg } from '../table/i18n.ts';
import { ReliefInk } from '../table/ReliefInk.tsx';
import { ru } from '../table/ru.ts';
import { Soundtrack } from '../table/Soundtrack.tsx';
import { GmUi } from '../table/Ui.tsx';
import { Beside } from './Beside.tsx';
import { addCommand, hideCommands, mobToken, sendAll, type Taken } from './figures.ts';
import { GmAdd } from './GmAdd.tsx';
import { GmAway } from './GmAway.tsx';
import { GmCard } from './GmCard.tsx';
import { GmDecisions } from './GmDecisions.tsx';
import { GmEnd } from './GmEnd.tsx';
import { LairCalls } from './GmLegends.tsx';
import { GmLog } from './GmLog.tsx';
import { GmMuster } from './GmMuster.tsx';
import { GmParty } from './GmParty.tsx';
import { GmAside } from './GmPause.tsx';
import { PlayersTool } from './GmPlayers.tsx';
import { GmQuick } from './GmQuick.tsx';
import { GmTurn } from './GmTurn.tsx';
import { GmTv } from './GmTv.tsx';
import { useLead } from './useHeroOffer.ts';
import { useScreenKeys } from './keys.ts';
import { useOutcomes } from './outcomes.ts';
import { useRoom } from './useRoom.ts';
import { placeCommand } from './places.ts';
import { anchorAt, draggedTo, relocateCommand, routeTo, routeView, stepsOf, walkCommand, wayText } from './plan.ts';
import { pushCommand } from './quick.ts';
import { actingToken, canLead, orderCommand, passCommand, skipLegend, travelerOf, turnBlocked } from './turn.ts';
import { SaveMark } from './SaveMark.tsx';
import { scoreCommand } from './tune.ts';
import { TableMenu } from './TableMenu.tsx';
import { useMuster } from './useMuster.tsx';
import { useTools } from './useTools.tsx';
import { useBattleHand, byName, byReaction } from '../table/battle.ts';
import { isRuled } from '../table/links.ts';
import { useAnswerMap } from '../table/BattleInput.tsx';
import './gm-screen.css';

export type GmScreenProps = { view: View; images: Pictures; send: Send; disabled: boolean; error: string };

/** Room for the queue above the map and the panel of the turn below. The folded journal keeps within the lower one. */
const inset = { top: 118, bottom: 116, left: 62 };
/** Whose refusal by distance is about the target and not about the movement left. */
const struck: ReadonlySet<string> = new Set(['battle']);
const tooFar = msg('Далеко или за преградой');
type Hover = { token?: string; at?: Cell };
/** Keys that lean the d20 of the attack in the hand. */
const tilts: Readonly<Record<string, 'advantage' | 'disadvantage'>> = { Equal: 'advantage', NumpadAdd: 'advantage', Minus: 'disadvantage', NumpadSubtract: 'disadvantage' };
export function framed(tokens: readonly Token[], from: Spot, to: Spot): Token[] {
  const between = (n: number, a: number, b: number) => n >= Math.min(a, b) && n <= Math.max(a, b);
  return tokens.filter(t => { const m = spot(t); return between(m.x, from.x, to.x) && between(m.y, from.y, to.y); });
}
/** A pulled figure, walk with Shift, or a frame around several. */
type Drag = { id: string; at: Cell; walk: boolean } | { from: Spot; to: Spot };

/** The screen of the GM, in a fight and between the fights: only what belongs to the turn comes and goes. */
export function GmScreen({ view: received, images, send: dispatch, disabled, error }: GmScreenProps) {
  // The program that opened this window waits until the GM sees a table, whichever screen it is.
  useEffect(confirmDesktop, []);
  const stage = useRef<StageHandle>(null);
  /** What has been asked of the table last: its refusal is told in the words of that. */
  const asking = useRef<string>(undefined);
  const send: Send = (command, ...rest) => { asking.current = command.type; dispatch(command, ...rest); };
  const [chosenIds, pick] = useState<readonly string[]>([]), [taken, setTaken] = useState<Taken>();
  const view = received;
  const traveler = useMemo(() => travelerOf(received, chosenIds), [received, chosenIds]);
  const [secret, keepSecret] = useState(false), [hover, setHover] = useState<Hover>({});
  /** The figure to be pushed waits for a cell. */
  const [pushing, push] = useState<string>();
  const [notice, say] = useState(''), [card, showCard] = useState<string>(), [drag, setDrag] = useState<Drag>(), [ending, end] = useState(false);
  /** The telephone of the hero the GM acts for goes on working: whoever is first acts. */
  const [taking, take] = useLead(view);
  /** The player of this hero cannot move it while the GM does. */
  const held = useRef(false);

  const live = view.activeId === undefined || view.activeId === view.locationId, locked = disabled || !!view.paused || !live;
  const tokens = useMemo(() => onField(view), [view]), actor = actingToken(view), without = !!actor && !!view.without?.includes(actor.id);
  const asPlayer = !!actor && (isRuled(view, actor) || taking === actor.id || (without || trial) && taking !== null) && canLead(actor);
  /** Whoever the GM leads now: any mob, or a hero taken over from the player. */
  const leading = actor?.kind === 'mob' || asPlayer ? actor : traveler;
  const picked = useMemo(() => chosenIds.filter(id => tokens.some(t => t.id === id)), [chosenIds, tokens]);

  const answer = useAnswerMap(view);
  const free = !locked && !turnBlocked(view);
  /** Моб отвечает и в чужой ход: мастер выбирает его на карте и жмёт реакцию. Пока она в руке, прицел её. */
  const reactor = view.initiative && picked.length === 1 ? tokens.find(t => t.id === picked[0] && t.kind === 'mob' && t.id !== leading?.id) : undefined;
  const turn = useBattleHand(view, leading, send, locked, hover, secret), reply = useBattleHand(view, reactor, send, locked, hover, secret);
  const hand = reply.card ? reply : turn, mine = reply.card ? reactor : leading, aimed = hand.card;
  const shoved = pushing === undefined ? undefined : tokens.find(t => t.id === pushing);
  const muster = useMuster({ view, send, disabled: locked, say, take() { hold({}); tools.pick(null); } });
  const tools = useTools({ view, images, send, disabled: locked, say, stage, take() { hold({}); muster.stop(); } });
  const room = useRoom(stage, view, inset, tools.aside);
  // The figure walks while nobody else is chosen. A map that waits for an answer offers no steps.
  const walking = mine && free && !aimed && !taken && !shoved && !tools.busy && picked.every(id => id === mine.id) ? mine : undefined;
  const steps = useMemo(() => walking && stepsOf(view, walking), [view, walking]);
  const pull = drag && 'id' in drag ? drag : undefined, frame = drag && 'from' in drag ? drag : undefined;
  const pulled = pull && tokens.find(t => t.id === pull.id);
  // A figure that is only carried over needs no way.
  const leader = drag ? pull?.walk ? pulled : undefined : walking, goal = pull ? pull.at : hover.at;
  const plan = useMemo(() => leader && goal && !sameCell(leader, goal) ? routeTo(view, leader, goal) : undefined, [view, leader, goal]);
  const led = leader ?? pulled, way = useMemo(() => led && goal && !sameCell(led, goal) ? { actor: led, at: { x: goal.x, y: goal.y } } : undefined, [led, goal?.x, goal?.y]);
  const route = useMemo(() => leader && plan && !plan.reason ? routeView(view, leader, plan) : undefined, [view, leader, plan]);
  const tip = route && plan?.path?.at, warning = useMemo(() => plan && wayText(view, plan), [view, plan]);

  const newcomer = useMemo(() => taken && mobToken(taken), [taken]);

  // Without this player once again: what was given back before does not count.
  useEffect(() => { if (without) take(now => now === null ? undefined : now); }, [without]);
  // Whoever was in the hand was meant for this map and for this fight.
  useEffect(() => { setTaken(undefined); }, [view.locationId, !!view.initiative]);
  useEffect(() => { if (pushing !== undefined && !shoved) push(undefined); }, [pushing, shoved]);
  // A refusal of the table is read in the same place as one of the screen. The same words may come again: each answer frees the screen.
  useEffect(() => { if (error && !disabled) say(error === ru.range && struck.has(asking.current ?? '') ? tooFar : error); }, [error, disabled]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => say(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Marks change with every step of the mouse. A figure without one keeps its object and is not drawn again.
  const figures = useMemo(() => tokens.map(token => tokenView(view, token, images, { selected: picked.includes(token.id) })), [view, images, tokens, picked]);
  const fx = useOutcomes(view, live), signed = useMemo(() => fx.size ? figures.map(f => fx.has(f.id) ? { ...f, fx: fx.get(f.id) } : f) : figures, [figures, fx]);
  const marks = new Map(hand.marks);
  for (const id of answer.selected) marks.set(id, 'target');
  if (route?.hits) for (const { id } of plan!.exits) marks.set(id, 'chaser');
  const carried = pull && !pull.walk ? pulled : undefined;
  const shown = useMemo(() => {
    const odds = Object.fromEntries(hand.odds);
    // Somebody's figure takes the room under it: the neighbour below, or whoever stands across from it in the same cell.
    function room({ at, span = 1 }: TokenView) {
      const taken = signed.filter(({ at: below, span: wide = 1 }) => below.y <= at.y + span && at.y + span < below.y + wide && below.x < at.x + span && at.x < below.x + wide);
      const beside = taken.length > 0 && taken.every(({ at: below }) => below.x > at.x && below.y < at.y + span);
      return beside ? { beside } : { inside: taken.length > 0 };
    }
    const chance = (f: TokenView) => odds[f.id] && { ...odds[f.id]!, ...room(f) };
    return marks.size || carried ? signed.map(f => f.id === carried?.id
      // Whoever has shared a cell keeps its part of it.
      ? { ...f, at: { x: pull!.at.x + f.at.x - carried.x, y: pull!.at.y + f.at.y - carried.y } } : marks.has(f.id) ? { ...f, mark: marks.get(f.id), odds: chance(f), cover: hand.covers.get(f.id) } : f) : signed;
  }, [signed, marks, carried, pull, hand.odds, hand.covers]);
  /** Neither a fight nor its gathering: the group stands where the queue does, and nothing else moves. */
  const calm = !view.initiative && !view.initiativeCall;
  const seats = useMemo(() => withLair(view, (calm ? partyOf : seatsOf)(view, images, id => ({ picked: picked.includes(id) }))), [view, images, picked, calm]);
  // Nobody comes with an empty one, so it has no button.
  const waves = useMemo(() => (view.waves ?? []).filter(({ tokens }) => tokens.length).map(({ id, number, round, tokens }) =>
    ({ id, name: msg`Волна ${number}`, ...(round !== null && { round }), faces: tokens.map(t => faceOf(t, images)) })), [view.waves, images]);

  const part = { view, images, send, disabled: locked };
  const target = aimed && tokens.find(t => t.id === hover.token && marks.get(t.id) === 'target');
  const last = tokens.find(t => t.id === picked.at(-1)), reach = aimed?.aim.range ?? 0;
  /** Whoever stands in one cell with the figure under the pointer. */
  const mates = target ? tokens.filter(t => t.id !== target.id && t.id !== mine?.id && !t.defeated && t.x === target.x && t.y === target.y) : [];
  function toggle(id: string, add: boolean) {
    pick(add ? picked.includes(id) ? picked.filter(p => p !== id) : [...picked, id] : picked.length === 1 && picked[0] === id ? [] : [id]);
  }
  /** One thing in the hand at a time. */
  function hold(next: { taken?: Taken; push?: string }) {
    if (next.taken || next.push) { muster.stop(); tools.pick(null); }
    hand.drop();
    setTaken(next.taken);
    push(next.push);
  }
  function drop() {
    if (tools.busy) return tools.stop();
    if (aimed || taken || shoved) return hold({});
    pick([]);
    muster.stop();
  }
  function point(p: StagePoint) {
    if (answer.point(p)) return;
    say('');
    if (taken) {
      const cmd = addCommand(view, taken, landing(p)!);
      if (typeof cmd === 'string') say(cmd);
      else if (!locked) send(cmd, () => { if (!p.shift) setTaken(undefined); });
    } else if (shoved) shove(shoved, anchorAt(view, shoved, p));
    else if (tools.point(p) || muster.point(p)) return;
    else if (aimed) {
      if (hand.point({ token: p.token, at: p.cell }, true) === false) say(msg('Нужна другая цель'));
    }
    else if (p.token) toggle(p.token, p.shift);
    else if (picked.length && !walking) pick([]);
    else if (walking && !locked) {
      const at = stand(p)!, cmd = walkCommand(view, walking, routeTo(view, walking, at), at);
      if (typeof cmd === 'string') say(cmd);
      else send(cmd);
    }
  }
  /** Where it stops and what strikes it on the way the server decides. A refusal leaves it in the hand. */
  function shove(token: Token, at: Cell) {
    if (!locked && !sameCell(token, at)) send(pushCommand(token, at), () => push(now => now === token.id ? undefined : now));
  }
  const stand = (p: StagePoint) => walking && steps && anchorAt(view, walking, p, at => steps.plan.reachable.has(coord(at)));
  const landing = (p: StagePoint) => newcomer && anchorAt(view, newcomer, p, at => canPlace(tokens, newcomer, at));
  function reorder(id: string, before: string | null) {
    // The lair keeps its count: whoever is put before it stands before the next one in the queue.
    if (!locked && view.initiative && id !== lairSeat) send(orderCommand(view.initiative, id, before === lairSeat ? view.initiative.order.filter(one => one !== id)[view.lairRow!.place] ?? null : before));
  }
  const scoreProblem = (_id: string, value: number) => locked ? msg('Ждём ответа') : Math.abs(value) > 999 ? msg('Нужно целое число') : null;
  function score(id: string, value: number) {
    const cmd = scoreCommand(view, id, value);
    if (cmd && !locked) send(cmd);
  }
  /** Pressed in the journal: the hit points of this one are put right beside it on the map. */
  function correct(id: string) {
    const token = tokens.find(t => t.id === id);
    if (!token) return say(msg('Этой фигуры уже нет на карте'));
    hold({});
    tools.pick(null);
    muster.stop();
    pick([id]);
    stage.current?.show(spot(token));
  }
  function lease(id: string | null) {
    held.current = id !== null;
    send({ type: 'drag', id });
  }
  function dragged(from: StagePoint, to: StagePoint, end: boolean) {
    if (tools.drag(from, to, end) || !taken && muster.drag(from, to, end)) return;
    // A frame around figures may leave the map, a figure may not: past the edge it is back where it stood.
    const cancelled = to === from;
    if (to.outside && from.token) to = from;
    const token = tokens.find(t => t.id === from.token), given = to !== from, leased = held.current;
    if (end && leased) lease(null);
    // Whatever is in the hand follows the pointer and goes off where it is let go.
    if (taken || aimed && !byName(aimed.aim) || shoved) return end ? given ? point(to) : undefined : over(to);
    // A hand that trembles over the target still strikes it, and does not carry it away.
    if (aimed) { if (end && !cancelled && token && to.token === from.token) point({ ...from, shift: to.shift }); return; }
    if (!token) {
      if (!end) return setDrag({ from, to });
      setDrag(undefined);
      if (!given) return;
      const inside = framed(tokens, from, to).map(t => t.id);
      return pick(to.shift ? [...new Set([...picked, ...inside])] : inside);
    }
    if (locked && !leased) return setDrag(undefined);
    const at = draggedTo(view, token, from, to), walk = to.shift;
    if (!end) {
      if (token.kind === 'hero' && !leased) lease(token.id);
      return setDrag(now => now && 'id' in now && now.id === token.id && now.walk === walk && sameCell(now.at, at) ? now : { id: token.id, at, walk });
    }
    setDrag(undefined);
    if (locked || !given || sameCell(token, at)) return;
    const cmd = walk ? walkCommand(view, token, routeTo(view, token, at), at) : relocateCommand(view, token, at);
    if (typeof cmd === 'string') say(cmd);
    else send(cmd);
  }
  function over(p: StagePoint | null) {
    tools.hover(p);
    const next: Hover = !p || tools.busy ? {} : taken ? { at: landing(p) } : shoved ? { at: anchorAt(view, shoved, p) }
      : { token: p.token, at: aimed ? p.cell : p.token ? undefined : stand(p) };
    setHover(now => now.token === next.token && now.at?.x === next.at?.x && now.at?.y === next.at?.y ? now : next);
  }
  function show(id: string, add = false) {
    // The lair has no figure of its own: its owner has.
    if (id === lairSeat) { const [owner] = view.lairRow!.ids; if (owner) show(owner); return; }
    // Of two in one cell the map takes the one the act is meant for. The portrait names the other, as on the phone.
    if (aimed && byName(aimed.aim)) {
      say('');
      hand.point({ token: id }, true);
      return;
    }
    toggle(id, add);
    const token = tokens.find(t => t.id === id);
    if (token) stage.current?.show(spot(token));
  }
  // Whoever begins a turn stands clear of the queue and of the panel below. The rest of the time the map is moved by the GM alone.
  const turnShown = useRef<string>(undefined), turnNow = view.turn + ':' + view.initiative?.round;
  useEffect(() => {
    // While a question waits, the map has already made way for it, see useRoom. A turn that has begun meanwhile is shown after the answer.
    if (room.busy || turnShown.current === turnNow) return;
    turnShown.current = turnNow;
    const token = tokens.find(t => t.id === view.turn), at = token && stage.current?.place(spot(token));
    if (!at) return;
    // The whole figure, not its middle alone: half of it under a panel is as good as lost.
    const half = cellSize * stage.current!.scale * span(token) / 2;
    if (at.y - half < inset.top || at.y + half > innerHeight - inset.bottom || at.x - half < inset.left || at.x + half > innerWidth) stage.current!.show(spot(token));
  }, [turnNow, room.busy]);
  useScreenKeys(event => {
    // The plus of the main keyboard is pressed with Shift.
    const tilt = tilts[event.code];
    if (tilt && hand.ways && !event.altKey && !event.ctrlKey && !event.metaKey) return hand.ways.onMode(hand.ways.mode === tilt ? 'normal' : tilt);
    if (event.key === 'Enter' && hand.can) {
      event.preventDefault();
      hand.commit();
      return;
    }
    if (event.altKey || event.shiftKey) return;
    if (event.ctrlKey || event.metaKey) {
      if (event.code !== 'KeyZ' || !view.undo) return;
      event.preventDefault();
      // Behind a picture and from another scene too, the same as in the journal.
      if (!disabled) send({ type: 'undo', id: view.undo.id });
    } else if (event.code === 'Space') {
      // The turn of a hero is not ended by a key: the player may be back already.
      const cmd = skipLegend(view) ?? (mine?.kind === 'mob' && !locked && passCommand(view));
      if (cmd && !disabled) send(cmd);
    } else if (event.code === 'KeyH') {
      if (!locked) sendAll(send, hideCommands(tokens.filter(t => picked.includes(t.id))));
    } else if (event.key === 'Escape') {
      if (tools.busy) return tools.stop();
      hold({});
      pick([]);
      muster.stop();
    }
  });

  return <GmUi screen="gm" className="gm-screen" data-testid={testId('next-gm')}>
    <BattleStage view={view} images={images} tokens={shown} gestures="mouse" fit="cover" inset={{ ...inset, left: room.left }} handle={stage} way={way} tokenChildren={signsUnder(view)}
      pickedPlace={tools.place} onRemovePlace={view.paused || !live ? undefined : uid => {
        if (locked) return;
        // The cross at the shadow of an exile ends what holds him away.
        const holds = view.tokens.find(t => t.id === uid && t.exiled)?.effects?.filter(e => e.away).map(e => e.uid);
        send(holds ? { type: 'effect', change: { kind: 'end', uids: holds } } : placeCommand(view, { kind: 'remove', uid }));
      }}
      className={aimed || taken || shoved || muster.busy || tools.busy ? 'gm-aiming' : undefined} onPoint={point} onHover={over} onDrag={dragged} onBack={drop}
      onHold={id => { if (tools.busy) tools.stop(); else if (aimed || taken || shoved) hold({}); else pick([id]); }}
      under={<>
        {!way && view.terrain?.relief && <ReliefInk value={view.terrain.relief} grid={view.grid ?? defaultGrid} />}
        <Lamps view={view} />
        {muster.under}{tools.under}
        {steps && <><CellMarks cells={steps.safe} look="move" /><CellMarks cells={steps.risky} look="risk" /><CellMarks cells={steps.danger} look="hazard" /></>}
        {answer.picked.point && <CellMarks look="jump" cells={[answer.picked.point]} />}
        {(hand.card?.aim.strike || hand.card?.aim.loose) && hand.pick.point && <CellMarks look="jump" cells={[hand.pick.point]} />}
        {hand.overlay && <AreaMark draft {...hand.overlay} label={aimed?.name} />}
        {!!hand.pick.cells?.length && <CellMarks look="jump" cells={hand.pick.cells} />}
      </>}
      over={<>
        {muster.over}{tools.over}
        {pulled && <CellMarks cells={footprint(pulled, carried ? undefined : pull!.at)} look="jump" />}
        {frame && <i className="gm-frame" style={{ left: Math.min(frame.from.x, frame.to.x) * cellSize, top: Math.min(frame.from.y, frame.to.y) * cellSize,
          width: Math.abs(frame.to.x - frame.from.x) * cellSize, height: Math.abs(frame.to.y - frame.from.y) * cellSize }} />}
        {route && <RouteLayer route={route} />}
        {tip && warning && <b className="map-feet" data-part="way" style={{ left: (tip.x + span(leader!) / 2) * cellSize, top: tip.y * cellSize }}>{warning}</b>}
        {shoved && hover.at && <CellMarks cells={footprint(shoved, hover.at)} look="jump" />}
        {aimed?.aim.repeat && [...new Set(hand.pick.targets)].map(id => {
          const token = tokens.find(t => t.id === id), times = hand.pick.targets!.filter(one => one === id).length;
          return token && times > 1 && <b key={id} className="map-feet gm-times" data-part="times" style={{ left: (token.x + span(token)) * cellSize, top: token.y * cellSize }}>×{times}</b>;
        })}
        {newcomer && hover.at && <CellMarks cells={footprint(newcomer, hover.at)} look="jump" />}
        {mine && reach > 0 && <ReachRing at={spot(mine)} radius={reach / feetPerCell + span(mine) / 2} />}
        {mine && target && <RouteLayer route={{ path: [], tone: 'danger', hits: [{ from: spot(mine), at: spot(target) }] }} />}
      </>} />
    <div className="gm-shade" />
    <InitiativeTrack className="gm-queue" data-part="queue" view="gm" phase={view.initiative || calm ? 'fight' : 'place'} label={calm ? msg('Группа') : undefined} round={view.initiative?.round} seats={seats}
      onPick={show} onOpen={id => showCard(id === lairSeat ? view.lairRow!.ids[0] : id)} onMove={view.initiative && reorder} {...(view.initiative && { onInitiative: score, checkInitiative: scoreProblem })} {...muster.queue} />
    <div className="gm-left">
      <div className="gm-corner">
        <div className="gm-corner-row">
          {!trial && <TableMenu view={view} send={send} disabled={disabled} error={error} />}
          {(view.initiative || calm) && <GmAdd view={view} images={images} disabled={locked} taken={taken} onTake={taken => hold({ taken })} />}
          {view.initiative && <EndFight blocked={turnBlocked(view)} onEnd={() => end(true)} />}
        </div>
      </div>
      <div className="gm-doors"><SaveMark view={view} disabled={disabled} />{!trial && <PrepDoor />}</div>
      <div className="gm-lane">
        <div className="gm-rail-side">{tools.rail}{!trial && <><PlayersTool view={view} />
          <GmAside view={view} send={send} disabled={disabled} blocked={live ? undefined : msg('Игроки в другой сцене')} /></>}</div>
        <div className="gm-stack">
          {tools.panel}
          {view.initiative && <WaveCalls waves={waves} onCall={wave => { if (!locked) send({ type: 'callWave', wave }); }} />}
          <LairCalls {...part} />
          <GmDecisions {...part} error={error} map={answer} />
        </div>
      </div>
    </div>
    <div className="gm-side">
      {!trial && <GmTv {...{ view, images, send, disabled, error, stage }} selected={last} />}
      {view.soundtrack && <div className="gm-music"><Soundtrack key={view.soundtrack.videoId + ':' + view.soundtrack.start} music={view.soundtrack} /></div>}
      {/* An entry is undone behind a picture and from another scene too: only the lost connection stops it. */}
      <GmLog {...part} disabled={disabled} onTarget={live ? correct : undefined} />
    </div>
    <GmTurn {...part} traveler={traveler} hand={turn} aim={hand} secret={secret} onSecret={() => keepSecret(!secret)}
      asPlayer={!!traveler || asPlayer} onAsPlayer={on => { hold({}); take(on ? actor?.id : null); }} />
    <GmMuster {...part} {...muster.panel} />
    {!traveler && <GmParty {...part} disabled={disabled} />}
    {live && <GmEnd view={view} send={send} disabled={locked} error={error} open={ending} onOpen={end} />}
    {last && !aimed && !taken && !shoved && !muster.busy && !tools.busy && !drag && <Beside stage={stage} at={{ x: last.x + span(last) / 2, y: last.y }}>
      {at => <GmQuick {...part} error={error} picked={picked} at={at} onPick={pick} onPush={picked.length === 1 ? () => hold({ push: last.id }) : undefined}
        reactions={reply.cards.filter(byReaction)} onReact={id => { hold({}); reply.take(id, true); }} />}</Beside>}
    <GmAway view={view} send={send} disabled={disabled} live={live} />
    {(notice || taken || shoved || mates.length > 0) && <p className="gm-notice" role="status">{notice || (mates.length && !taken && !shoved ? msg`Цель: ${(target as Token).name}. ${mates.map(t => t.name).join(', ')} — портретом сверху` : shoved ? msg`${shoved.name}: куда?` : msg`${taken!.mob.name}: куда? Shift — ещё`)}</p>}
    {card && <GmCard {...part} id={card} onClose={() => showCard(undefined)}>
      {muster.sign(card)}
    </GmCard>}
  </GmUi>;
}
