import { pointPick, useBattleHand } from '../src/table/battle.ts';
import { choosing, handPages, stableKey } from './battle-pages.ts';

import { samePlane } from '@garizs/dnd-core/data/borderStep';
import { PlayCard, type PlayInfo, type TableCombatProps } from '@garizs/sheet-host';
import { concentrationOf } from '@garizs/dnd-core/active';
import type { Pull } from '@garizs/dnd-ui/ActionButton';
import { Button } from '@garizs/dnd-ui/Button';
import { CellMarks, ReachRing, RouteLayer } from '@garizs/dnd-ui/Field';
import type { FieldFx, Hand, TokenMark, TokenView } from '@garizs/dnd-ui/play';
import { PlayBattle } from '@garizs/dnd-ui/PlayBattle';
import { EffectPile } from '@garizs/dnd-ui/Moments';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { useTopWindow } from '@garizs/dnd-ui/Sheet';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { actionsOf, canStandUp, standPrice } from '../../shared/src/table/actions.ts';
import { feetPerCell } from '../../shared/src/table/distance.ts';
import { isProne } from '../../shared/src/table/effects.ts';
import { contains, span } from '../../shared/src/table/footprint.ts';
import type { Prompt } from '../../shared/src/table/prompts.ts';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import { testId } from '../../shared/src/table/test-ids.ts';
import { cellSize, edgesOf, signEdges } from '../src/table/battle-camera.ts';
import { faceOf, healthOf, nameOf, onField, seatsOf, spot, tokenView } from '../src/table/battle-model.ts';
import { BattleStage, type StageHandle, type StagePoint } from '../src/table/BattleField.tsx';
import type { Send } from '../src/table/connection.ts';
import { signsUnder } from '../src/table/figure-signs.tsx';
import { chaseOf, heroOf, routeOf } from '../src/table/hero-walk.ts';
import { msg } from '../src/table/i18n.ts';
import { useUprightPhone } from '../src/table/media.ts';
import { entryCells, middleOf, musterSeats, placeAt, taken } from '../src/table/muster.ts';
import { ru } from '../src/table/ru.ts';
import { useLasting, useNudge, useToast } from '../src/table/toast.ts';
import { uiLabels } from '../src/table/ui-labels.ts';
import { cellViews, feltOf, feltView, sensedViews } from '../src/table/unseen.ts';
import { deathOf } from './play-events.ts';
import { useMoods, useNamed, usePlayed } from './play-feed.ts';
import { useHabits } from './play-habits.ts';
import { modeOf } from './play-modes.tsx';
import { hideoutsOf } from './play-things.ts';
import { PlayCheck, skillsOf } from './PlayCheck.tsx';
import { useDeathRoll, useLifeSave } from './PlayDown.tsx';
import { EffectCard, effectViews } from './PlayEffects.tsx';
import { marksOf } from './play-marks.ts';
import { PlayHero } from './PlayHero.tsx';
import { LevelSign } from './PlayLevel.tsx';
import { PlayLook, studied } from './PlayLook.tsx';
import { PlayMuster } from './PlayMuster.tsx';
import { LaterCheck, OfflineSign, useQuestion } from './PlayPrompts.tsx';
import { useSession } from './Session.tsx';
import { QuestionSign } from './SheetQuestion.tsx';
import { besides, platesOf, showAsked, showHero, showMuster, useAimRoom, useResized } from './useAimRoom.ts';
import { askedOf } from '../src/table/prompt-words.ts';
import { isRuled } from '../src/table/links.ts';
import { noteOf } from '../src/table/movement-modes.ts';
import { useMeasure } from '../src/table/Ruler.tsx';
import { usePlayRoute } from './usePlayRoute.ts';
import { closedWord } from './closed-word.ts';
import { AnswerPlace, PickedPlace, useAnswerMap } from '../src/table/BattleInput.tsx';
import './play-table.css';

type Props = TableCombatProps & {
  /** Between fights: to the former tab, where the hit points and the marks are edited by hand. A fight has no other screen but this one. */ exit(): void;
  /** To the sheet itself. */ open?(page: 'sheet' | 'items'): void;
};
/** The cards over the map. */
/** How the map stood when a curtain or a picture has closed it: under what circumstances, its middle in cells and its scale. */
type Stood = { when: string; at: { x: number; y: number }; scale: number };
type Laid = { card?: { info: PlayInfo; key?: string }; listed: boolean; looked?: string; fought?: true };

/** A cell of at least 52 points: a finger must hit it. */
const nearest = 1;
/** Farther than this a ring around the hero is wider than any screen. */
const widest = 100;

/** The map of the hero's sheet, in a fight and between fights. Everything is decided by the server, this only shows its view. */
export function PlayTable(props: Props) {
  const { view, error, openScreen } = useSession(), me = view && heroOf(view);
  // The older question of the table steps aside while this screen shows its own.
  useLayoutEffect(() => openScreen(), [openScreen]);
  // A fight often begins on another map, and the page of the former one goes with its cards.
  const laid = useRef<Laid>(undefined), stood = useRef<Stood>(undefined);
  if (!view || view.paused || !me?.movement) return <div className="play-table-closed" data-tone="dark">
    <p role="status">{error || closedWord(view, 'here') || ru.paused}</p>
    <Button onClick={() => props.open ? props.open('sheet') : props.exit()}>{msg('Открыть лист')}</Button>
  </div>;
  return <Fight key={view.locationId + ':' + me.id} {...props} {...{ view, me, laid, stood }} />;
}

function Fight({ c, sheet, exit, open: openSheet, view, me, laid, stood: before }: Props & { view: View; me: Token; laid: RefObject<Laid | undefined>; stood: RefObject<Stood | undefined> }) {
  const { images, send: dispatch, disabled, ready, busy, resending, error, bad, level, called, tableCall, tellBusy, aiming, endAim } = useSession();
  const stage = useRef<StageHandle>(null);
  const [toast, say] = useToast(), [wrong, refuse] = useToast(), [nudged, nudge] = useNudge(), [why, explain] = useToast();
  /** What has been asked of the table last: its refusal is told in the words of that. */
  const asking = useRef<string>(undefined);
  const send: Send = (command, ...rest) => { asking.current = command.type; dispatch(command, ...rest); };
  const [page, setPage] = useState('atk'), [acting, showActs] = useState(false);
  const [shake, tremble] = useState<string | null>(null);
  const [looked, look] = useState<string>();
  const [card, open] = useState<Laid['card']>(), [listed, list] = useState(false), [checking, check] = useState(false);
  /** Where to hide is on the map after a tap on «Засада» that has been refused, until the hero goes there. */
  const [seeking, seek] = useState(false);
  const [habits, keep] = useHabits(), hand: Hand = habits.left ? 'left' : 'right', tall = useUprightPhone();

  const muster = view.initiative ? undefined : view.muster;
  const currentActor = view.initiative && view.battle?.some(t => t.id === view.turn) ? view.tokens.find(t => t.id === view.turn) : undefined;
  const driver = currentActor ?? me;
  const calm = !view.initiative && !muster, mine = !!view.initiative && view.turn === driver.id, down = driver === me && !!deathOf(view);
  const [picked, pick] = useState<{ no: number; id: string }>();
  const target = aiming?.state === 'on' ? aiming : undefined;
  const rollFor = target && picked?.no === target.no ? view.tokens.find(t => t.id === picked.id && !t.away) : undefined;
  // Whose moment it is to act: one's own turn, or no fight at all.
  const able = (mine || calm) && !isRuled(view, driver), quiet = !down && !target && !view.hold?.length && !view.waitingForGM && !view.waitingFor;
  /** «Мантия вдохновения» lets him walk in the turn of another. */
  const free = quiet && able;

  const favourite = habits.main?.[c.id];
  const moment = [view.turn, view.initiative?.round, view.locationId].join('/'), { fall, signs, flying } = useDeathRoll(me), news = usePlayed(view, flying);
  // Everything about hit points and states is drawn as the dice have told it, everything is done by what the table has sent.
  const { told } = news, shown = heroOf(told) ?? me, death = driver === me ? deathOf(told) : undefined, risen = death ? undefined : signs;
  useNamed(view, me, news, say);
  // A companion is led like the hero himself: a touch on it, then the cells it reaches. The next touch gives the way back to the hero.
  const [ledId, lead] = useState<string>(), led = free && able ? view.tokens.find(t => t.id === ledId && t.master?.id === me.id && !t.master.own) : undefined, walker = led ?? driver;
  const walked = useMemo(() => walker !== me ? { ...view, self: walker.id, riskyCells: view.led?.[walker.id] } : view, [view, walker, me]);

  // Выданный ход может принадлежать существу игрока. Карточки и цена берутся с его хода.
  const doer = walker;
  const [secret, onSecret] = useState(false), battleHand = useBattleHand(view, doer, send, disabled, undefined, secret), act = battleHand.card;
  const selected = battleHand.pick.targets ?? [];
  const caught = battleHand.forecast?.targets.map(t => t.id) ?? [], aimed = selected.length ? selected : caught;
  const watched = view.tokens.filter(t => aimed.length ? aimed.includes(t.id) : act?.aim.targets?.includes(t.id));
  // Every new choice is looked at anew: whoever has just been picked may stand where the plate has grown.
  const chosen = useMemo(() => act && {}, [act, aimed.join()]);
  /** While a finger leads the aim, the map must not slide away from under it. */
  const [leading, follows] = useState(false);
  const { battle, bottom, regain, again } = useAimRoom({ stage, me: doer, act: leading ? undefined : chosen, watched, picked: aimed.length > 0 });
  const pages = useMemo(() => handPages(battleHand.cards, favourite), [battleHand.cards, favourite]);
  const state = actionsOf(doer), spent = { action: !!state.action, bonus: !!state.bonus, reaction: !!state.reaction };
  const close = battleHand.drop;
  const { plan, cells, going, way, walk, clear } = usePlayRoute({ view: walked, me: walker, free: free && !act, send, disabled, say });
  useEffect(() => lead(undefined), [view.turn]);

  const { line, measure } = useMeasure({ view, send, disabled, off: !ready || !!act || !!muster || !!me.away, say });

  // The phone may have missed a turn, or the hero has been moved. A half-made choice belongs to the former moment.
  useEffect(() => { close(); }, [moment]);
  useEffect(() => { showActs(false); setPage('atk'); check(false); }, [calm]);
  useEffect(() => onSecret(false), [battleHand.card?.name]);
  useEffect(() => seek(false), [moment, me.x, me.y, view.canHide]);
  useEffect(() => {
    if (!shake) return;
    const timer = window.setTimeout(() => tremble(null), 400);
    return () => window.clearTimeout(timer);
  }, [shake]);
  // A refusal of the table comes once, everything else that stops the hero stays in sight.
  const refusal = ready && !disabled ? error : '';
  useEffect(() => { if (refusal) say(muster && refusal === ru.occupied ? taken : refusal === ru.range && ['battle'].includes(asking.current ?? '') ? msg('Далеко или за преградой') : refusal); }, [refusal]);
  /** The dice of a study lead back to its enemy: what they have opened is told in that window. */
  const onAnswered = ({ kind, target }: Prompt) => { if (kind === 'study' && target) look(target); };
  // A window that is not of this screen: the new level, a roll of the sheet. The cards of the map make way by themselves.
  const top = useTopWindow(), under = !!top && !card && !listed && !checking && !looked && !top.matches('.ui-dice-screen');
  // What the GM has answered about an intention stands for a while by itself, under any other word.
  const answer = useMoods(view, looked, !!top && (!looked || top.matches('.ui-dice-screen')), look), onToast = toast ? undefined : answer?.onTap;
  const answerMap = useAnswerMap(view, send);
  const incoming = useQuestion(view, send, disabled, bad, { hand, images, map: answerMap, say, onAnswered, under, onLater: tableCall.drop });
  const question = incoming, asked = !!question?.mode;
  const covered = under ? askedOf(view.prompts) : undefined;
  /** Another question lies on the screen under the window of the study, so the window makes way. */
  const takeUp = () => question?.back ? question.back() : look(undefined);
  // A question is seen at once, whatever is open. Only the dice of a study belong to its window and lie over it.
  const study = question?.kind === 'study', put = useRef<Laid>(undefined);
  useEffect(() => {
    if (!asked) return;
    if (tableCall.asked) put.current ??= { card, listed, looked: study ? undefined : looked };
    open(undefined);
    list(false);
    check(false);
    if (!study) look(undefined);
  }, [question?.id, asked]);
  /** The big button of the answer becomes «Проверка» under the same finger: a second tap in a row must not cover the roll with the list of skills. */
  const answered = useRef(-Infinity);
  useEffect(() => { if (asked) return () => { answered.current = performance.now(); }; }, [asked]);
  // With the answer the card that has been read is there again.
  useEffect(() => {
    const { current } = put;
    if (tableCall.asked || !current) return;
    put.current = undefined;
    if (deathOf(view)) return;
    open(now => now ?? current.card);
    list(now => now || current.listed);
    look(now => now ?? current.looked);
  }, [tableCall.asked]);
  const telling = act ? 'aim' : news.roll ? 'roll' : undefined;
  useEffect(() => { tellBusy(telling); return () => tellBusy(undefined); }, [telling]);
  // What was being read when a fight began makes way for it, and is there again afterwards.
  useEffect(() => {
    const { current } = laid;
    if (called) {
      if (current) current.fought = true;
      open(undefined);
      list(false);
      look(undefined);
    } else if (current?.fought) {
      open(now => now ?? current.card);
      list(now => now || current.listed);
      look(now => now ?? current.looked);
    }
  }, [called]);
  useEffect(() => { if (!called) laid.current = { card, listed, looked }; }, [called, card, listed, looked]);
  // The sign stands for as long as there is no connection. The whole words lie on the figures, so they go away by themselves.
  const cut = ready ? '' : resending ? ru.resending : error || ru.connecting;
  // A phone that wakes up looks for the table anew, most often for a moment: the queue would jump aside and back.
  const linking = cut === ru.connecting, lasting = useLasting(linking), lost = linking && !lasting ? '' : cut;
  useEffect(() => { if (lost) explain(lost); }, [lost]);
  const notice = !ready ? why : disabled && !busy ? error : '';

  /** The big button of the aim becomes the main action under the same finger: the second tap of a double one must not begin another aim. */
  const applied = useRef(-Infinity);
  const home = () => {
    const handle = stage.current;
    if (!handle || me.away) return;
    handle.show(spot(me), Math.max(handle.scale, nearest));
    showHero(handle, battle.current, me, besides(me, view.tokens));
    if (muster) showMuster(handle, battle.current, me, zone, view.tokens);
  };
  useResized(() => {
    if (act) again();
    else if (asked) showQuestion();
    else if (muster) showMuster(stage.current, battle.current, me, zone, view.tokens);
    else {
      showHero(stage.current, battle.current, me, besides(me, view.tokens));
      showRolled();
    }
  });
  // «Вернуть карту»: nothing has happened meanwhile, so the map is where the player has left it. Otherwise he is shown his hero.
  const when = [view.locationId, tall, hand, mine, me.x, me.y].join(), edges = edgesOf(hand, tall), inset = { ...edges, bottom: Math.max(bottom, edges.bottom) };
  const leaving = useRef({ when, inset }), returned = useRef(before.current?.when === when && !me.away ? before.current : undefined);
  useLayoutEffect(() => { leaving.current = { when, inset }; });
  useLayoutEffect(() => () => {
    const map = stage.current, root = battle.current, { when, inset: { top, right, bottom, left } } = leaving.current;
    if (!map || !root) return;
    const { x, y } = map.place({ x: 0, y: 0 }), unit = map.scale * cellSize;
    before.current = { when, scale: map.scale, at: { x: ((left + root.clientWidth - right) / 2 - x) / unit, y: ((top + root.clientHeight - bottom) / 2 - y) / unit } };
  }, []);
  const seen = useRef(false);
  useEffect(() => {
    if (me.away || seen.current && !mine) return;
    const back = !seen.current && returned.current;
    seen.current = true;
    if (back) stage.current?.show(back.at, back.scale); else home();
  }, [mine, me.away]);
  // The phone has been turned: the corner the map keeps is not the one where the hero stood.
  const stood = useRef(tall);
  useEffect(() => {
    if (stood.current === tall) return;
    stood.current = tall;
    home();
  }, [tall]);
  function showQuestion() {
    const one = asked && view.prompts?.find(p => p.id === question.id);
    if (one) showAsked(stage.current, battle.current, [me.id, one.by, one.target].map(id => view.tokens.find(t => t.id === id)));
  }
  useEffect(showQuestion, [asked && question.id]);
  // The turn begins, somebody has moved the hero, or he has walked under the arc himself.
  useEffect(() => {
    const back = returned.current;
    returned.current = undefined;
    if (act || asked || back) return;
    if (performance.now() - applied.current > 500) regain();
    showHero(stage.current, battle.current, me, besides(me, view.tokens));
  }, [mine, me.x, me.y, hand, tall, down, !act]);
  // The roll lies at the bottom: the hero and whom he has struck come out from under it.
  function showRolled() {
    if (!news.plated || act || asked) return;
    showAsked(stage.current, battle.current, [me.id, news.plated.actor, ...news.plated.results.map(row => row.id)].map(id => view.tokens.find(t => t.id === id)));
  }
  useEffect(showRolled, [news.plated?.id]);
  function openActs(open: boolean) {
    showActs(open);
    if (open && page === 'atk') setPage(pages.pages[2]?.key ?? page);
  }
  const toSheet = (page: 'sheet' | 'items') => openSheet ? openSheet(page) : exit();

  function choose(key: string) {
    const action = battleHand.cards.find(c => c.id === key);
    if (!action || key === pages.main?.key && performance.now() - applied.current < 500) return false;
    if (action.reason) { tremble(key); say(action.reason); return false; }
    if (!ready || disabled) { remind(); return false; }
    clear();
    battleHand.take(key);
    return true;
  }
  function read(key: string) {
    const action = battleHand.cards.find(c => c.id === key);
    if (!action) return;
    const id = action.art;
    const info = action.arm ? { weapon: action.arm } : action.item ? { item: action.item } :
      !id ? undefined : action.category === 'spell' ? { spell: id, classId: action.source ?? c.classes[0]?.classId ?? '' } :
      action.category === 'common' ? { act: id } : { use: id };
    if (info) open({ info, key });
    else say(action.name);
  }
  const live = useRef({ view, action: battleHand });
  live.current = { view, action: battleHand };
  function follow(x: number, y: number) {
    const { view, action } = live.current, p = stage.current?.at(x, y), current = action.card;
    if (!p || !current) return;
    const at = { x: Math.floor(p.x), y: Math.floor(p.y) }, token = view.tokens.find(t => !t.away && contains(t, at))?.id;
    const pick = pointPick(current.aim, {}, { token, at });
    if (pick) action.select({ card: current.id, pick });
  }
  const pull = (key: string): Pull => ({ start: () => { const taken = choose(key); follows(taken); return taken; }, move: follow,
    end(x, y) { follow(x, y); follows(false); }, cancel() { follows(false); close(); } });
  const ended = spent.action && spent.bonus;
  const endTurn = () => {
    if (!disabled && view.initiative) send({ type: 'advance', id: driver.id, revision: view.initiative.revision });
  };
  const remind = () => { explain(cut); nudge(); };
  /** The line that says why lies under an open card, so the card makes way for it. */
  const refuseOffline = () => { open(undefined); list(false); remind(); };
  const saveLife = useLifeSave(me, send, disabled);
  const onMe = useMemo(() => effectViews(told, shown), [told, shown]);
  function endMine(key: string) {
    if (disabled) return;
    const command = marksOf(view, me).find(mark => mark.key === key)?.command;
    if (command) send(command);
  }
  const stuck = canStandUp(walker) ? undefined : standPrice(walker) ? ru.range : msg('Скорость 0');
  function stand() {
    if (stuck) say(stuck);
    else if (!disabled && view.initiative) send({ type: 'action', id: walker.id, revision: actionsOf(walker).revision,
      initiativeRevision: view.initiative.revision, change: { kind: 'stand' } });
  }
  function examine(token: Token) {
    if (token.kind === 'mob') look(token.id);
    else say(nameOf(token).name);
  }
  function point(p: StagePoint) {
    if (answerMap.point(p)) return;
    // Whom to strike is chosen on the map as in any aim.
    const blow = p.token !== undefined && asked && question.foes?.keys.get(p.token);
    if (blow) return question.foes!.pick(blow);
    if (target) {
      if (p.token && view.tokens.some(t => t.id === p.token && !t.away)) pick({ no: target.no, id: p.token });
      return;
    }
    const place = muster && placeAt(view, p.cell);
    if (place) {
      if (typeof place === 'string') say(place);
      else if (!ready) remind();
      else if (!disabled) send(place);
      return;
    }
    if (act) {
      const near = act.aim.touch && feltOf(view).find(t => contains(t, p.cell));
      if (battleHand.point({ token: p.token ?? (near ? near.id : undefined), at: p.cell }) === false) refuse(msg('Нужна другая цель'));
      return;
    }
    const token = view.tokens.find(t => t.id === p.token);
    const felt = feltOf(view).find(t => contains(t, p.cell));
    if (free && able && token && (token.master?.id === me.id && !token.master.own || led && token.id === me.id)) {
      const next = token.id === me.id || token.id === led?.id ? undefined : token;
      clear();
      lead(next?.id);
      say(next ? msg`${next.name}: куда?` : msg`${nameOf(me).name}: куда?`);
    } else if (token && token.id !== me.id && (!free || samePlane(walker, token))) { clear(); examine(token); }
    else if (!token && felt) say(felt.name);
    else if (free) { if (ready) walk(p.cell); else remind(); }
  }
  function drag(from: StagePoint, to: StagePoint, end: boolean) {
    if (!act || act.aim.kind !== 'area') return;
    follows(!end);
    const pick = pointPick(act.aim, {}, { at: from.cell });
    const aimed = pointPick(act.aim, pick ?? {}, { at: to.cell });
    if (aimed) battleHand.select({ card: act.id, pick: aimed });
  }
  function hold(id: string) {
    const token = view.tokens.find(t => t.id === id);
    if (token && token.id !== me.id) examine(token);
  }
  function seat(id: string) {
    const token = view.tokens.find(t => t.id === id);
    if (!token || token.away) return;
    stage.current?.show(spot(token));
    if (act) point({ ...spot(token), cell: token, token: id, shift: false });
    else if (token.kind === 'mob') look(id);
  }

  const chasers = going?.plan.exits ?? [];
  const marks = new Map<string, TokenMark>(chasers.map(exit => [exit.id, 'chaser']));
  for (const [id, mark] of battleHand.marks) marks.set(id, mark);
  for (const id of answerMap.selected) marks.set(id, 'target');
  for (const id of question?.foes?.keys.keys() ?? []) marks.set(id, 'possible');
  const fate = death && (death.state === 'dead' || death.state === 'stable' ? death.state : 'down');
  const marked = JSON.stringify([...marks]), odds = JSON.stringify([...battleHand.odds]), covers = JSON.stringify([...battleHand.covers]);
  const over = JSON.stringify([...news.fx, ...(risen ? [[me.id, [...news.fx.get(me.id) ?? [], ...risen]]] : [])]);
  const tokens = useMemo(() => {
    const known = new Map<string, TokenMark>(JSON.parse(marked)), given = new Map<string, TokenView['odds']>(JSON.parse(odds)), behind = new Map<string, TokenView['cover']>(JSON.parse(covers)), fx = new Map<string, FieldFx[]>(JSON.parse(over));
    return [...onField(told).map(token => tokenView(told, token, images, { mark: known.get(token.id), odds: given.get(token.id), cover: behind.get(token.id), fx: fx.get(token.id), ...(token.id === me.id && fate && { fate }) })),
      ...feltOf(told).map(friend => ({ ...feltView(friend), mark: known.get(friend.id), fx: fx.get(friend.id) })), ...sensedViews(told), ...cellViews(fx, known.keys())];
  }, [told, images, marked, odds, covers, over, fate]);
  const seats = view.initiative ? seatsOf(told, images, id => id === me.id && fate ? { fate } : {}).filter(s => s.fate !== 'dead') : [];
  const waited = new Set(news.waiting?.results.flatMap(r => r.asked && r.id !== me.id ? [r.id] : []));
  const hiding = !!battleHand.card?.hides, cover = view.canHide && battleHand.cards.find(one => one.hides && !one.reason);
  const refuge = useMemo(() => seeking || checking || hiding ? hideoutsOf(view) : [], [view, seeking, checking, hiding]);
  const zone = useMemo(() => muster ? entryCells(view) : [], [view, muster]);
  // The hero is not on the map yet, so the phone shows where it may enter.
  useEffect(() => { if (!me.away || !zone.length) return; stage.current?.show(middleOf(zone)); showMuster(stage.current, battle.current, me, zone, view.tokens); }, [view.muster?.call]);
  const center = doer, reach = act?.aim.range;
  const field = <BattleStage view={view} images={images} tokens={tokens} gestures="touch" fit="cover" full inset={inset} signs={signEdges(hand, seats, tall)} plates={() => platesOf(battle.current)} arc={tall ? undefined : hand} handle={stage} way={way}
    onPoint={point} onHold={hold} onMeasure={measure} onDrag={drag}
    tokenChildren={signsUnder(view, waited)}
    under={<>
      <CellMarks look="entry" cells={zone} />
      <CellMarks look="cover" cells={refuge} />
      <CellMarks look="move" cells={cells.move} />
      <CellMarks look="risk" cells={cells.risk} />
      <CellMarks look="hazard" cells={cells.danger} />
      {reach !== undefined && reach > 0 && reach < widest && <ReachRing at={spot(center)} radius={reach / feetPerCell + span(center) / 2} />}
      <AnswerPlace map={answerMap} view={view} />
      <PickedPlace hand={battleHand} />
    </>}
    over={going ? <RouteLayer route={routeOf(walked, walker, going.plan)} /> : line} />;

  const [first] = c.classes, { image, art: portrait = 'badge:' + (first?.subclassId || first?.classId) } = faceOf(me, images);
  /** Whoever acts under this finger stands in the corner: a creature in its turn, or while it is led in the turn of the hero. */
  const creature = doer.id !== me.id ? told.tokens.find(t => t.id === doer.id) ?? doer : undefined;
  const beast = creature && { ...faceOf(creature, images), health: healthOf(told, creature) };
  /** The refusal of a target stands in the plate in the place of the question: over the map it would lie on the figures. */
  function choosingNow() {
    const mode = choosing(view, battleHand, read, { secret, onSecret }, refuse);
    if (mode?.kind !== 'aim') return mode;
    const { yes, aim } = mode;
    return { ...mode, aim: { ...aim, ...(wrong && { ask: wrong }) }, yes: { ...yes, onTap() { applied.current = performance.now(); yes.onTap(); } } };
  }
  const command = going?.command, mode = modeOf({
    view, me: doer, disabled, hand, question: question?.mode, reactions: [], ready: ended, onEndTurn: endTurn,
    muster: muster && !me.defeated && <PlayMuster {...{ c, sheet, view, send, disabled, bad, hand }} />,
    down: death ? { death, fall, hero: { name: c.name, art: portrait, image, color: me.color }, onRoll: saveLife, onSheet: () => toSheet('sheet') } : undefined,
    choosing: target ? { kind: 'aim', onCancel: () => endAim('back'), aim: { title: target.what.title, ask: rollFor?.name ?? msg('Кого?') },
      yes: { art: 'die:D20', label: msg('Выбрать'), disabled: !rollFor || disabled,
        onTap: () => { if (rollFor && !disabled) { target.what.pick(rollFor.id); endAim('back'); } } } }
      : choosingNow(),
    calm: calm ? { acting, onActs: openActs, onSheet: () => toSheet('sheet'), onItems: openSheet && (() => toSheet('items')), onCheck: () => { if (performance.now() - answered.current > 500) { seek(true); check(true); } }, onHide: cover ? () => battleHand.take(cover.id) : undefined } : undefined,
    way: command && { question: chaseOf(view, chasers.map(exit => exit.id), images, sheet.ac.value, going.plan.hazards, going.risk, going.over, going.edge),
      onAnswer: go => { if (go) send(command, clear); else clear(); } },
  });

  /** The hero's own way is asked about, and no roll of the past belongs to it. */
  const own = mode.kind === 'ask' && !asked;
  const concentration = concentrationOf(shown.effects ?? [], me.id);
  const enemy = view.tokens.find(t => t.id === looked && t.kind === 'mob');
  return <>
    <UiRoot labels={uiLabels} surface="play" data-tone="dark" style={{ display: 'contents' }}>
      <PlayBattle ref={battle} data-testid={testId('next-phone')} upright={calm || asked || tableCall.asked !== undefined} field={field} mode={mode} busy={disabled} offline={ready ? undefined : refuseOffline}
        hero={{ ...(beast ? { name: beast.name, art: beast.art, image: beast.image } : { name: c.name, art: portrait, image, ac: sheet.ac.value }), onClick: () => open({ info: { hero: true } }),
          health: beast ? beast.health ?? { kind: 'words', text: '' } : healthOf(told, shown) ?? { kind: 'exact', current: c.hp.current, max: sheet.hpMax.value, temp: c.hp.temp },
          ...(concentration && !beast && { concentration: { art: concentration.art, title: concentration.name } }) }}
        queue={view.initiative ? { phase: 'fight', round: view.initiative.round, onPick: seat, seats }
          : muster?.heroes.length ? { phase: 'place', onPick: seat, seats: musterSeats(view, images) } : undefined}
        effects={<>{lost && <OfflineSign text={cut} onTap={() => explain(cut)} />}{question?.later && <LaterCheck {...question.later} />}{level && <LevelSign {...level} />}<EffectPile data-testid={testId('own-effects')} effects={onMe} onTap={() => list(true)} /><Button className="play-table-home" data-part="home" aria-label={msg('К герою')} onClick={home}><SystemSymbol id="system:focus-2" size={22} /></Button></>}
        pages={pages.pages} page={page} onPage={setPage} tiles={pages.acts[page] ?? []} main={pages.main} spent={spent}
        onTile={choose} onHold={read} pull={able ? pull : undefined} hand={hand} shake={shake} onEndTurn={calm ? undefined : endTurn} roll={own && !news.rolling || enemy && studied(news) ? undefined : news.roll} notice={notice} shakeNotice={nudged} toast={toast ?? answer?.text} onToast={onToast}
        move={calm ? undefined : { left: plan.remaining, max: plan.budget, ...noteOf(walker), ...(free && able && !led && isProne(walker) && { stand: { feet: standPrice(walker), ...(stuck && { reason: stuck }), onTap: stand } }) }}>
        {card && ('hero' in card.info
          ? <PlayHero {...{ c, sheet, me, view, send, disabled, hand, level }} onHand={() => keep({ left: hand === 'right' })} onSave={saveLife} onSheet={view.initiative || view.muster ? () => toSheet('sheet') : exit} onClose={() => open(undefined)} />
          : <PlayCard c={c} sheet={sheet} info={card.info} onClose={() => open(undefined)}
            onMain={card.key && battleHand.cards.some(t => t.id === card.key) ? () => {
              const pinned = battleHand.cards.find(t => t.id === card.key);
              if (pinned) keep({ main: { ...habits.main, [c.id]: stableKey(pinned) } });
              open(undefined);
            } : undefined} />)}
        {listed && <EffectCard token={me} {...{ view, send, disabled }} effects={onMe} onClose={() => list(false)} onEnd={endMine} />}
        {checking && <PlayCheck skills={skillsOf(sheet)} onClose={() => check(false)} onPick={skill => { if (!disabled) send({ type: 'check', id: me.id, skill }); check(false); }} />}
      </PlayBattle>
    </UiRoot>
    {covered && <QuestionSign view={view} prompt={covered} onTap={() => { question?.later?.open(); tableCall.call(covered); }} />}
    {enemy && <PlayLook {...{ view, images, send, disabled, news }} offline={!ready} spent={spent.action} note={toast ?? answer?.text} onNote={onToast} token={enemy} onWaiting={takeUp} onClose={() => look(undefined)} />}
  </>;
}
