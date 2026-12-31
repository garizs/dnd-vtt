import type { FieldFx, Hand, TokenMark } from '@garizs/dnd-ui/play';
import { EndTurnButton } from '@garizs/dnd-ui/Arc';
import { Button } from '@garizs/dnd-ui/Button';
import { AreaMark, CellMarks, RouteLayer } from '@garizs/dnd-ui/Field';
import { EffectPile } from '@garizs/dnd-ui/Moments';
import { PlayBattle, type PlayMode } from '@garizs/dnd-ui/PlayBattle';
import { useTopWindow } from '@garizs/dnd-ui/Sheet';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { canStandUp, standPrice } from '@vtt/shared/table/actions.ts';
import { isProne } from '@vtt/shared/table/effects.ts';
import type { Bad } from '@vtt/shared/table/field.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import { useBattleHand } from './battle.ts';
import { useAnswerMap } from './BattleInput.tsx';
import { choosing } from '../../sheet/battle-pages.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { faceOf, healthOf, nameOf, onField, seatsOf, spot, tokenView, type Pictures } from './battle-model.ts';
import { edgesOf, signEdges } from './battle-camera.ts';
import { BattleStage, type StageHandle, type StagePoint } from './BattleField.tsx';
import type { Send } from './connection.ts';
import { signsUnder } from './figure-signs.tsx';
import { guestCommand, guestModel } from './guest-model.ts';
import type { HealthPanel } from './HealthPanel.tsx';
import { chaseOf, goAnswer, heroOf, routeOf } from './hero-walk.ts';
import { msg } from './i18n.ts';
import { isRuled, ruledWord, waitText } from './links.ts';
import { useUprightPhone } from './media.ts';
import { entryCells, middleOf, musterSeats, placeAt, taken } from './muster.ts';
import { MusterSeat } from './MusterSeat.tsx';
import { ru } from './ru.ts';
import { useToast } from './toast.ts';
import { cellViews } from './unseen.ts';
import { TableUi } from './Ui.tsx';
import { tableLabels } from './ui-table-labels.ts';
import { deathOf } from '../../sheet/play-events.ts';
import { useMoods, useNamed, usePlayed } from '../../sheet/play-feed.ts';
import { HabitsScreen } from '../../sheet/PlayDice.tsx';
import { PlayDown, useDeathRoll, useLifeSave } from '../../sheet/PlayDown.tsx';
import { EffectCard, effectViews } from '../../sheet/PlayEffects.tsx';
import { PlayLook, studied } from '../../sheet/PlayLook.tsx';
import { LaterCheck, useQuestion } from '../../sheet/PlayPrompts.tsx';
import { noteOf } from './movement-modes.ts';
import { useMeasure } from './Ruler.tsx';
import { usePlayRoute } from '../../sheet/usePlayRoute.ts';
import { besides, platesOf, showAsked, showHero, showMuster, useAimRoom, useResized } from '../../sheet/useAimRoom.ts';
import { useHabits } from '../../sheet/play-habits.ts';
import '../../sheet/play-table.css';
import './play-guest.css';

/** What the window of the guest opens with: everything, the look or the dice. */
export type GuestPart = 'marks' | 'look' | 'dice';

/** The screen of a hero without a sheet, in a fight and between the fights: the same map, queue and arc. Outside a fight he walks freely, nobody counts
 * feet or turns, and dice of his own take the corner. The server decides everything. */
export function PlayGuest({ view, images, send, disabled, offline, error, bad, hp, tools, onRest }: {
  view: View; images: Pictures; send: Send; disabled: boolean; /** The page takes no taps until the table is back. */ offline?: boolean; error: string; /** Why the own dice have not been taken. */ bad?: Bad; /** The window of the hit points and the way back. */ hp: HealthPanel; /** The window with free dice, slots and the look of the hero. */ tools(close: () => void, part: GuestPart): ReactNode;
  /** Calls the group to a rest, or opens the rest that goes on. */ onRest(): void;
}) {
  const me = heroOf(view)!, stage = useRef<StageHandle>(null);
  const [left, keep] = useHabits(), hand: Hand = left.left ? 'left' : 'right', tall = useUprightPhone(), edges = edgesOf(hand, tall);
  const [toast, say] = useToast(), [wrong, refuse] = useToast(), [chosen, choose] = useState<string>(), [looked, look] = useState<string>();
  const [shake, tremble] = useState<string | null>(null);
  const muster = view.initiative ? undefined : view.muster, mine = !!view.initiative && view.turn === me.id, down = !!deathOf(view), calm = !view.initiative && !view.initiativeCall && !muster;
  const free = (mine || calm) && !down && !isRuled(view, me) && !view.hold?.length;
  const pages = useMemo(() => guestModel(view), [view]), [listed, list] = useState(false), [habits, showHabits] = useState(false), [tooled, showTools] = useState<GuestPart>();
  /** The dice of a study lead back to its enemy: what they have opened is told in that window. */
  const onAnswered = ({ kind, target }: Prompt) => { if (kind === 'study' && target) look(target); };
  const battle = useBattleHand(view, me, send, disabled), answerMap = useAnswerMap(view);
  const { fall, signs, flying } = useDeathRoll(me), news = usePlayed(view, flying), question = useQuestion(view, send, disabled, bad, { hand, say, images, onAnswered, map: answerMap }), asked = !!question?.mode;
  useNamed(view, me, news, say);
  const top = useTopWindow(), answer = useMoods(view, looked, !!top && (!looked || top.matches('.ui-dice-screen')), look), onToast = toast ? undefined : answer?.onTap;
  // Drawn as the dice have told it, done by what the table has sent.
  const { told } = news, seen = heroOf(told) ?? me, death = deathOf(told), risen = death ? undefined : signs;
  const acting = useMemo(() => effectViews(told, seen), [told, seen]);
  const picked = chosen === undefined ? undefined : pages.find(chosen), act = picked && !picked.reason && !down ? picked : undefined;

  // A half-made choice belongs to the former moment.
  useEffect(() => choose(undefined), [view.turn, view.initiative?.round, muster?.call]);
  useEffect(() => {
    if (!shake) return;
    const timer = window.setTimeout(() => tremble(null), 400);
    return () => window.clearTimeout(timer);
  }, [shake]);
  /** Another question lies on the screen under the window of the study, so the window makes way. */
  const takeUp = () => question?.back ? question.back() : look(undefined);
  // A question is seen at once, whatever is open. Only the dice of a study belong to its window and lie over it.
  useEffect(() => { if (asked) { if (question?.kind !== 'study') look(undefined); list(false); showHabits(false); showTools(undefined); hp.close(); } }, [question?.id, asked]);
  /** The dice that follow an answer are seen on an upright phone too, and only then it asks to be turned for the fight. */
  const [answered, stay] = useState(false);
  useEffect(() => {
    if (asked) return stay(true);
    const timer = window.setTimeout(() => stay(false), 5000);
    return () => window.clearTimeout(timer);
  }, [asked]);
  const refusal = disabled ? '' : error;
  useEffect(() => { if (refusal) say(muster && refusal === ru.occupied ? taken : refusal); }, [refusal]);

  const zone = useMemo(() => muster ? entryCells(view) : [], [view, muster]);
  const home = () => { if (me.away) return; stage.current?.show(spot(me), Math.max(stage.current.scale, 1)); showHero(stage.current, root.current, me, besides(me, view.tokens)); if (muster) showMuster(stage.current, root.current, me, zone, view.tokens); };
  useEffect(home, [mine, me.away, tall]);
  // The hero is not on the map yet, so the phone shows where it may enter.
  useEffect(() => { if (!me.away || !zone.length) return; stage.current?.show(middleOf(zone)); showMuster(stage.current, root.current, me, zone, view.tokens); }, [muster?.call]);

  const picks = battle.pick.targets ?? [], watched = view.tokens.filter(t => (picks.length ? picks : battle.card?.aim.targets ?? []).includes(t.id));
  const aimed = useMemo(() => battle.card && {}, [battle.card, picks.join()]), { battle: root, bottom, regain, again } = useAimRoom({ stage, me, act: aimed, watched, picked: picks.length > 0 }), applied = useRef(-Infinity);
  useResized(() => {
    if (battle.card) again();
    else if (muster) showMuster(stage.current, root.current, me, zone, view.tokens);
    else {
      if (!asked) showHero(stage.current, root.current, me, besides(me, view.tokens));
      showSpoken();
    }
  });
  useEffect(() => {
    if (battle.card || asked) return;
    if (performance.now() - applied.current > 500) regain();
    showHero(stage.current, root.current, me, besides(me, view.tokens));
  }, [mine, me.x, me.y, hand, tall, down, !battle.card]);
  function showSpoken() {
    const one = asked ? view.prompts?.find(p => p.id === question.id) : undefined, ids = one ? [me.id, one.by, one.target] : !battle.card && news.plated ? [me.id, news.plated.actor, ...news.plated.results.map(row => row.id)] : [];
    showAsked(stage.current, root.current, ids.map(id => view.tokens.find(t => t.id === id)));
  }
  useEffect(showSpoken, [asked && question.id, news.plated?.id]);
  const { plan, cells, going, way, walk, clear } = usePlayRoute({ view, me, free: free && !act && !battle.card, send, disabled, say });
  const { line, measure } = useMeasure({ view, send, disabled, off: offline || !!act || !!battle.card || !!muster || !!me.away, say });
  const chasers = going?.plan.exits ?? [], marked = chasers.map(exit => exit.id).join();
  const over = JSON.stringify([...news.fx, ...(risen ? [[me.id, [...news.fx.get(me.id) ?? [], ...risen]]] : [])]);
  const tokens = useMemo(() => {
    const marks = new Set(marked.split(',')), fx = new Map<string, FieldFx[]>(JSON.parse(over));
    return [...onField(told).map(token => tokenView(told, token, images,
       { mark: answerMap.selected.has(token.id) ? 'target' : (battle.marks.get(token.id) ?? (marks.has(token.id) ? 'chaser' satisfies TokenMark : undefined)),
        odds: battle.odds.get(token.id), cover: battle.covers.get(token.id), fx: fx.get(token.id) })), ...cellViews(fx)];
  }, [told, images, marked, over, battle.marks, battle.odds, battle.covers, answerMap.selected]);
  const seats = view.initiative ? seatsOf(told, images).filter(s => s.fate !== 'dead') : [];

  function tap(key: string) {
    const tile = pages.find(key);
    if (!tile || disabled) return;
    clear();
    if (tile.battle && !tile.reason) { choose(undefined); return battle.take(key); }
    battle.drop();
    if (!tile.reason) return choose(key);
    tremble(key);
    say(tile.reason);
  }
  function read(key: string) {
    const tile = pages.find(key);
    if (tile) say([tile.name, tile.hint].filter(Boolean).join('. '));
  }
  function apply() {
    const cmd = act && guestCommand(view, act);
    if (cmd && !disabled) send(cmd, () => choose(undefined));
  }
  function examine(id: string) {
    const token = view.tokens.find(t => t.id === id);
    if (token?.kind === 'mob') look(id);
    else if (token && token.id !== me.id) say(nameOf(token).name);
  }
  function point(p: StagePoint) {
    if (answerMap.point(p)) return;
    if (battle.card) { if (battle.point({ token: p.token, at: p.cell }) === false) refuse(msg('Нужна другая цель')); return; }
    const place = muster && placeAt(view, p.cell);
    if (place) {
      if (typeof place === 'string') say(place);
      else if (!disabled) send(place);
      return;
    }
    clear();
    if (p.token && p.token !== me.id) examine(p.token);
    else if (free && !act) walk(p.cell);
  }
  function seat(id: string) {
    const token = view.tokens.find(t => t.id === id);
    if (!token || token.away) return;
    stage.current?.show(spot(token));
    examine(id);
  }
  const saveLife = useLifeSave(me, send, disabled);
  const endTurn = () => { if (!disabled && view.initiative) send({ type: 'advance', id: me.id, revision: view.initiative.revision }); };

  const { art, image } = faceOf(me, images), face = { name: me.name, ...(art && { art }), ...(image && { image }) };
  function modeOf(): PlayMode {
    if (question?.mode) return question.mode;
    if (view.waitingFor) return { kind: 'wait', text: waitText({ waitingFor: view.waitingFor }) };
    if (muster && !me.defeated) return { kind: 'custom', content: <MusterSeat {...{ view, send, disabled, bad, hand }} /> };
    if (isRuled(view, me)) return { kind: 'wait', text: ruledWord };
    if (death) return { kind: 'custom', content: <>
      <PlayDown {...{ death, fall, hand }} hero={{ ...face, color: me.color }} onRoll={saveLife} />
      {mine && <EndTurnButton ready={death.state !== 'roll'} disabled={disabled} hand={hand} onTap={endTurn} />}
    </> };
    if (view.hold?.length) return { kind: 'wait', text: waitText(view) };
    const aiming = choosing(view, battle, read, undefined, refuse);
    if (aiming?.kind === 'aim') return { ...aiming, aim: { ...aiming.aim, ...(wrong && { ask: wrong }) }, yes: { ...aiming.yes, onTap() { applied.current = performance.now(); aiming.yes.onTap(); } } };
    if (act) return { kind: 'aim', onCancel: () => choose(undefined),
      aim: { title: act.name, ask: act.ask, ...(act.cost !== 'free' && { price: { kind: act.cost, text: '' } }) },
      yes: { art: act.art, label: act.name, reaction: act.cost === 'reaction', onTap: apply } };
    if (view.initiative && !mine) return { kind: 'watch', reactions: pages.reactions };
    if (going?.command) {
      const question = chaseOf(view, chasers.map(exit => exit.id), images, undefined, going.plan.hazards, going.risk, going.over, going.edge);
      return { kind: 'ask', ask: { question, answers: [goAnswer(question)], decline: { label: msg('Остаться') },
        onAnswer: key => { if (key) send(going.command!, clear); else clear(); } } };
    }
    if (calm) return { kind: 'custom', content: <div className="play-free" data-hand={hand}>
      <Button data-part="rest-ask" onClick={onRest}><SystemSymbol id="system:moon" size={24} stroke={1.6} />{msg('Отдых')}</Button>
      <Button data-part="look" onClick={() => showTools('look')}><SystemSymbol id="system:user" size={24} stroke={1.6} />{msg('Облик')}</Button>
      <Button data-main="" data-part="dice" onClick={() => showTools('dice')}><SystemSymbol id="system:dice-5" size={36} stroke={1.5} />{msg('Кубики')}</Button>
    </div> };
    // The hero does not answer the call for initiative himself.
    if (!view.initiative) return { kind: 'custom', content: null };
    return { kind: 'turn', ready: pages.spent.action && pages.spent.bonus };
  }

  /** own: the hero's own way is asked about, and no roll of the past belongs to it. */
  const mode = modeOf(), own = mode.kind === 'ask' && !asked;
  const enemy = view.tokens.find(t => t.id === looked && t.kind === 'mob');
  const stuck = canStandUp(me) ? undefined : standPrice(me) ? ru.range : msg('Скорость 0');
  const stand = () => { const cmd = guestCommand(view, { change: 'stand' }); if (stuck) say(stuck); else if (cmd && !disabled) send(cmd); };
  return <>
    <TableUi surface="play" style={{ display: 'contents' }}><div className="play-turn-phone" role="status"><SystemSymbol id="system:device-rotated" size={76} stroke={1.3} /><strong>{mine ? msg('Ваш ход') : muster || view.initiativeCall ? msg('Мастер собирает инициативу') : msg('Идёт бой')}</strong><span>{msg('Поверните телефон')}</span></div></TableUi>
    <TableUi surface="play" className="play-guest">
      <PlayBattle ref={root} data-testid={testId('next-phone')} upright={calm || asked || answered} labels={tableLabels} mode={mode} busy={disabled} offline={offline ? () => {} : undefined} hand={hand}
        field={<BattleStage view={view} images={images} tokens={tokens} gestures="touch" fit="cover" full inset={{ ...edges, bottom: Math.max(bottom, edges.bottom) }} signs={signEdges(hand, seats, tall)} plates={() => platesOf(root.current)} arc={tall ? undefined : hand} handle={stage} way={way} onPoint={point} onHold={examine} onMeasure={measure} tokenChildren={signsUnder(view)}
          under={<>{battle.overlay && <AreaMark draft {...battle.overlay} label={battle.card?.name} />}
            {answerMap.picked.point && <CellMarks look="jump" cells={[answerMap.picked.point]} />}
            {(battle.card?.aim.strike || battle.card?.aim.loose) && battle.pick.point && <CellMarks look="jump" cells={[battle.pick.point]} />}
            {!!battle.pick.cells?.length && <CellMarks look="jump" cells={battle.pick.cells} />}
            <CellMarks look="entry" cells={zone} /><CellMarks look="move" cells={cells.move} /><CellMarks look="risk" cells={cells.risk} /><CellMarks look="hazard" cells={cells.danger} /></>}
          over={going ? <RouteLayer route={routeOf(view, me, going.plan)} /> : line} />}
        // Without a sheet the hits are kept by the player, and until then there is only the word.
        hero={{ ...face, health: healthOf(told, seen) ?? { kind: 'words', text: ru.hp }, onClick: () => hp.open(me) }}
        queue={view.initiative ? { phase: 'fight', round: view.initiative.round, onPick: seat, seats }
          : muster?.heroes.length ? { phase: 'place', onPick: seat, seats: musterSeats(view, images) } : undefined}
        effects={<>
          {question?.later && <LaterCheck {...question.later} />}
          <EffectPile data-testid={testId('own-effects')} effects={acting} onTap={() => list(true)} />
          <Button className="play-table-home" data-part="home" aria-label={msg('К герою')} onClick={home}><SystemSymbol id="system:focus-2" size={22} /></Button>
          <Button className="play-table-home" data-part="habits-open" aria-label={msg('Кубики и удар вслед')} onClick={() => showHabits(true)}><SystemSymbol id="system:hand-stop" size={22} /></Button>
          <Button className="play-table-home" data-testid={testId('guest-tools')} aria-label={msg('Кости, ячейки и облик')} onClick={() => showTools('marks')}><SystemSymbol id={calm && mode.kind === 'custom' && !down ? 'system:dots-vertical' : 'system:dice-5'} size={22} /></Button>
        </>}
        pages={pages.pages} page="com" onPage={() => {}} tiles={pages.acts.com!} main={pages.main} spent={pages.spent}
        onTile={tap} onHold={read} shake={shake} onEndTurn={calm ? undefined : endTurn} roll={own && !news.rolling || enemy && studied(news) ? undefined : news.roll} notice={disabled ? error : ''} toast={toast ?? answer?.text} onToast={onToast}
        move={calm ? undefined : { left: plan.remaining, max: plan.budget, ...noteOf(me), ...(free && isProne(me) && { stand: { feet: standPrice(me), ...(stuck && { reason: stuck }), onTap: stand } }) }}>
        {listed && <EffectCard token={me} {...{ view, send, disabled }} effects={acting} onClose={() => list(false)} />}
        <HabitsScreen {...{ me, send, disabled, hand }} onHand={() => keep({ left: hand === 'right' })} open={habits} onClose={() => showHabits(false)} />
      </PlayBattle>
    </TableUi>
    <TableUi surface="play" style={{ display: 'contents' }}>{hp.undoButton}</TableUi>
    {hp.dialog}{tooled && tools(() => showTools(undefined), tooled)}
    {enemy && <PlayLook {...{ view, images, send, disabled, offline, news }} spent={pages.spent.action} note={toast ?? answer?.text} onNote={onToast} token={enemy} onWaiting={takeUp} onClose={() => look(undefined)} />}
  </>;
}
