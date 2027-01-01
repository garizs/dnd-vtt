import { chaseHabit } from '@garizs/dnd-core/engine/motion';
import { Run, type Episode } from '@garizs/dnd-core/engine/runtime';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { isDeepStrictEqual } from 'node:util';
import { reviseActions } from '@vtt/shared/table/actions.ts';
import { openChecks } from './battle-checks.ts';
import { friendsAtHand, sensedBy } from './battle-senses.ts';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { canSee } from '@garizs/dnd-core/engine/sources';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { normalizeRoll } from '@garizs/dnd-core/engine/runtime';
import { visibleToken } from '@vtt/shared/table/fog.ts';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import { canPlace } from '@vtt/shared/table/footprint.ts';
import { routeFor } from './routes.ts';
import type { Command as Request, Notice, State, World } from '@garizs/dnd-core/engine/world';
import { startInitiative } from '@vtt/shared/table/initiative.ts';
import type { Bad } from '@vtt/shared/table/field.ts';
import type { BattleForecast, Command, Response } from '@vtt/shared/table/protocol.ts';
import { battleSeat, battleView, previewBattle, selectedCard } from './battle-cards.ts';
import { awaited, battleReply, previewAnswer, rolling, type BattleSeat } from './battle-prompts.ts';
import { nothingLaid, travelMode, untouched } from './battle-flags.ts';
import { zoneAt, revealSite } from './places.ts';
import { correction } from './battle-edit.ts';
import { approvedCorrection, carryQuestions, playBattle, previousAnswer, type Decision, type OpenBattle } from './battle-run.ts';
import { putWorld, tableWorld } from './battle-world.ts';
import { rosterIds, type Campaign, type Scene } from './locations.ts';
import { conclude } from './rest.ts';
import { sight, type Audience } from './vision.ts';

type Refusal = { kind: 'reject'; reason: Extract<Response, { type: 'reject' }>['reason']; bad?: Bad };
/** told, toldTraits: сколько последствий и сработавших на смене хода уже показано, пока действие ждёт ответа. */
export type PendingBattle = OpenBattle & { issued: Command; previousTurn?: string | null; told?: number; toldTraits?: number };
export type BattleResult = Refusal | { kind: 'preview'; forecast: BattleForecast } |
  { kind: 'pause'; notices: Notice[]; episodes?: Episode[] } | { kind: 'done'; issued: Command; request?:string; before: State; result: Extract<Decision, { kind: 'done' }> };
const refuse = (reason: Refusal['reason']): Refusal => ({ kind: 'reject', reason });

// Сведения о маршруте — только проекция первого вопроса исполнителя.
// После первого ответа это уже обычная цепочка с собственной отменой.
export function proposal(scene: Scene) {
  const open = scene.waiting;
  if (open?.issued.type !== 'move' || open.command.type !== 'move' || !open.command.judgment ||
      open.answered.length || open.asked[0]?.question.who !== 'gm') return;
  return { request: open.asked[0].id, by: open.by, issued: open.issued, path: open.command.path, judgment: open.command.judgment };
}

function discardMove(scene: Scene) {
  const move = proposal(scene);
  if (!move) return;
  const token = scene.tokens.find(t => t.id === move.issued.id);
  if (token) reviseActions(token);
  delete scene.waiting;
}

function validRoute(campaign: Campaign, scene: Scene, p: NonNullable<ReturnType<typeof proposal>>, visibleOnly = false) {
  const token = scene.tokens.find(t => t.id === p.issued.id);
  if (!token) return false;
  const route = routeFor(scene,token,p.issued,p.by === 'gm',campaign.opportunities !== false,campaign,visibleOnly);
  return typeof route !== 'string' && isDeepStrictEqual(route.path?.slice(1),p.path) && isDeepStrictEqual(route.judgment,p.judgment);
}

/** Не даём ни права выбора, ни прогноз зрителю. Закрытие карты не прерывает вопрос своих кубиков. */
export function showBattle(campaign: Campaign, scene: Scene, audience: Audience, covered = false, tokens?: Token[]) {
  if ((audience.role === 'display' || !scene.tokens.length) && !scene.waiting) return {};
  const world = tableWorld(campaign, scene);
  const visible = covered && audience.role === 'play' ? new Set([audience.id]) : sight(campaign, scene, audience).visible;
  const seat = battleSeat(campaign, scene, world, audience, visible);
  if (tokens && !covered && audience.role !== 'display') {
    let read: Run | undefined;
    for (const token of tokens) {
      if (token.kind !== 'hero' || audience.role !== 'gm' && token.id !== seat.by) continue;
      const actor = world.state.actors[token.id];
      if (actor) token.chase = chaseHabit(read ??= new Run(world,{},true),actor);
    }
  }
  const atHand = !covered && audience.role === 'play' ? friendsAtHand(campaign,scene,audience.id).filter(t => !visible.has(t.id)) : [];
  const sensed = !covered && audience.role === 'play' && campaign.sheets?.[audience.id] ? sensedBy(scene, world, audience.id, visible) : [];
  const dice = covered ? [] : scene.waiting ? rolling(scene.waiting,seat) : (scene.checks ?? []).flatMap(q => rolling(q,seat));
  const p = !covered && proposal(scene);
  const pendingMove = p && (seat.by === 'gm' || seat.by === p.by) && {
    request:p.request, id:p.issued.id, at:p.issued.at, cost:p.judgment.cost,
    ...(p.issued.waypoints && { waypoints:p.issued.waypoints }), ...(seat.by === 'gm' && { exits:p.judgment.exits }),
  };
  // Кто именно владеет героем, игроку не говорится.
  const ruled = covered || audience.role === 'display' ? [] : scene.tokens.filter(t => t.kind === 'hero' && (seat.by === 'gm' || t.id === seat.by) && seat.ruled(t.id)).map(t => t.id);
  return { ...(pendingMove && { pendingMove }), ...(ruled.length && { ruled }), ...(audience.role !== 'display' && battleView(scene,world,seat,covered)), ...(atHand.length && { atHand }), ...(sensed.length && { sensed }),
    ...(scene.waiting && audience.role === 'play' && awaited(scene.waiting, scene.tokens, seat)),
    ...(dice.length && { rolling:dice }) };
}

function move(campaign: Campaign, scene: Scene, seat: BattleSeat, command: Extract<Command, { type: 'move' }>): Request | Refusal {
  const { id, at, turn } = command;
  const token = scene.tokens.find(t => t.id === id);
  if (!token || !seat.controls(id)) return refuse('access');
  if (token.away) return refuse('place');
  if (seat.by !== 'gm' && scene.initiative && id !== scene.turn) return refuse('access');
  const route = routeFor(scene, token, command, seat.by === 'gm', campaign.opportunities !== false, campaign);
  if (typeof route === 'string') return refuse(route);
  if (seat.by === 'gm' && command.override && !command.relocate && !command.preview)
    return { type: 'manual', actor: id, change: { op: scene.initiative && route.path?.length ? 'push' : 'position', at } };
  if (seat.by === 'gm' && (command.relocate || scene.initiative && turn !== id)) return { type: 'manual', actor: id, change: { op: 'position', at } };
  if (scene.initiative && id !== turn) return refuse('access');
  if (!route.path?.length) return refuse('blocked');
  return { type: 'move', actor: id, to: at, path: route.path.slice(1), way: travelMode(scene, token), ...(route.judgment && { judgment: route.judgment }), ...((route.overrun || command.override) && { overrun:true as const }), ...(!scene.initiative && { explore:true as const }) };
}

function input(campaign: Campaign, world: World, scene: Scene, seat: BattleSeat, cmd: Command): Request | Refusal {
  switch (cmd.type) {
    case 'battle': {
      if (cmd.private && seat.by !== 'gm' && seat.by !== cmd.id) return refuse('access');
      if (seat.by === 'gm' && scene.tokens.some(t => t.id === cmd.id && t.kind === 'hero')) {
        if (campaign.curtain || campaign.presentation) return refuse('paused');
        if (campaign.activeId !== scene.id) return refuse('party');
      }
      const chosen = selectedCard(scene, world, seat, cmd);
      return 'reason' in chosen ? refuse(chosen.reason) : chosen.command;
    }
    case 'advance':
      if (!scene.initiative || cmd.id !== scene.turn || cmd.revision !== scene.revision) return refuse('stale');
      return { type: 'next', actor: cmd.id };
    case 'turn':
      if (seat.by !== 'gm') return refuse('access');
      if (cmd.revision !== undefined && cmd.revision !== (scene.initiative ? scene.revision : null)) return refuse('stale');
      if (!cmd.id) {
        if (!scene.initiative || !scene.turn) return refuse('access');
        if (cmd.remove) {
          if (!cmd.context) return refuse('sceneChanged');
          if (cmd.revision === undefined) return refuse('stale');
          const gone = new Set(cmd.remove);
          if (gone.size !== cmd.remove.length) return refuse('invalid');
          if (scene.tokens.filter(t => t.kind === 'mob' && gone.has(t.id)).length !== gone.size) return refuse('access');
        }
        return { type: 'stop', actor: scene.turn };
      }
      if (cmd.remove || cmd.verdict) return refuse('access');
      if (!scene.tokens.some(t => t.id === cmd.id && (!t.away || t.exiled) && !t.defeated)) return refuse('access');
      return { type: 'start', actor: cmd.id, ...(scene.initiative && { existing: true as const }) };
    case 'move': return move(campaign, scene, seat, cmd);
    default: return refuse('invalid');
  }
}

/** Честное «Нет» на то, чего стол знать не может («Рядом дружелюбный зверь?»), снимает само действие: оно не начиналось и ничего не стоит. */
export function declined({ waiting }: Scene, cmd: Command): boolean {
  if (cmd.type !== 'answerPrompt' || waiting?.issued.type !== 'battle') return false;
  const question = waiting.asked.find(a => a.id === cmd.prompt)?.question;
  return question?.kind === 'choose' && question.options.map(o => o.id).join() === 'yes,no' && question.options[Number(cmd.choice)]?.id === 'no';
}

export function alongsideWaiting(cmd: Command, scene?: Scene) {
  if (scene && proposal(scene) && (cmd.type === 'action' || cmd.type === 'move' && cmd.relocate || cmd.type === 'hide')) return true;
  return cmd.type === 'rest' && cmd.change.kind === 'result' || cmd.type === 'askCheck' && cmd.secret || cmd.type === 'fog' || cmd.type === 'aside' || cmd.type === 'assignWave' || cmd.type === 'wave' || cmd.type === 'habit' || cmd.type === 'mobDice' || cmd.type === 'area';
}

export function keepWaiting(before: Campaign, scene: Scene, after: Campaign, draft: Scene) {
  if (!scene.waiting || draft.waiting && draft.waiting.id !== scene.waiting.id) return false;
  const p = proposal(scene);
  if (p && !validRoute(after,draft,p,true)) {
    draft.waiting = scene.waiting;
    discardMove(draft);
    return true;
  }
  const open = structuredClone(scene.waiting);
  const previous=tableWorld(before,scene), current=tableWorld(after,draft);
  setPrivacy(previous,open.issued,open.by);
  setPrivacy(current,open.issued,open.by);
  if (!carryQuestions(previous, current, open)) return false;
  draft.waiting = open;
  return true;
}

function setPrivacy(world: World & {secret?:string}, issued:Command, by:string) {
  if (issued.type==='battle' && by!=='gm') {
    const source=world.state.actors[issued.id];
    for (const u of Object.values(world.state.actors))
      if (u.npc && source && u.side!==source.side) u.secretType=true;
  }
  if (issued.type==='battle' && issued.private) world.secret=by;
  if (issued.type==='askCheck' && issued.secret) world.secret='gm';
}

function prepareTurn(scene: Scene, world: World, issued: Command) {
  if (scene.waiting?.previousTurn) world.state.clock.current = scene.waiting.previousTurn;
  if (issued.type !== 'turn' || !issued.id || scene.initiative) return true;
  if (!world.state.actors[issued.id]) return false;
  const started = startInitiative(rosterIds(scene), issued.id);
  world.state.clock.order = started.order;
  world.state.clock.current = issued.id;
  world.state.clock.round = started.round;
  return true;
}

/** Показываем клетку, до которой дошли до вопроса. В сохранении остаются
 * начальная позиция и ответы, поэтому перезапуск и отмена не тратят шаг дважды. */
export function waitingScene(campaign: Campaign, scene: Scene): Scene {
  const pending=scene.waiting;
  if (!pending || proposal(scene) || pending.issued.type === 'rest' || pending.issued.type === 'battle' && pending.issued.private) return scene;
  const world=tableWorld(campaign,scene);
  setPrivacy(world,pending.issued,pending.by);
  if (!prepareTurn(scene,world,pending.issued)) return scene;
  const attempt=resolve(world,pending.command,pending.answers);
  if (attempt.kind!=='ask' || !attempt.snapshot) return scene;
  const state=attempt.snapshot;
  const tokens=scene.tokens.map(t=>{
    const u=state.actors[t.id];
    if (!u) return t;
    // Лава под ногами уже обожгла, спросить могли и после неё.
    const burnt=pending.issued.type==='move' && t.health && !u.noHp && (u.hp!==t.health.current || u.temp!==t.health.temp);
    if (!burnt && u.position.x===t.x && u.position.y===t.y) return t;
    return { ...t,x:u.position.x,y:u.position.y, ...(t.movement && { movement:{...t.movement,spent:u.turn.moved} }),
      ...(burnt && { health:{...t.health!,current:u.hp,temp:u.temp} }) };
  });
  const shown={ ...scene,tokens };
  for (const n of attempt.notices) if (n.kind==='reveal' && n.site) revealSite(shown,n.site);
  return shown;
}

export function undoAnswer(campaign: Campaign, scene: Scene, ticket: string) {
  if (!scene.waiting) return false;
  const world = tableWorld(campaign, scene, scene.waiting.issued.type === 'rest');
  scene.waiting = structuredClone(scene.waiting);
  setPrivacy(world,scene.waiting.issued,scene.waiting.by);
  return prepareTurn(scene, world, scene.waiting.issued) && previousAnswer(world, scene.waiting, ticket);
}

const inWave = (scene: Scene, id: string) => !!scene.waves?.some(w => w.tokens.some(t => t.id === id));

/** Хиты моба, который ещё ждёт своей волны: своя доска без боя, поля и чужих фигур. */
export function healthInWave(campaign: Campaign, scene: Scene, wave: Token[], cmd: Extract<Command, { type: 'health' }>): Refusal | undefined {
  const ids = new Set(wave.map(t => t.id)), state = scene.engine;
  const board: Scene = { ...scene, tokens: wave, turn: null, initiative: null, field: undefined, waiting: undefined, checks: undefined,
    engine: state && { ...structuredClone(state), clock: { ...state.clock, current: '', order: [] },
      actors: Object.fromEntries(Object.entries(state.actors).filter(([id]) => ids.has(id))), active: state.active.filter(a => ids.has(a.bearer)) } };
  const result = actAtTable(campaign, board, { role: 'gm' }, cmd);
  if (result.kind !== 'done') return result.kind === 'reject' ? result : refuse('invalid');
  if (state && board.engine) for (const id of ids) if (state.actors[id] && board.engine.actors[id]) state.actors[id] = board.engine.actors[id];
}

export function usesBattle(scene: Scene, command: Command): boolean {
  switch (command.type) {
    case 'battle': case 'battlePreview': case 'answerPreview': case 'answerPrompt': case 'advance': return true;
    case 'study': case 'check': case 'askCheck': case 'turn': case 'effect': case 'effectOrder': case 'releaseFocus': case 'slots': case 'fall': case 'push': case 'time': return true;
    case 'place': return command.change.kind === 'trigger' || command.change.kind !== 'put' && !!zoneAt(scene, command.change.uid);
    case 'adjust': return command.change.kind === 'endConcentration';
    case 'health': return !inWave(scene, command.id);
    case 'action': return command.change.kind !== 'mode';
    case 'move': return !inWave(scene, command.id);
    default: return false;
  }
}

/** Вне боя ходов нет, и встать своим движением нельзя. Кто в сознании и может, поднимается сам. */
function riseAll(campaign: Campaign, scene: Scene) {
  if (scene.initiative) return;
  for (const { id, kind } of scene.tokens) {
    if (kind !== 'hero' || !scene.engine?.actors[id]?.hp || !scene.engine.active.some(a => a.bearer === id && a.ref === 'effect:prone')) continue;
    const world = tableWorld(campaign, scene), command = (force: boolean): Request => ({ type: 'manual', actor: id, change: { op: 'stand', force } });
    if (resolve(world, command(false), {}).kind !== 'done') continue;
    const stood = resolve(world, command(true), {});
    if (stood.kind === 'done') putWorld(campaign, scene, world.state, applyChanges(world.state, stood.changes));
  }
}

/** Единственное место, где принятое намерение превращается в изменение черновика. */
export function actAtTable(campaign: Campaign, scene: Scene, audience: Audience, cmd: Command, notes: string[] = []): BattleResult {
  if (audience.role === 'display') return refuse('access');
  if (cmd.context && cmd.context !== scene.id) return refuse('sceneChanged');
  if ((cmd.type === 'battle' || cmd.type === 'battlePreview' || cmd.type === 'answerPreview' || cmd.type === 'answerPrompt') && cmd.context !== scene.id)
    return refuse('sceneChanged');
  if (scene.waiting?.issued.type === 'check' && (cmd.type === 'turn' && audience.role === 'gm'
      || cmd.type === 'check' && audience.role === 'play' && audience.id === scene.waiting.issued.id && cmd.id === audience.id))
    delete scene.waiting;
  const parallel = !!scene.waiting && cmd.type === 'askCheck' && cmd.secret;
  if (scene.waiting && cmd.type !== 'answerPrompt' && cmd.type !== 'answerPreview' && !parallel) return refuse('waiting');
  const world = tableWorld(campaign, scene, scene.waiting?.issued.type === 'rest');
  const hero = audience.role === 'play' && scene.tokens.find(t => t.id === audience.id);
  const covered = hero && (campaign.curtain || campaign.presentation || !visibleToken(scene.fog, scene.grid ?? defaultGrid, hero));
  const visible = covered ? new Set([hero.id]) : sight(campaign, scene, audience).visible;
  const seat = battleSeat(campaign, scene, world, audience, visible);
  if (cmd.type === 'battlePreview') return { kind: 'preview', forecast: previewBattle(scene, world, seat, cmd) };
  const check = !scene.waiting && (cmd.type==='answerPrompt' || cmd.type==='answerPreview') ? scene.checks?.find(q => q.asked.some(a=>a.id===cmd.prompt)) : undefined;
  const pending = check ?? scene.waiting;
  const issued = parallel ? cmd : pending?.issued ?? cmd;
  // Удар вслед и опасная клетка получают свои строки журнала, см. battle-parts.ts.
  if (issued.type !== 'rest') world.history = true;
  setPrivacy(world,issued,parallel ? seat.by : pending?.by ?? seat.by);
  if (issued.type === 'askCheck') {
    if (issued.secret && seat.by !== 'gm' && cmd.type !== 'answerPrompt') return refuse('access');
    const digital = seat.digital;
    seat.digital = id => parallel || (issued.secret ? digital(id) : scene.tokens.some(t => t.id === id && t.kind === 'mob') && digital(id));
  }
  if (!parallel && !prepareTurn(scene, world, issued)) return refuse('access');
  let result: Decision | Refusal;
  if (cmd.type === 'answerPreview') return pending ? { kind: 'preview', forecast: previewAnswer(world, pending, seat, cmd) } : refuse('stale');
  if (cmd.type === 'answerPrompt') {
    if (!pending) return refuse('stale');
    const p = proposal(scene);
    if (p && seat.by !== 'gm') return refuse('access');
    if (p && !validRoute(campaign,scene,p)) return refuse('stale');
    result = battleReply(world, pending, seat, cmd, normalizeRoll);
  } else {
    const edit = ['place', 'study', 'adjust', 'askCheck', 'check', 'effect', 'effectOrder', 'releaseFocus', 'slots', 'fall', 'push', 'time', 'health', 'action'].includes(cmd.type);
    const instruction = edit ? correction(world, campaign, scene, seat, cmd) : input(campaign, world, scene, seat, cmd);
    if ('reason' in instruction) return instruction;
    if (!parallel && cmd.type === 'askCheck') {
      const settled = openChecks(scene, world, cmd, seat);
      if (settled && !settled.length) return {kind:'pause',notices:[]};
      if (settled && instruction.type === 'manual' && instruction.change.op === 'check') instruction.change.targets = settled;
    }
    result = edit && instruction.type === 'manual'
      ? approvedCorrection(world, instruction, seat) : playBattle(world, instruction, seat);
  }
  if (result.kind === 'reject') return result;
  // Временная маскировка ввода для игрока не меняет саму фигуру в сохранении.
  if (issued.type==='battle') {
    for (const u of Object.values(world.state.actors)) delete u.secretType;
    if (result.kind==='done') for (const u of Object.values(result.state.actors)) delete u.secretType;
  }
  if (check) {
    scene.checks = scene.checks!.filter(q => q !== check);
    if (result.kind === 'ask') {
      scene.checks.push({...result.pending,issued:check.issued,request:check.request});
      return {kind:'pause',notices:result.notices};
    }
    if (!scene.checks.length) delete scene.checks;
  }
  if (result.kind === 'ask') {
    if (parallel) return refuse('waiting');
    scene.waiting = { ...result.pending, issued };
    return { kind: 'pause', notices: result.notices, episodes: result.episodes };
  }
  // PHB 2014, с. 195. Место нападающего открывается и при промахе.
  for (const n of result.notices) if (n.kind === 'hit' || n.kind === 'miss') {
    const token = scene.tokens.find(t => t.id === n.actor && t.hidden);
    if (!token || result.state.actors[n.actor]?.hiddenFrom?.length) continue;
    const at = result.state.actors[n.actor]?.position ?? token;
    if (!canPlace(scene.tokens, { ...token, hidden: false }, at)) return refuse('occupied');
    delete token.hidden;
  }
  for (const n of result.notices) if (n.kind==='reveal' && n.site) revealSite(scene,n.site);
  if (issued.type === 'turn' && issued.id) {
    scene.initiative ??= startInitiative(rosterIds(scene), issued.id);
    scene.revision++;
  }
  if (issued.type === 'rest') {
    if (!campaign.rest) return refuse('stale');
    const denied = conclude(campaign, campaign.rest, notes, result);
    if (denied) return refuse(denied);
  } else putWorld(campaign, scene, world.state, result.state);
  riseAll(campaign, scene);
  const command=result.record.command;
  if (command.type==='move') {
    const at=result.state.actors[command.actor]?.position;
    if (!at || at.x!==command.to.x || at.y!==command.to.y) notes.push('Движение прервано');
  }
  if (command.type==='manual') {
    const immune = untouched(world, command.actor, command.change);
    notes.push(...immune.length ? immune : nothingLaid(world, command.change, result.state));
  }
  if (command.type==='manual' && command.change.op==='push') notes.push('Сдвинут чужой силой');
  if (command.type==='use') {
    const moved=new Set(result.notices.flatMap(n=>n.kind==='move' && n.actor!==command.actor ? [n.actor] : []));
    for (const id of moved) {
      const name=scene.tokens.find(t=>t.id===id)?.name;
      if (name) notes.push(name+': перемещён');
    }
  }
  // Названное мастером намерение живёт до конца хода этого врага.
  const past = world.state.clock, now = result.state.clock;
  if (past.current && (past.current !== now.current || past.turn !== now.turn)) {
    const mob = scene.tokens.find(t => t.id === past.current && t.kind === 'mob');
    if (mob) { delete mob.mood; delete mob.moodTo; }
  }
  for (const t of scene.tokens) {
    if (t.kind !== 'hero') continue;
    const u = result.state.actors[t.id];
    if (!u) continue;
    if (u.turn.deathSave && scene.turn === t.id) t.deathWait = true;
    else delete t.deathWait;
    const rolled = result.notices.find(n => n.kind === 'save' && n.deathSave && n.actor === t.id);
    if (rolled?.die) {
      t.deathRoll = rolled.die;
      if (rolled.die === rolled.total) delete t.deathTotal;
      else t.deathTotal = rolled.total;
      if (world.state.actors[t.id]?.hp === u.hp) t.healthRevision = (t.healthRevision ?? 0) + 1;
    } else if (u.hp > 0 || result.notices.some(n => n.kind === 'turn' && n.actor === t.id)) {
      delete t.deathRoll;
      delete t.deathTotal;
    }
  }
  for (const n of result.notices) if (n.kind==='roll' && n.purpose==='other' && n.total != null && n.plan) {
    const dice=n.plan.groups.flatMap(g=>g.dice);
    if (dice.length===1) notes.push(n.name+' · к'+dice[0]!.d+' '+n.total);
  }
  for (const n of result.notices) if (n.kind==='tell' && n.gm && n.name && n.to) {
    const name=world.state.actors[n.to]?.name;
    if (name) notes.push(name + ' · ' + n.name[0]!.toLocaleLowerCase('ru') + n.name.slice(1));
  }
  if (issued.type === 'health' && issued.change.kind !== 'deathSave') {
    for (const n of result.notices) if (n.kind === 'roll' && n.purpose === 'save' && n.dc != null && n.total != null) {
      const byHand = result.record.answered.some(a => a.who === n.actor && a.byHand);
      notes.push('Спасбросок ' + n.total + ' против ' + n.dc + (byHand ? ' вручную' : ''));
    }
  }
  if (issued.type === 'askCheck') {
    for (const notice of result.notices) {
      if (notice.kind !== 'save' && notice.kind !== 'check') continue;
      const name = scene.tokens.find(t => t.id === notice.actor)?.name;
      const byHand = result.record.answered.some(a => a.who === notice.actor && a.byHand);
      const what = name + ': ' + (notice.kind === 'save' ? 'спасбросок · ' : '') + notice.name;
      // Парализованный проваливает Силу и Ловкость без кости: числа тут нет.
      notes.push(notice.die ? what + ', ' + notice.total +
        (issued.dc == null ? '' : ' против ' + issued.dc) + (byHand ? ' вручную' : '') +
        (issued.dc == null ? '' : notice.pass ? ', успех' : ', провал')
        : what + (notice.pass ? ', успех' : ', провал') + ' без броска');
    }
  }
  // Скрытый виден тем, чья Внимательность выше (PHB 177). Кто именно заметил, знает только мастер.
  for (const a of result.state.active) {
    if (a.kind !== 'effect' || world.state.active.some(t => t.key === a.key)) continue;
    const effect = world.book.of('effect', a.ref), hidden = result.state.actors[a.bearer];
    if (!hidden || !effect?.mods?.some(m => m.m === 'unseen' && m.beats !== undefined)) continue;
    const run = new Run({ ...world, state: result.state }, {}, true);
    const watchers = Object.values(result.state.actors).filter(u => u.side !== hidden.side && !u.dead && !u.object && canSee(run, u.id, hidden.id));
    notes.push(hidden.name + (watchers.length ? ' · заметили: ' + watchers.map(u => u.name).join(', ') : ' · никто не заметил'));
  }
  for (const a of world.state.active) {
    if (result.state.active.some(t=>t.key===a.key)) continue;
    if (issued.type === 'battle' && a.kind === 'effect') {
      const bearer = world.state.actors[a.bearer]?.name;
      const from = a.source !== a.bearer && world.state.actors[a.source]?.name;
      const name = world.book.get(a.ref)?.name;
      if (bearer && name) notes.push(bearer + ' · снято «' + name + (from ? ' · ' + from : '') + '»');
    }
    if (a.kind !== 'zone') continue;
    const name=world.book.get(a.origin)?.name ?? world.book.get(a.ref)?.name;
    if (name) notes.push('Кончилось: «'+name+'»');
  }
  if (issued.type === 'time') campaign.clock = (campaign.clock ?? 0) + issued.minutes * 10;
  // Обряд вне боя занимает время, и часы кампании идут вместе с часами сцены (PHB 201).
  const spent = issued.type === 'battle' && !scene.initiative ? (result.state.clock.elapsed - world.state.clock.elapsed) / 6 : 0;
  if (spent > 0) campaign.clock = (campaign.clock ?? 0) + spent;
  if (issued.type === 'action' && issued.change.kind === 'conditions') {
    const token = scene.tokens.find(t => t.id === issued.id);
    if (token?.movement) {
      token.movement.dragging = issued.change.conditions.dragging;
      if (issued.change.speeds) token.movement.speeds = issued.change.speeds;
    }
  }
  if (issued.type === 'turn' && !issued.id) {
    campaign.clock = (campaign.clock ?? 0) + (scene.initiative?.round ?? 0);
    scene.turn = null;
    scene.initiative = null;
    scene.revision++;
    // Показанная область была о том, что происходило в бою.
    if (scene.area) {
      delete scene.area;
      scene.areaRevision = (scene.areaRevision ?? 0) + 1;
    }
    for (const t of scene.tokens) {
      delete t.actions;
      delete t.fought;
      delete t.deathWait;
      if (t.movement) t.movement = { speed: t.movement.speed, spent: 0 };
    }
    if (issued.remove?.length) {
      const gone = new Set(issued.remove);
      scene.tokens = scene.tokens.filter(t => !gone.has(t.id));
      for (const id of gone) delete result.state.actors[id];
      result.state.active = result.state.active.filter(a => !gone.has(a.source) && !gone.has(a.bearer));
      result.state.clock.order = result.state.clock.order.filter(id => !gone.has(id));
      result.state.clock.current = '';
    }
  }
  return { kind: 'done', issued, before: world.state, result, request:check?.request };
}
