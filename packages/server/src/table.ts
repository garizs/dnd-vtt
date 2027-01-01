import { canJoin } from '@garizs/dnd-core/engine/hero';
import { syncCompanions } from './companion-health.ts';
import { border } from '@garizs/dnd-core/data/borderStep';
import { lairOf, openGap } from './battle-lair.ts';
import { thingCounters } from '@garizs/dnd-core/skills/itemLabels';
import { heldPools } from '@garizs/dnd-core/featureTimers';
import { adjustUsed } from '@garizs/dnd-core/resources';
import { exhaustionLevel } from '@garizs/dnd-core/active';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isSheetOrigin, registerPlayerOrigin } from './player-origin.ts';
import type { WebSocket } from 'ws';
import { editInitiative, startInitiative } from '@vtt/shared/table/initiative.ts';
import { canUseMode } from '@vtt/shared/table/movement-speed.ts';
import { actionsOf, reviseActions } from '@vtt/shared/table/actions.ts';
import { addRoll, PlayerRolls } from './dice.ts';
import { DisplayEvents, endingOn, type DisplayEvent, type Ending } from './display-events.ts';
import { publicPortraits } from '@vtt/shared/table/presentation.ts';
import { excludedCell } from '@vtt/shared/table/relief.ts';
import { actAtTable, alongsideWaiting, declined, healthInWave, proposal, keepWaiting, showBattle, undoAnswer, usesBattle, waitingScene } from './battle-table.ts';
import { arriving, clearFigures } from './battle-party.ts';
import { pendingChecks, refreshChecks } from './battle-checks.ts';
import { deathFacts } from './log-facts.ts';
import { markSite, deathEvent, combatFor, shownBattle, openEvent } from './battle-event.ts';
import type { Episode } from '@garizs/dnd-core/engine/runtime';
import type { State } from '@garizs/dnd-core/engine/world';
import { partEvent, partsOf, steps, traitEvents, waitingParts, type Part } from './battle-parts.ts';
import { commands, opensOffMap, type Cause } from './commands.ts';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import { masked, spokenDossier } from './guise.ts';
import { enterFight, leaveFight } from './battle-queue.ts';
import { armorOf, caught, clockOf, laidOn, masterView, orderFor, publicStates, traveller, travelView, wardsIn } from './battle-flags.ts';
import { covered, ownToken, shownActions, sheetView } from './hero-view.ts';
import { spokenStats, studied } from './study.ts';
import { sharedArea } from '@vtt/shared/table/effect-path.ts';
import { openGames, type Watch } from './campaigns.ts';
import { registerReadiness } from './readiness.ts';
import { applyMark, publicMarks } from '@vtt/shared/table/marks.ts';
import { applyGroup } from '@vtt/shared/table/groups.ts';
import { artFor, locationForGM, quietly, registerMaps, replaceMap, validGrid } from './maps.ts';
import { checkRoute, displayTrail, routeFor, playerMovement, type CompletedMove } from './routes.ts';
import { changeTerrain, draftCampaign, terrainFor } from './terrain.ts';
import { alignCall, callFor, collect } from './collection.ts';
import { dexterities, enroll } from './queue.ts';
import { changesOf, seenOf } from './hero-accept.ts';
import { addPlayer, keepCopy } from './hero-file.ts';
import { openKeys } from './keys.ts';
import { joinFight, markAside, settleAside } from './aside.ts';
import { heroGone, levelFrame, settleHeroes } from './heroes.ts';
import { registerHeroes, rootOf } from './hero-http.ts';
import { heroStore, planTexts, type TextsChange } from './hero-store.ts';
import { handlers, moduleView, refused, type BadRoll, type Ctx, type Done, type NoRoom } from './modules.ts';
import { leadOf, linksView, settlePause, stopped } from './pause.ts';
import { aboveGround } from './places.ts';
import { nameByHand, numberMobs } from './mob-names.ts';
import { momentOf } from './moments.ts';
import { preparing, takeMap } from './prep.ts';
import { createPresence, watchLines } from './presence.ts';
import { followPhones, resting, settleRest } from './rest.ts';
import { admission, keepsBlade, validSource } from './saved-hero.ts';
import { byNick, freeHeroes, freeSeat, giveSeat, holds, moveSeat, nicknames, seatOf, type Join } from './seats.ts';
import { createSignals } from './signals.ts';
import { clearLine } from '@vtt/shared/table/distance.ts';
import { fallen } from '@vtt/shared/table/effects.ts';
import { sight } from './vision.ts';
import { startingHealth } from '@vtt/shared/table/health.ts';
import { enemyFor } from '@vtt/shared/table/reveal.ts';
import { artOf, shapeArt } from './srd/art.ts';
import { srdDossier } from './srd/dossier.ts';
import { ownRoll } from './battle-roll.ts';
import type { OwnAnswer } from '@vtt/shared/table/prompts.ts';
import { sameBuild } from '@vtt/shared/table/reconcile.ts';
import { changePossessions, endLabels, hasFile, refreshActor } from './session-results.ts';
import { keepNames, recaption, type HeroProfile } from '@vtt/shared/table/profile.ts';
import { fillFog, revealedCells, validateFog, visibleToken } from '@vtt/shared/table/fog.ts';
import { canPlace, contains, fullyVisible, shownFigure } from '@vtt/shared/table/footprint.ts';
import { expected, leave, offstage } from './entry.ts';
import { dossierOf } from './mob-record.ts';
import { everyone } from './fields.ts';
import { behind, byHand, originOf, renewMobs, startHand, type Shelf } from './mob-shelf.ts';
import { deployment, resizeTemplate, setFigure } from './figures.ts';
import { settleAllSizes } from './sizes.ts';
import { forScreen, isStage, registerStage, settleStage, stageCommand, stageView, type Reason } from './stage.ts';
import { keepWave, waveBoard, waveEdits, waveOf } from './waves.ts';
import type { StuckMob } from '@vtt/shared/table/library.ts';
import { freeNumber, kindOf, unnumbered } from '@vtt/shared/table/scenes.ts';
import { defaultGrid, groupOf, inBounds, command, maxAxis, maxHeroes, type Area, type Command, type Token, type View, type Response } from '@vtt/shared/table/protocol.ts';

import { followHeroes } from './followers.ts';
import { arrive, copyDraft, copyScene, createScene, currentScene, noteQueue, prepare, reorderScene, rosterIds, partyChanged, passTurn, queuesFrom, syncParty, syncRoster, type Campaign, type Scene } from './locations.ts';

type Seat = { role: 'gm' | 'display' } | { role: 'play'; id: string };
const secret = () => randomBytes(24).toString('hex');
const send = (socket: WebSocket, msg: Response) => socket.send(JSON.stringify(msg));

// Only after a full sameBuild check. The first enriched v1
// snapshot supplies missing references without changing the binding's receipt,
// scene figure, live counters or allocation of actions.
function completeLegacyCard(saved: HeroProfile, incoming: HeroProfile) {
  // Уточняем только неизвестное. На повторном входе нельзя повысить предел, прислав новый профиль.
  for (const row of incoming.resources) if (row.recovery !== undefined) {
    const known = saved.resources.find(r => r.id === row.id);
    if (known) known.recovery ??= row.recovery;
  }
  if (incoming.deathSave !== undefined) saved.deathSave ??= incoming.deathSave;
  if (incoming.prepared) saved.prepared ??= incoming.prepared;
  if (incoming.ownMods) saved.ownMods ??= incoming.ownMods;
  if (saved.passivePerception !== undefined || incoming.passivePerception === undefined) return;
  saved.passivePerception = incoming.passivePerception;
  if (incoming.size !== undefined) saved.size ??= incoming.size;
  if (incoming.darkvision !== undefined) saved.darkvision ??= incoming.darkvision;
}

/** Words to read, after the same check. They make no new hero. */
function renewCaptions(saved: HeroProfile, incoming: HeroProfile) {
  saved.effectLabels = incoming.effectLabels;
  recaption(saved, keepNames(saved, incoming));
}

/** The hero is at the table already, and hit points, things and the place stay as the table has them. The file adds
 * only what the table has never had, and only while it is the same build: a copy of another one would part
 * with the numbers here. */
function welcomeBack(binding: NonNullable<Campaign['sheets']>[string], { profile: incoming, source }: Join) {
  const { profile } = binding;
  if (!canJoin(profile) || (incoming && !canJoin(incoming))) return 'level' as const;
  if (incoming && sameBuild(profile, incoming)) {
    if (source && !binding.saved && !keepsBlade(binding, incoming, source.character)) return 'invalid' as const;
    completeLegacyCard(profile, incoming);
    renewCaptions(profile, incoming);
    if (!profile.transferId && incoming.transferId) profile.transferId = incoming.transferId;
    if (!profile.inventory && incoming.inventory) {
      profile.inventory = incoming.inventory;
      profile.money = incoming.money;
      profile.xp = incoming.xp;
    }
    if (source) binding.saved ??= keepCopy(source);
  }
  if (!binding.saved || !source) return;
  if (source.suggested) binding.saved.nickname ??= source.nickname;
  else binding.saved.nickname = source.nickname;
}

const templateOnly = ({ aroundCorners: _spread, near: _side, from: _point, ...template }: Area): Area => template;
const drawnArea = ({ by: _caster, ...area }: NonNullable<Scene['area']>): Area => area;
/** invite: only for a seat that may show it, see publish. A picture has no room for it. uncovered: without the picture. */
function projectFor(campaign: Campaign, source: Scene, seat: Seat, invite: string | undefined, preview = false, uncovered = false): View {
  const table = arriving(campaign, source), move = proposal(table);
  const privateMove = move && seat.role !== 'gm' && (seat.role !== 'play' || seat.id !== move.by);
  const scene = privateMove ? { ...table, waiting: undefined } : waitingScene(campaign,table);
  // During preparation even a reconnecting device must receive no scene or new artwork.
  if (!preview && campaign.curtain && seat.role !== 'gm') {
    return seat.role === 'play' ? { ...covered(campaign, scene, seat.id, { curtain: true }), ...showBattle(campaign, scene, seat, true) }
      : { curtain: true, paused: true, tokens: [], map: null, turn: null, invite };
  }
  // Opening on a handout must not also publish the map prepared behind it to phones.
  if (campaign.presentation && seat.role !== 'gm' && !uncovered) {
    return seat.role === 'play' ? { ...covered(campaign, scene, seat.id, {}), ...showBattle(campaign, scene, seat, true) }
      : { presentation: campaign.presentation, tokens: [], map: null, turn: null };
  }
  const grid = scene.grid ?? defaultGrid;
  const gm = seat.role === 'gm';
  const open = gm ? undefined : revealedCells(scene.fog, grid);
  const { visible, sightMask, brightMask } = sight(campaign, scene, seat);
  // Whoever a spell has taken off the field keeps the row in the queue: the group has seen it go. Nobody can aim at it.
  const listed = new Set([...visible, ...gm ? [] : scene.tokens.filter(t => t.exiled && !t.hidden && fullyVisible(t, grid, open)).map(t => t.id)]);
  // Only the owner knows a hero who has no place on this map yet.
  const awaited = seat.role === 'play' && scene.tokens.some(t => t.id === seat.id && t.away);
  // A drawing tells the kind of a creature as clearly as its name does.
  const seen = (t: Token) => { const figure = shownFigure(t); return figure?.emblem && masked(t) ? { ...figure, emblem: undefined } : figure; };
  const shaped = (t: Token) => { const art = shapeArt(scene, t.id); return art && { art, portrait: null }; };
  const now = clockOf(campaign, scene);
  const wards = gm ? wardsIn(campaign, scene) : undefined;
  const tokens = gm ? scene.tokens.map(t => {
    // Герои находятся на показанной карте, даже пока мастер готовит соседнюю.
    const standing=t.kind==='hero' && scene.id!==campaign.activeId ? currentScene(campaign) : scene;
    const effects = masterView(scene,t.id,now,standing);
    return { ...forScreen(t), ...travelView(standing,t,true), actions:shownActions(scene,t), effects, wards: wards!(t.id),
    fearSource:effects?.find(e => e.conditions.includes('frightened') && e.from)?.from, effectOrder: orderFor(scene, t.id), ...(aboveGround(scene, t) && { aloft: true as const }), art: artOf(t, scene), ...shaped(t),
    ...(t.kind === 'mob' && lairOf(t).length && { lair: lairOf(t) }),
    ...(t.health?.current === 0 && campaign.sheets?.[t.id] && { deathSaves: campaign.sheets[t.id]!.profile.deathSaves }) }; })
    : scene.tokens.filter(t => listed.has(t.id) || (awaited && t.id === seat.id)).map(t => ({
    ...(t.master && t.master.intruder === undefined && { master: { id: t.master.id, rule: t.master.rule, ...(t.master.own && { own: t.master.own }) } }),
    ...(seat.role === 'play' && t.master?.id === seat.id && !t.master.loose ? ownToken(scene, t, visible, now) : seat.role === 'play' && seat.id === t.id ?
      ownToken(scene, t, visible, now) :
      { states: publicStates(scene, t.id), laid: laidOn(scene, t.id, visible, now), stable: scene.engine?.actors[t.id]?.stable || undefined,
        exhausted: (scene.engine?.actors[t.id]?.exhaustion ?? exhaustionLevel(t.effects ?? [], t.id)) > 0 || undefined }),
    // The shared screen draws the marks of a fallen hero in the hero's own turn, and that is all it learns of the hit points.
    ...(seat.role === 'display' && t.id === scene.turn && fallen(t) && { deathSaves: (campaign.sheets?.[t.id]?.profile ?? t).deathSaves }),
    defeated: t.defeated, died: t.defeated && t.kind === 'hero' ? t.died : undefined,
    id: t.id, x: t.x, y: t.y, kind: t.kind, color: t.color, ...(t.exiled && { away: true as const, exiled: true as const }),
    figure: seen(t), ...(seat.role === 'play' && visible.has(t.id) && aboveGround(scene, t) && { aloft: true as const }), ...(border(t) && { ethereal: true as const }),
    // A picture chosen by the GM replaces the drawing, and may hide the kind on purpose.
    art: masked(t) || t.portrait ? undefined : artOf(t, scene),
    name: t.reveal?.name === false ? '???' : t.name,
    portrait: t.reveal?.portrait === false ? null : t.portrait,
    ...shaped(t),
    enemy: enemyFor({ ...t, stats: spokenStats(t), dossier: spokenDossier(t),
      effects: t.reveal?.conditions ? masterView(scene, t.id, now)?.filter(e => e.hide !== 'gm') : undefined }),
  }));
  if (seat.role === 'play' && !awaited && !visible.has(seat.id)) {
    return { ...covered(campaign, scene, seat.id, { fogged: true }), ...showBattle(campaign, scene, seat, true) };
  }
  const terrain = terrainFor(scene, gm);
  const queue = scene.initiative;
  // The round goes on, but not whose turn it is nor where it stands in the queue.
  const unseen = !gm && scene.tokens.some(t => t.id === scene.turn && t.kind === 'mob' && !listed.has(t.id));
  return {
    sheet: seat.role === 'play' ? sheetView(campaign, scene, scene.tokens.find(t => t.id === seat.id), seat.id) : undefined,
    ...(seat.role === 'play' && campaign.opportunities !== false ? playerMovement(scene, seat.id, campaign) : {}),
    ...terrain,
    sightMask, brightMask,
    lighting: gm ? scene.lighting : undefined,
    lightingRevision: gm ? scene.lightingRevision ?? 0 : undefined,
    terrainRevision: gm ? scene.terrainRevision ?? 0 : undefined,
    alternating: campaign.alternating, strictness: campaign.strictness,
    tokens, map: open ? null : scene.map, grid: open && scene.map ? grid : scene.grid,
    // Only the TV and the GM read the name of the place, the phones never get it: the owner's decision of 25 December.
    locationId: scene.id, locationName: seat.role === 'play' ? undefined : scene.name, blank: scene.blank,
    art: artFor(scene, gm),
    marks: gm ? scene.marks : publicMarks(scene.marks, grid, scene.fog),
    markRevision: gm ? scene.markRevision ?? 0 : undefined,
    fog: scene.fog, fogRevision: gm ? scene.fogRevision ?? 0 : undefined,
    mapRevision: seat.role === 'gm' ? scene.mapRevision ?? 0 : undefined,
    camera: seat.role === 'play' ? undefined : scene.camera,
    cameraRevision: gm ? scene.cameraRevision ?? 0 : undefined,
    rolls: gm ? campaign.rolls : undefined,
    // Clients determine hits from their own visible roster. No private target IDs on the wire.
    area: scene.area && (gm ? drawnArea(scene.area) : sharedArea({ ...terrain, grid }, scene.area)),
    areaRevision: seat.role === 'gm' ? scene.areaRevision ?? 0 : undefined,
    invite: seat.role !== 'play' ? invite : undefined,
    curtain: seat.role === 'gm' && campaign.curtain ? true : undefined,
    presentation: seat.role === 'gm' ? campaign.presentation : undefined,
    paused: !!campaign.presentation,
    initiativeCall: callFor(campaign, scene, seat),
    ...showBattle(campaign, scene, seat, false, tokens),
    ...(seat.role === 'play' && scene.waiting?.asked.some(({ question }) =>
      question.who === 'gm' || scene.tokens.some(t => t.id === question.who && t.kind === 'mob')) && { waitingForGM: true as const }),
    initiativeRevision: gm || (seat.role === 'play' && !queue) ? scene.revision : undefined,
    initiative: queue ? {
      order: gm ? queue.order : queue.order.filter(id => listed.has(id)), round: queue.round, revision: scene.revision,
      scores: gm ? queue.scores : undefined, dex: gm ? dexterities(campaign, scene) : undefined,
    } : undefined,
    clock: seat.role === 'display' ? undefined : clockOf(campaign, scene),
    turn: tokens.some(t => t.id === scene.turn) ? scene.turn : null, masterTurn: unseen || undefined,
    self: seat.role === 'play' ? seat.id : undefined,
    ...stageView(campaign, scene, seat),
    ...moduleView(campaign, scene, seat, visible),
  };
}

/** One command is one step for the phone that waits for the next revision, however many
 * rules have touched the hero on the way. */
function countOnce(before: Campaign, after: Campaign) {
  const old = new Map(before.scenes.map(s => [s.id, new Map(s.tokens.map(t => [t.id, actionsOf(t).revision]))]));
  for (const scene of after.scenes) for (const { id, actions } of scene.tokens) {
    const revision = old.get(scene.id)?.get(id);
    if (actions && revision !== undefined) actions.revision = Math.min(actions.revision, revision + 1);
  }
  for (const [id, binding] of Object.entries(after.sheets ?? {})) {
    const revision = before.sheets?.[id]?.revision;
    if (revision !== undefined) binding.revision = Math.min(binding.revision, revision + 1);
  }
}

/** Общий черновик одной команды стола. */
type Step = {
  draft: Campaign; next: Scene; cause: Cause; cmd?: Command;
  /** Who has pressed the button, and whose act it is when no command tells it. */
  by: string; actor?: string;
  answers?: import('./battle-run.ts').OpenBattle['answered'];
  outcome?: CombatEvent; death?: CombatEvent; event?: DisplayEvent; notes: string[]; id?: string;
  /** Последствия одного действия боя, см. battle-parts.ts. */
  chain?: { parts: Part[]; before: State; episodes: readonly Episode[] };
  /** What has changed outside of the campaign, see hero-store.ts. It is written together with the step. */
  aside?: TextsChange[];
};
/** What a socket without a seat may send. */
const entries = new Set<Command['type']>(['login', 'join', 'returnHero']);
/** For the GM's journal, when the hero goes over from a phone to another. */
const onOther = 'Герой открыт на другом телефоне';

/** What «Испытать» takes from the table and what it does with its own one. */
export type Bench = {
  campaign(): Campaign; shelf: Shelf; picture(hash: string): string | undefined;
  /** Only the table in memory: another game instead of the present one. */
  instead: ReturnType<typeof openGames>['instead'];
};

/** One active campaign per host. The catalogue is private to the master. */
export function registerTable(app: FastifyInstance, file: string,
  origin: string | (() => string | NonNullable<View['addresses']>),
  redeemDesktop?: (ticket: string, req: FastifyRequest) => boolean, watch?: Watch, bench?: (table: Bench) => void) {
  registerPlayerOrigin(app);
  // Invitation routing is local to this host. The choice lies with the keys. Never store an
  // adapter in a campaign, accept an arbitrary URL, or modify the bound server sockets.
  const keys = openKeys(file);
  function invitation() {
    const options = typeof origin === 'function' ? origin() : origin;
    if (typeof options === 'string') return { base: options };
    if (options.length === 0) throw Error('Нет адреса для подключения.');
    const selected = options.find(a => a.origin === keys.address) ?? options[0]!;
    return { base: selected.origin, addresses: options.length > 1 ? options : undefined };
  }
  const games = openGames(app, file, keys, watch);
  let campaign = games.initial;
  let { db, save, read, insert, maps, log, points } = games.active;
  const store = heroStore(() => db, () => points?.changed());
  registerReadiness(app, () => ({ db, campaign }), keys.gm);
  registerStage(app, () => campaign, keys.gm, () => maps, hash => read.get(hash)?.data, games.shelf);
  function image(data: string | null | undefined) {
    if (!data) return null;
    const hash = createHash('sha256').update(data).digest('hex');
    insert.run(hash, data);
    return hash;
  }

  // A door belongs to the campaign, the way in stays the same for as long as the campaign lives.
  let door = keys.door(games.active.id);
  registerMaps(app, () => maps, () => campaign, keys.gm, () => door.display, hash => String(read.get(hash)!.data), games.reliefLibrary);
  registerHeroes(app, {
    campaign: () => campaign, gm: keys.gm, store, elsewhere: games.elsewhere,
    game() {
      const { id, name } = games.view(campaign).campaign;
      return { id, name, epoch: String(games.epoch) };
    },
    // Also the TV of another campaign.
    closed: key => key === keys.gm || !!keys.owner(key),
    portrait(hash) {
      const data = read.get(hash)?.data;
      return data == null ? undefined : String(data);
    },
  });
  // Only the GM drags figures. Phones preview locally, then confirm a move.
  // Keep the reservation on its owning connection, never in SQLite or public views.
  type Drag = { scene: string; hero: string; until: number };
  type Client = {
    /** What it has come in with: the key of a seat or of the TV. The GM has nothing here, ''. */
    key: string;
    seat: Seat; sent: Set<string>; previous?: string; drag?: Drag; events?: DisplayEvents; ending?: Ending;
    lastReport?: CombatEvent; lastPreview?: CombatEvent; rolls?: PlayerRolls; trail?: View['trail'];
  };
  const clients = new Map<WebSocket, Client>();
  // Who cannot be shown the table now, each with the last key it has tried. The table does not count them.
  // Phones and TVs of a campaign that is not open sit down by themselves when the GM comes back to it.
  // taken: the hero of this phone is played on another one.
  const parked = new Map<WebSocket, { key: string; taken: boolean }>();
  /** The last answer of every hero without the map: on a bad line the same request comes twice, and only the first one throws. */
  const answers = new Map<string, { requestId: unknown; rolled: OwnAnswer }>();
  // Every good key a socket has shown since it last sat, the newest of the device first: a device goes through
  // its keys in that order, see web/src/table/seat-tries.ts.
  const shown = new WeakMap<WebSocket, Set<string>>();
  const attempts = new Map<string, { since: number; count: number }>();
  // The installed sheet comes from another site. No key of the GM or of a TV works from there.
  const outside = new WeakSet<WebSocket>();
  const signals = createSignals(publish);
  /** Whose phone has just come back after a loss, or has come for the first time. meet() reads it and forgets it. */
  const returned = new Set<string>();
  // Whoever comes comes through a command, and that shows it.
  const presence = createPresence((id, here) => {
    if (here) return void returned.add(id);
    heroGone(id);
    count(); moveRest(); movePause(); publish();
  });
  const stopWatch = watchLines(() => [...parked.keys(), ...[...clients].flatMap(([socket, { seat }]) => seat.role === 'play' ? [socket] : [])]);
  app.addHook('onClose', async () => {
    signals.reset(); presence.close(); stopWatch();
    // The next opening may happen in the same process, and no phone is choosing until it says so again.
    for (const id of Object.keys(campaign.sheets ?? {})) heroGone(id);
  });
  /** Whose key it is, while the hero is at the table. An undone entrance takes the hero away and leaves the keys. */
  function heroOf(key: string) {
    const id = seatOf(campaign, key);
    const binding = id && campaign.sheets?.[id];
    if (binding && !canJoin(binding.profile)) return;
    return currentScene(campaign).tokens.some(t => t.id === id) ? id : undefined;
  }
  /** Where this key leads now. 'campaign': to another campaign, the socket waits for it. 'taken': the hero is
   * played on another phone, or that one has just been lost. 'login': nowhere. */
  function place(socket: WebSocket, key: string): Seat | 'campaign' | 'taken' | 'login' {
    const id = heroOf(key);
    if (id) return holds(campaign, id, key) || !presence.here(id) ? { role: 'play', id } : 'taken';
    if (seatOf(campaign, key)) return 'login';
    if (!outside.has(socket)) {
      if (key === door.display) return { role: 'display' };
      if (keys.owner(key)) return 'campaign';
    }
    return games.elsewhere(key) ? 'campaign' : 'login';
  }
  /** No table for this key now. */
  function park(socket: WebSocket, key: string, why: 'campaign' | 'taken' | 'login') {
    if (why === 'login') parked.delete(socket);
    else {
      parked.set(socket, { key, taken: why === 'taken' });
      shown.set(socket, (shown.get(socket) ?? new Set()).add(key));
    }
    if (socket.readyState === 1) send(socket, { type: 'reject', reason: why });
  }
  /** The device of this socket has a key newer than this one, and that one leads to the open campaign too. */
  function newer(socket: WebSocket, key: string) {
    for (const other of shown.get(socket) ?? []) {
      if (other === key) return false;
      const to = place(socket, other);
      if (to !== 'campaign' && to !== 'login') return true;
    }
    return false;
  }
  /** The socket sits down. Whoever has played the same hero with another key waits from now on. */
  function occupy(socket: WebSocket, seat: Seat, key: string) {
    if (seat.role === 'play') for (const [old, client] of clients) {
      if (client.seat.role !== 'play' || client.seat.id !== seat.id || client.key === key) continue;
      clients.delete(old);
      park(old, client.key, 'taken');
    }
    parked.delete(socket);
    shown.delete(socket);
    if (!clients.has(socket)) clients.set(socket, { seat, key, sent: new Set() });
  }
  /** Comes in with a key it has had before. A phone that is not the last one takes the hero over when nobody
   * plays or when the player asks for it. That is written down before anybody hears of it.
   * undefined: it cannot sit down, and has been told why. */
  function enter(socket: WebSocket, key: string, take = false): Seat | undefined {
    let to = place(socket, key);
    if (to === 'taken' && take) to = { role: 'play', id: heroOf(key)! };
    if (typeof to === 'string') return void park(socket, key, to);
    if (to.role === 'play' && !holds(campaign, to.id, key)) {
      const draft = draftCampaign(campaign);
      giveSeat(draft, to.id, key);
      const saved = commit({ draft, next: currentScene(draft), cause: 'returnHero', by: to.id, notes: [onOther] });
      if (typeof saved === 'string') return void send(socket, { type: 'reject', reason: saved });
    }
    return to;
  }
  /** The figures of the scenes under preparation become what the library has now. Nothing is written for it: the next save carries
   * them, and after a restart the library says the same again. */
  function followShelf(): StuckMob[] {
    const next = renewed(campaign);
    if (next) campaign = next.draft;
    return next?.stuck ?? [];
  }
  function renewed(from: Campaign) {
    if (!behind(from, games.shelf)) return;
    const draft = draftCampaign(from), stuck = renewMobs(draft, games.shelf, image);
    return { draft, stuck };
  }
  games.register(() => campaign, (game, next, switched, moved) => {
    campaign = next;
    // A return on the spot. Nobody has left, so the lines stay. What a screen remembers is of the game that is gone.
    if (moved) {
      signals.reset();
      for (const client of clients.values()) {
        for (const past of ['drag', 'lastReport', 'lastPreview', 'ending', 'events', 'rolls', 'previous'] as const) delete client[past];
        const hero = client.seat.role === 'play' && moved[client.seat.id];
        if (!hero) continue;
        client.seat = { role: 'play', id: hero };
        client.sent.clear();
      }
    }
    if (switched) {
      signals.reset();
      presence.reset();
      ({ db, save, read, insert, maps, log, points } = game);
      door = keys.door(game.id);
      attempts.clear();
      for (const [socket, client] of clients) {
        if (client.seat.role === 'gm') {
          client.sent.clear();
          delete client.drag;
          continue;
        }
        clients.delete(socket);
        parked.set(socket, { key: client.key, taken: false });
      }
      for (const [socket, { key }] of parked) {
        if (socket.readyState !== 1) continue;
        const to = place(socket, key);
        // The last key shown may be of a former hero, or of the same hero from before. The place is that of the
        // newest one: 'campaign' makes the device go through its keys again, and this one will be the last.
        if (to !== 'login' && newer(socket, key)) park(socket, key, 'campaign');
        // Whoever is back gets the table itself, there is nothing to answer. Nobody is on the line at
        // this moment, and the order of the sockets must not decide which phone plays.
        else if (typeof to === 'string') park(socket, key, to);
        else if (to.role === 'play' && !holds(campaign, to.id, key)) park(socket, key, 'taken');
        else occupy(socket, to, key);
      }
    }
    followShelf();
    meet(switched || !!moved);
    publish();

  }, (cause, whose, run) => {
    const draft = draftCampaign(campaign), next = currentScene(draft), notes: string[] = [];
    const reason = run(draft, next, notes);
    if (reason) return reason;
    const saved = commit({ draft, next, cause, by: 'gm', actor: whose, notes });
    if (typeof saved === 'string') return saved;
    meet();
    publish(undefined, saved.event);

  }, () => {
    const stuck = followShelf();
    publish();
    return stuck;
  });
  followShelf();

  function count() {
    games.online({ heroes: presence.online(), screens: [...clients.values()].filter(c => c.seat.role === 'display').length });
  }
  /** Phones have come or gone, or the seats have changed. Call before the table is shown.
   * opened: another campaign or a save has been opened. Its phones have been counted anew and not lost. */
  function meet(opened = false) {
    presence.sync(Object.values(campaign.owners), [...clients].flatMap(([{ readyState }, { seat }]) => seat.role === 'play' && readyState === 1 ? [seat.id] : []),
      [...campaign.hold ?? [], ...campaign.without ?? []]);
    count();
    if (opened) returned.clear();
    seatReturned();
    moveRest();
    movePause();
  }
  /** The player is back, and so is the hero the GM has put aside. Only the return itself counts: a phone that has never
   * been lost brings nobody back. Without room on the map the hero stays aside, and the GM returns him by the button. */
  function seatReturned() {
    // Whoever comes during a return to a save is met when it ends.
    if (games.returning) return;
    const back = currentScene(campaign).tokens.filter(t => returned.has(t.id) && campaign.aside?.includes(t.id));
    returned.clear();
    for (const token of back) try {
      const draft = draftCampaign(campaign), notes: string[] = [];
      markAside(draft, token, false, notes);
      games.endRequest();
      commit({ draft, next: currentScene(draft), cause: 'aside', by: 'gm', actor: token.id, notes });
    } catch (error) { games.failed(error); }
  }
  /** The rest goes on by who is on the line. A step of its own, like a link of the chain. true: the table has to be shown. */
  function moveRest() {
    if (games.returning || !resting(campaign)) return false;
    try {
      const draft = draftCampaign(campaign), notes: string[] = [];
      if (!followPhones(draft, notes, presence)) return false;
      games.endRequest();
      const saved = commit({ draft, next: currentScene(draft), cause: 'rest', by: 'gm', notes });
      if (typeof saved === 'string') throw Error('Отдых не сдвинулся: ' + saved);
      return true;
    } catch (error) {
      games.failed(error);
      return false;
    }
  }

  /** The fight stops for a lost player or goes on with a returned one. Saved like a link, without an entry. true: something has changed. */
  function movePause() {
    if (games.returning || !currentScene(campaign).initiative) return false;
    try {
      // Only two lists of the campaign itself are replaced, so its scenes need no copy.
      const draft = { ...campaign };
      if (!settlePause(campaign, draft, presence)) return false;
      games.endRequest();
      save.run('link', draft);
      campaign = draft;
      return true;
    } catch (error) {
      games.failed(error);
      return false;
    }
  }

  /** aside: it has happened in a scene the group does not see, and only the GM hears of it. death: a death save, for the shared screen alone. */
  function publish(trail?: View['trail'], event?: DisplayEvent, happened?: CombatEvent, aside = false, death?: CombatEvent) {
    const journal = log.view();
    const signal = signals.current(campaign);
    function showSignal(view: View) {
      if (signal && !view.paused && view.locationId === campaign.activeId
          && (!signal.from || view.tokens.some(t => t.id === signal.from))
          && clearLine(signal.points, view.grid ?? defaultGrid, view.sightMask ?? view.fog)) view.signal = signal;
    }
    // The seat has been closed, the hero has left, or four other phones have come after this one.
    for (const [socket, { key, taken }] of parked) if (taken && !heroOf(key)) park(socket, key, 'login');
    const seats = [...clients.values()].map(c => c.seat);
    const { base, addresses } = invitation();
    // The GM can always call somebody in. On the TV the QR has a switch of its own.
    const invite = base + '/j/' + door.code, onTv = campaign.qr ? invite : undefined;
    const links = linksView(campaign, presence);
    /** Nobody learns from the link of a hero that the fog hides one. While the heroes take their places
     * the screen names them all, so whoever is not on the map yet is no secret. */
    function showLinks(frame: View) {
      const named = [...frame.tokens, ...frame.muster?.heroes ?? []];
      const shown = frame.paused || frame.presentation ? [] : links?.filter(({ id }) => named.some(t => t.id === id));
      if (shown?.length) frame.links = shown;
    }
    function publicRoster(frame: View) {
      showLinks(frame);
      if (frame.invite && !frame.paused) frame.online = frame.tokens
        .filter(t => t.kind === 'hero' && presence.here(t.id)).map(t => t.id);
    }
    for (const [socket, client] of clients) {
      const { seat, sent } = client;
      const outcome = aside && seat.role !== 'gm' ? undefined : happened;
      const scene = currentScene(campaign, seat.role === 'gm');
      if (socket.readyState !== 1) continue;
      if (seat.role === 'play' && !scene.tokens.some(t => t.id === seat.id)) {
        clients.delete(socket);
        send(socket, { type: 'reject', reason: 'login' });
        continue;
      }
      const view = projectFor(campaign, scene, seat, seat.role === 'gm' ? invite : onTv);
      if (view.sheet && seat.role === 'play') Object.assign(view.sheet, { root: rootOf(games.view(campaign).campaign.id, seat.id), epoch: String(games.epoch) });
      // Outside projectFor: the free rolls go on with the map closed.
      if (seat.role === 'play') {
        (client.rolls ??= new PlayerRolls()).project(view, campaign.rolls, event?.kind === 'roll' ? event.roll : undefined);
        showLinks(view);
      }
      if (seat.role === 'display') publicRoster(view);
      if (seat.role === 'display' && view.curtain && view.invite) {
        const faces = scene.tokens.filter(t => t.kind === 'hero' && !t.hidden && presence.here(t.id)).map(({ id, name, color, portrait, figure }) => ({ id, name, color, portrait, figure }));
        if (faces.length) view.faces = faces;
      }
      showSignal(view);
      if (seat.role === 'gm') {
        Object.assign(view, games.view(campaign), { links });
        // Render the exact same public projection the display will get after reopening.
        view.preview = projectFor(campaign, scene, { role: 'display' }, onTv, true);
        publicRoster(view.preview);
        showSignal(view.preview);
        if (campaign.presentation && scene.id !== campaign.activeId) publicRoster(view.uncovered = projectFor(campaign, scene, { role: 'display' }, undefined, true, true));
        if (scene.initiative) {
          view.heroSight = {};
          for (const { kind, id, away } of scene.tokens) {
            if (kind !== 'hero' || away) continue;
            const { visible, sightMask, brightMask } = sight(campaign, scene, { role: 'play', id });
            view.heroSight[id] = [...visible];
            if (sightMask || brightMask) (view.heroMasks ??= {})[id] = { sightMask, brightMask };
          }
        }
        view.locations = campaign.scenes.map(s => ({
          ...locationForGM(s), template: s.template, status: s.status, fight: s.initiative ? true : undefined,
        }));
        view.activeId = campaign.activeId;
        Object.assign(view, journal, log.prep(scene.id));
        pendingChecks(view,scene);
        if (scene.waiting) {
          if (!outcome) view.outcome = { ...openEvent(scene.waiting, scene.tokens), waiting: true };
          const step = scene.waiting.steps?.at(-1);
          view.undo = step ? { id: step.id, label: 'ответ' } : { id: scene.waiting.id, label: 'незавершённое действие' };
          view.combatUndo = scene.waiting.id;
        }
        view.opportunities = campaign.opportunities !== false;
        view.terrainSource = !!scene.asset && maps.hasGeometry(scene.asset);
        const active = currentScene(campaign);
        if (active !== scene && !campaign.curtain && !campaign.presentation) {
          view.live = projectFor(campaign, active, { role: 'display' }, onTv);
          publicRoster(view.live);
          showSignal(view.live);
        }
        const waits = (s: Scene) => s !== scene && !!(s.waiting);
        view.awaitingLocation = (waits(active) ? active : campaign.scenes.find(waits))?.id;
        view.soundtrack = campaign.soundtrack;
        view.lobby = { sheetHeroes: Object.keys(campaign.sheets ?? {}), nicknames: nicknames(campaign) };
        view.sessionResults = campaign.sessionResults;
        view.displayKey = door.display;
        view.playUrl = base + '/play';
        view.addresses = addresses;
        if (campaign.qr) view.qr = true;
        const owned = new Set(Object.values(campaign.owners));
        view.gmHeroes = scene.tokens.filter(t => t.kind === 'hero' && !owned.has(t.id)).map(t => t.id);
        for (const token of scene.tokens) {
          const profile = token.kind === 'hero' && campaign.sheets?.[token.id]?.profile;
          if (!profile) continue;
          // Never attach the binding to the token, its public preview or the TV.
          const { level, initiative, size, passivePerception, darkvision, effectLabels } = profile;
          view.heroCards ??= {};
          view.heroCards[token.id] = { level, ac: armorOf(campaign, scene, token.id, profile.ac), initiative, size, passivePerception, darkvision, effectLabels, ...(profile.pact && { pact: profile.pact }) };
          const binding = campaign.sheets![token.id]!;
          if (profile.money) {
            Object.assign(view.heroCards[token.id]!, { xp: profile.xp, money: profile.money, revision: binding.revision });
          }
          if (hasFile(campaign, token.id)) view.heroCards[token.id]!.home = true;
        }
        view.displays = seats.filter(s => s.role === 'display').length;
        view.online = scene.tokens.filter(t => t.kind === 'hero' && presence.here(t.id)).map(t => t.id);
      }
      const display = seat.role === 'display' ? view : seat.role === 'gm' ? view.live ?? view.preview : undefined;
      let newImpact = false, thrown: CombatEvent | undefined;
      if (display?.locationId === campaign.activeId && !campaign.curtain && !campaign.presentation) {
        if (client.events?.scene !== campaign.activeId) client.events = new DisplayEvents(campaign.activeId);
        newImpact = client.events.project(display, event, journal.log?.at(-1)?.id);
        thrown = client.events.deathSave(display, death, event);
      } else delete client.events;
      const watched = display ?? view, ending = campaign.curtain || watched.paused || campaign.presentation ? undefined : endingOn(watched, client.ending, event);
      const ended = !!ending && ending !== client.ending;
      client.ending = ending;
      // Neither an expired impact nor an old trail may cause a public
      // frame on the next private edit. Only compare stable projections.
      const snapshot = JSON.stringify({ type: 'view', view } satisfies Response);
      const showTrail = trail && display?.locationId === campaign.activeId
        && display.tokens.some(t => t.id === trail.token);
      // Every link of a chain carries the trail. No frame is sent for its sake twice: that would give away a private blow.
      const newTrail = showTrail && client.trail !== trail;
      // Only receivers of the original event get a correction. Never promote
      // an invisible target into a public result when the scene is rewound.
      if (outcome && !outcome.undone) {
        view.outcome = shownBattle(outcome, seat, view);
        // A secret roll of the GM takes nothing away from what this screen has seen before it.
        const newer = !outcome.secret && !outcome.private && client.lastReport?.actor === outcome.actor &&
          view.tokens.some(t => t.id === outcome.actor);
        client.lastReport = view.outcome ?? (!newer && client.lastReport ? combatFor(client.lastReport,seat,view) : undefined);
      } else if (outcome && (seat.role === 'gm' || client.lastReport?.id === outcome.id)) {
        // The GM can take back any strike, however old, not just the last one.
        view.outcome = combatFor({ ...(client.lastReport?.id === outcome.id ? client.lastReport : outcome), undone: true }, seat, view);
        delete client.lastReport;
      } else if (outcome && !outcome.secret && outcome.cause !== 'aura' && seat.role === 'play' && outcome.actor === seat.id) {
        // The own strike of the hero may be older than that, and what could follow it is still offered. What it has done is not told again.
        view.outcome = combatFor({ id: outcome.id, actor: outcome.actor, label: outcome.label, results: [], undone: true }, seat, view);
      } else if (client.lastReport) {
        // Losing sight permanently prunes an earlier result on this socket.
        client.lastReport = combatFor(client.lastReport, seat, view);
      }
      if (seat.role === 'gm' && !aside && display && display.locationId === campaign.activeId && view.outcome
          && !campaign.curtain && !campaign.presentation) {
        if (!view.outcome.undone) {
          display.outcome = shownBattle(outcome ?? view.outcome, { role: 'display' }, display);
          client.lastPreview = display.outcome ?? (client.lastPreview && combatFor(client.lastPreview, { role: 'display' }, display));
        } else if (client.lastPreview?.id === view.outcome.id) {
          display.outcome = combatFor({ ...client.lastPreview, undone: true }, { role: 'display' }, display);
          delete client.lastPreview;
        }
      } else if (client.lastPreview) {
        client.lastPreview = display && combatFor(client.lastPreview, { role: 'display' }, display);
      }
      if (client.previous === snapshot && !newTrail && !newImpact && !ended && !view.outcome && !thrown) continue;
      client.previous = snapshot;
      if (ending) watched.ending = ending.word;
      if (thrown) display!.outcome ??= thrown;
      // Only transfer artwork referenced by this seat's projection, once per connection.
      const extra = view.live ? [view.live.map, ...view.live.tokens.map(t => t.portrait)] : [];
      const waiting = [...view.muster?.heroes ?? [], ...view.faces ?? [], ...view.rest?.heroes ?? [], ...client.events?.leveled?.heroes ?? [], ...(view.waves ?? []).flatMap(w => w.tokens)].map(t => t.portrait);
      for (const hash of [view.presentation?.image, view.map, ...view.tokens.map(t => t.portrait), ...waiting, ...extra]) {
        if (!hash || sent.has(hash)) continue;
        send(socket, { type: 'image', hash, data: String(read.get(hash)!.data) });
        sent.add(hash);
      }
      if (display && (showTrail || client.events?.impacts.size || client.events?.arrival || client.events?.leveled)) {
        if (showTrail) client.trail = display.trail = trail;
        display.arrival = client.events?.arrival;
        display.leveled = client.events?.leveled;
        if (client.events?.impacts.size) display.impacts = [...client.events.impacts.values()];
        send(socket, { type: 'view', view });
      } else if (view.outcome || thrown || ending) send(socket, { type: 'view', view });
      else socket.send(snapshot);
    }
  }

  /** Событий у одного действия бывает несколько, экран получает их по очереди. */
  function publishAll(events: CombatEvent[], trail?: View['trail'], event?: DisplayEvent, death?: CombatEvent) {
    if (!events.length) return publish(trail, event, undefined, false, death);
    events.forEach((one, i) => i === events.length - 1 ? publish(trail, event, one, false, death) : publish(trail, undefined, one));
  }

  /** Согласуем список участников, очередь и журнал в одной записи. */
  function commit({ draft, next, cause, cmd, by, actor, outcome, chain, death, event, notes, id, aside, answers }: Step): Reason | { event?: DisplayEvent } {
    if (cmd && ['join', 'addHero', 'add', 'cloneMob', 'remove'].includes(cmd.type)) syncRoster(draft, next, false, notes);
    // A command can also move the GM to another scene. Compare the same one. A deleted
    // scene has taken its creatures along, and the heroes learn it in the shown one.
    const source = draft.scenes.includes(next) ? next : currentScene(draft);
    const prior = campaign.scenes.find(s => s.id === source.id);
    if (prior) clearFigures(source, prior.tokens.filter(t => !source.tokens.some(next => next.id === t.id)
      && !source.waves?.some(w => w.tokens.some(next => next.id === t.id))));
    if (!settleAside(draft, notes)) return 'fit';
    syncCompanions(campaign, draft, source);
    queuesFrom(campaign)(draft, notes);
    settleAllSizes(draft);
    if (prior && partyChanged(prior, source) && !syncParty(draft, source)) return 'full';
    // The group sees no map without its heroes, unless they are choosing their places.
    const shown = currentScene(draft);
    followHeroes(campaign, draft);
    const mates = shown.tokens.filter(t => t.master && t.away);
    if (!shown.initiativeCall && (shown.prep || shown.tokens.some(t => expected(draft, t))) && !arrive(draft, shown)) return 'fit';
    joinFight(draft, shown, mates.filter(t => !t.away).map(t => t.id));
    if (behind(draft, games.shelf)) renewMobs(draft, games.shelf, image);
    for (const location of draft.scenes) {
      const came = settleStage(draft, location);
      if (came.length && location === shown) {
        event ??= { kind: 'arrival', id: randomUUID(), ids: came, expiresAt: Date.now() + 4000 };
      }
      const before = campaign.scenes.find(s => s.id === location.id);
      noteQueue(before, location);
      if (before && location.initiativeCall) alignCall(before, location);
    }
    if (prior && source.checks?.length) refreshChecks(campaign,prior,draft,source,notes);
    if (cmd && prior?.waiting && prior.waiting.id !== outcome?.id && alongsideWaiting(cmd,prior) && !keepWaiting(campaign, prior, draft, source))
      return prior.waiting.issued.type === 'move' ? 'pending' : 'answer';
    settleRest(draft, notes);
    settleHeroes(draft, notes);
    numberMobs(campaign, draft);
    // What the GM does in a scene of another map says nothing about the fight the group sees.
    const proxy = prior?.waiting?.id === outcome?.id && prior?.waiting && prior.waiting.issued.type !== 'askCheck'
      ? answers?.findLast(a => a.by === 'gm')?.who : undefined;
    settlePause(campaign, draft, presence, next.id === draft.activeId ? proxy ?? leadOf(cmd, by, currentScene(campaign)) : undefined);
    // Staging a scene, including behind the curtain, must not change what the group hears.
    if (!draft.curtain) draft.soundtrack = currentScene(draft).music;
    endLabels(draft);
    settleAllSizes(draft);
    countOnce(campaign, draft);
    for (const event of chain ? chain.parts.flatMap(p => [p.outcome, ...p.traits ?? []]) : [outcome]) if (event) {
      const ids = new Set([event.actor, ...event.results.map(r => r.id)]);
      event.participants = [...next.tokens, ...prior?.tokens.filter(t => !next.tokens.some(now => now.id === t.id)) ?? []].filter(t => ids.has(t.id))
        .map(({ id, name, hidden }) => ({ id, name, hidden }));
    }
    let entry: ReturnType<typeof log.compose>;
    const rows: NonNullable<typeof entry>[] = [], joined: [trait: NonNullable<typeof entry>, turn: NonNullable<typeof entry>][] = [];
    if (chain) {
      const { parts, before, episodes } = chain, at = parts.findIndex(p => p.main), lead = at < 0 ? parts.length - 1 : at;
      const states = parts.length > 1 ? steps(campaign, draft, next.id, before, episodes, lead) : [draft];
      parts.forEach((part, i) => {
        const row = log.compose(i ? states[i - 1]! : campaign, states[i]!, i === lead
          ? { cause: part.main ? cause : part.cause, cmd: part.main ? cmd : undefined, by, actor: part.main ? actor : part.actor, scene: next.id, outcome: part.outcome, notes, aside }
          : { cause: part.cause, by, actor: part.actor, scene: next.id, outcome: part.outcome });
        if (i === lead) entry = row;
        if (row) rows.push(row);
        for (const event of part.traits ?? []) {
          const own = log.compose(draft, draft, { cause: 'aura', by, actor: event.actor, scene: next.id, outcome: event });
          if (own) rows.push(own);
          if (own && row) joined.push([own, row]);
        }
      });
    } else {
      entry = log.compose(campaign, draft, {
        cause, cmd, by, actor, scene: next.id, outcome, notes, aside, roll: cmd?.type === 'roll' ? draft.rolls![0] : undefined,
      });
      if (entry) rows.push(entry);
    }
    const thrown = death?.results[0];
    if (entry && death && thrown?.save) {
      const marks = deathFacts(death.actor, next.id, campaign, draft, thrown.save);
      // Бросок в начале хода и сам ход откатываются одной записью.
      entry.head.id = death.id;
      if (marks) {
        entry.head.death = marks;
        thrown.marks = { ok:marks.ok, fail:marks.fail, end:marks.end };
      }
    }
    // Смена хода одна: отмена любой из строк возвращает её вместе со всем, что на ней сработало.
    for (const [trait, turn] of joined) Object.assign(trait.head, { locked: undefined, joined: true, follows: turn.head.id });
    if (entry && answers?.length) entry.head.answers = answers.map(({ by, who, byHand }) =>
      ({ id: who, name: next.tokens.find(t => t.id === who)?.name ?? '', ...(by === 'gm' && { byGm: true as const }), byHand }));
    save.run(cause, draft, rows, id, cmd?.type === 'heroFile' && cmd.way === 'replace' ? { kind: 'file' } : momentOf(campaign, draft));
    campaign = draft;
    return { event: event ?? levelFrame(campaign) };
  }

  /** Whoever has entered sits down and is answered. The seat is in the campaign already. */
  function sit(socket: WebSocket, id: string, key: string, returning: boolean, event?: DisplayEvent) {
    occupy(socket, { role: 'play', id }, key);
    const portrait = returning && currentScene(campaign).tokens.find(t => t.id === id)?.portrait;
    send(socket, { type: 'ack', key, id, admission: admission(campaign, games.view(campaign).campaign.id, id, returning,
      portrait ? String(read.get(portrait)?.data ?? '') : undefined) });
    meet();
    publish(undefined, event);

  }

  function handle(socket: WebSocket, req: FastifyRequest, received: Command, requestId: unknown) {
    const scene = currentScene(campaign, clients.get(socket)?.seat.role === 'gm');
    const cmd = received;
    const ip = req.ip;
    const reject = (why: Reason | BadRoll | NoRoom) => {
      // Nobody waits for this answer in turn: a refusal would be taken for the one of another command.
      if (cmd.type === 'battlePreview' || cmd.type === 'answerPreview') return send(socket, {
        type: 'ack', forecast: { query: cmd.query, legal: false, costs: [], targets: [] },
      });
      send(socket, typeof why === 'string' ? { type: 'reject', reason: why } : { type: 'reject', ...why });
    };
    /** Незавершённое действие снято целиком: ничего не потрачено, в журнале оно зачёркнуто. */
    const giveUp = (open: NonNullable<Scene['waiting']>) => {
      const draft = draftCampaign(campaign);
      delete currentScene(draft, clients.get(socket)?.seat.role === 'gm').waiting;
      settlePause(campaign, draft, presence);
      save.run('undo', draft);
      campaign = draft;
      send(socket, { type: 'ack' });
      publish(undefined, undefined, { ...openEvent(open, scene.tokens), undone: true });
    };
    let seat = clients.get(socket)?.seat;
    if (seat && seat.role !== 'display') {
      const replay = games.replay(seat.role === 'play' ? seat.id : 'gm', requestId, received);
      if (replay === 'invalid') return reject('invalid');
      if (replay) {
        const last = seat.role === 'play' ? answers.get(seat.id) : undefined;
        return send(socket, { type: 'ack', id: replay.id, rolled: last?.requestId === requestId ? last?.rolled : undefined });
      }
      // The answer has been lost, and the player is the copy already. By the number of the request it is not to be known:
      // that one belongs to the former hero.
      if (seat.role === 'play' && cmd.type === 'heroFile' && cmd.way === 'copy'
          && campaign.sheets?.[seat.id]?.profile.characterId === cmd.profile.characterId) return send(socket, { type: 'ack', id: seat.id });
    }
    // Whoever has lost the line during a return or after a fall may still come in.
    if (cmd.type !== 'login') {
      if (games.returning) return reject('paused');
      if (games.begin(seat?.role === 'play' ? seat.id : seat ? 'gm' : ip, requestId, received)) {
        reject('skipped');
        // The GM learns whose act it was.
        return publish();
      }
    }
    // Pressed just before the campaign was changed or the hero was opened on another phone.
    const waiting = parked.get(socket);
    if (waiting && !entries.has(cmd.type)) return reject(waiting.taken ? 'access' : 'campaign');
    if (cmd.type === 'selectAddress') {
      if (seat?.role !== 'gm') return reject('access');
      if (!invitation().addresses?.some(a => a.origin === cmd.origin)) return reject('invalid');
      keys.choose(cmd.origin);
      send(socket, { type: 'ack' });
      return publish();
    }
    if (cmd.type === 'drag') {
      const owner = clients.get(socket);
      if (owner?.seat.role !== 'gm') return reject('access');
      // Like a cancelled gesture, a late pointer event in a former scene is a no-op.
      if (cmd.id === null) {
        if (owner.drag?.scene === cmd.context) delete owner.drag;
      } else if (cmd.context === scene.id && scene.tokens.some(t => t.id === cmd.id && t.away)) return reject('access');
      else if (cmd.context === scene.id && scene.id === campaign.activeId
          && scene.tokens.some(t => t.id === cmd.id && t.kind === 'hero')) {
        owner.drag = { scene: scene.id, hero: cmd.id, until: performance.now() + 5000 };
      }
      return send(socket, { type: 'ack', drag: true });
    }
    if (cmd.context && cmd.context !== scene.id) return reject('sceneChanged');
    const board = scene.grid ?? defaultGrid;
    const { cols, rows } = board;
    if (cmd.type === 'checkRoute') {
      if (seat?.role !== 'play' || seat.id !== cmd.id) return reject('access');
      if (cmd.context !== scene.id) return reject('sceneChanged');
      if (campaign.presentation || campaign.curtain ||
          !scene.tokens.some(t => t.id === cmd.id && visibleToken(scene.fog, board, t))) return reject('paused');
      const result = checkRoute(scene, campaign, cmd);
      if (result !== 'risk' && result !== 'clear') return reject(result);
      return send(socket, { type: 'ack', id: result });
    }
    if (cmd.type === 'signal') {
      if (!seat || seat.role === 'display') return reject('access');
      if (cmd.context !== scene.id || scene.id !== campaign.activeId) return reject('sceneChanged');
      if (campaign.curtain || campaign.presentation) return reject('paused');
      const from = seat.role === 'play' ? seat.id : undefined;
      if (from && scene.tokens.some(t => t.id === from && t.away)) return reject('place');
      if (from && !scene.tokens.some(t => t.id === from && visibleToken(scene.fog, board, t))) return reject('paused');
      const reason = signals.point(scene, cmd.points, from);
      if (reason) return reject(reason);
      send(socket, { type: 'ack' });
      return publish();
    }
    if (cmd.type === 'undo') {
      if (seat?.role !== 'gm') return reject('access');
      if (scene.checks?.some(q => q.request === cmd.id)) {
        const draft = draftCampaign(campaign);
        const current = currentScene(draft, true);
        current.checks = current.checks!.filter(q=>q.request!==cmd.id);
        if (!current.checks.length) delete current.checks;
        save.run('undo',draft);
        campaign=draft;
        send(socket,{type:'ack'});
        return publish();
      }
      if (scene.waiting?.id === cmd.id) return giveUp(scene.waiting);
      if (scene.waiting?.steps?.at(-1)?.id === cmd.id) {
        const draft = draftCampaign(campaign);
        if (!undoAnswer(draft, currentScene(draft, true), cmd.id)) return reject('waiting');
        settlePause(campaign, draft, presence);
        save.run('undo', draft);
        campaign = draft;
        send(socket, { type: 'ack' });
        return publish();
      }
      const result = log.undo(campaign, cmd.id, scene.id, draft => renewed(draft)?.draft);
      if (typeof result === 'string') return reject(result);
      if (!('draft' in result)) return send(socket, { type: 'reject', reason: 'stale', kept: result.kept });
      if (scene.waiting) {
        const next=currentScene(result.draft,true);
        // Изменения, не касающиеся этого расчёта, допускаются только при
        // совпадении всех выданных вопросов, в том числе уже отвеченных.
        const command=scene.waiting.command;
        if (command.type==='use' && command.active && !next.engine?.active.some(a=>a.key===command.active))
          delete next.waiting;
        else if (next.id!==scene.id || !keepWaiting(campaign,scene,result.draft,next)) return reject('waiting');
      }
      settleRest(result.draft, []);
      settleHeroes(result.draft, []);
      settlePause(campaign, result.draft, presence);
      save.run(cmd.type, result.draft, result);
      campaign = result.draft;
      const { head: { kept, undoes } } = result, undone = log.shownBy(undoes!);
      send(socket, { type: 'ack', kept });
      publishAll(undone, undefined, { kind: 'undo', ticket: cmd.id, id: randomUUID(), expiresAt: Date.now() + 2400 });
      return;
    }
    const draft = draftCampaign(campaign);
    const next = currentScene(draft, seat?.role === 'gm');
    let trail: View['trail'];
    let event: DisplayEvent | undefined;
    let outcome: CombatEvent | undefined;
    /** What the rules have refused or done by themselves, for the GM's journal. */
    const notes: string[] = [];
    let told: Command = cmd;
    const aside: TextsChange[] = [];
    const context = (token?: Token): Ctx => ({
      campaign: draft, scene: next, seat: seat!, notes, phones: presence, token, shelf: games.shelf, image, books: hash => store.books(hash) !== undefined,
      texts(id, hero, texts) {
        const change = planTexts(db, id, hero, texts);
        if (change === 'full') return false;
        if (change) aside.push(change);
        return true;
      },
    });
    const moved = (move: CompletedMove) => { trail = displayTrail(campaign, scene, move); };
    const progress = (issued:Extract<Command,{type:'move'}>, path:NonNullable<CompletedMove['path']>, gm:boolean) => {
      const before = waitingScene(campaign,scene), after = waitingScene(draft,next);
      const token=after.tokens.find(t=>t.id===issued.id), start=before.tokens.find(t=>t.id===issued.id);
      if (!token || !start) return;
      const all=[issued.from,...path];
      const from=all.findIndex(p=>p.x===start.x && p.y===start.y);
      const to=all.findIndex((p,i)=>i>from && p.x===token.x && p.y===token.y);
      if (from<0 || to<0) return;
      const visited=all.slice(from,to+1);
      const waypoints=issued.waypoints?.filter(w=>visited.slice(1,-1).some(p=>p.x===w.x && p.y===w.y));
      trail=displayTrail(campaign,before,{token, path:visited, gm, waypoints});
    };
    let key: string | undefined;
    let id: string | undefined;
    let returning = false;
    /** For the phone that has answered without the map. */
    let stuck: Exclude<Extract<Done, { stuck?: unknown }>, undefined>['stuck'];
    /** The part of the fight that owns this command, see modules.ts. */
    const plug = handlers[cmd.type] as ((cmd: Command, ctx: Ctx) => Done) | undefined;
    /** Takes in what the part has answered. true: the command ends here and nothing is saved. */
    const settled = (done: Done) => {
      if (refused(done)) reject(done);
      else if (done?.quiet) {
        send(socket, { type: 'ack', id: done.id });
        publish();
      }
      else {
        id = done?.id ?? id;
        outcome = done?.outcome ?? outcome;
        event = done?.event ?? event;
        stuck = done?.stuck;
        return false;
      }
      return true;
    };

    if (cmd.type === 'login') {
      if (seat) return reject('access');
      const local = !outside.has(socket);
      if (local && cmd.key === keys.gm) seat = { role: 'gm' };
      else if (local && redeemDesktop?.(cmd.key, req)) {
        seat = { role: 'gm' };
        key = keys.gm;
      } else {
        const to = enter(socket, cmd.key, cmd.take);
        if (!to) return;
        seat = to;
      }
    } else if (cmd.type === 'join' || cmd.type === 'returnHero') {
      // The same request again: the answer to it has been lost on the way, and the seat is there. Another
      // phone may have opened the hero meanwhile, and a repeat is not the player asking for him back.
      if (cmd.key && seatOf(campaign, cmd.key) && (!seat || clients.get(socket)!.key === cmd.key)) {
        const to = enter(socket, cmd.key);
        if (to?.role === 'play') sit(socket, to.id, cmd.key, true);
        return;
      }
      if (seat) return reject('access');
      if (cmd.key && (cmd.key === keys.gm || keys.owner(cmd.key))) return reject('invalid');
      const free = cmd.type === 'returnHero' && !!cmd.free;
      if (cmd.type === 'returnHero' && !free && !cmd.nickname) return reject('invalid');
      let attempt = attempts.get(ip);
      if (!attempt || Date.now() - attempt.since > 60000) {
        attempt = { since: Date.now(), count: 0 };
        attempts.set(ip, attempt);
      }
      if (attempt.count >= 10 || cmd.code !== door.code) {
        const other = attempt.count++ < 10 && keys.owner(cmd.code);
        return reject(other ? 'campaign' : 'code');
      }
      if (cmd.type === 'join') {
        const { profile, source } = cmd;
        if (profile && (cmd.speed !== profile.speed || cmd.name !== profile.name)) return reject('invalid');
        if (source && (!profile?.inventory || !validSource(source.character, profile.characterId))) return reject('invalid');
        const present = profile && Object.entries(draft.sheets ?? {}).find(([, s]) => s.profile.characterId === profile.characterId);
        if (present) {
          const denied = welcomeBack(present[1], cmd);
          if (denied) return reject(denied);
          id = present[0];
        } else {
          const reason = addPlayer(draft, next, cmd, id = randomUUID(), image(cmd.portrait));
          if (reason) return reject(reason);
        }
        returning = !!present;
      } else {
        const rows = free ? freeHeroes(campaign) : byNick(campaign, cmd.nickname!);
        const chosen = cmd.hero ? rows.find(t => t.id === cmd.hero) : !free && rows.length === 1 ? rows[0] : undefined;
        if (!chosen) {
          if (cmd.hero) return reject('stale');
          return free || rows.length ? send(socket, { type: 'ack', choices: rows }) : reject('nick');
        }
        id = chosen.id;
        const binding = draft.sheets?.[id];
        if (binding && !canJoin(binding.profile)) return reject('level');
        if (free && binding && !cmd.nickname) return reject('invalid');
        // From now on the hero is somebody's.
        if (binding?.saved && cmd.nickname) binding.saved.nickname ??= cmd.nickname;
        returning = true;
      }
      key = cmd.key ?? secret();
      if (giveSeat(draft, id, key)) notes.push(onOther);
      seat = { role: 'play', id };
    } else {
      if (!seat || seat.role === 'display') return reject('access');
      if (seat.role === 'play') {
        const heroId = seat.id;
        const hero = scene.tokens.find(t => t.id === heroId);
        // Without the map the sheet goes on, see covered.
        const away = campaign.curtain || campaign.presentation, fogged = hero && !hero.away && !visibleToken(scene.fog, board, hero);
        if (!hero || ((away || (fogged && cmd.type !== 'rest')) && !opensOffMap(cmd))) return reject('paused');
        if (cmd.type !== 'roll') {
          // An unknown command and a stranger's hero look the same from outside.
          // У подчинённого собственное место в очереди. Право на него проверяет battleSeat через всю цепочку.
          const led = cmd.type === 'battle' || cmd.type === 'battlePreview' || cmd.type === 'answerPreview' || cmd.type === 'answerPrompt' ||
            cmd.type === 'advance' || cmd.type === 'move' && !!scene.initiative;
          if (!commands[cmd.type].player || !('id' in cmd) || cmd.id !== seat.id && !led) return reject('access');
        }
        if (stopped(campaign, cmd)) return reject('waiting');
        // Before the fight a hero takes a place and rolls, nothing else.
        // From a labyrinth the hero looks for the way out, PHB RU, с. 234.
        if ((hero.away && !hero.exiled || next.initiativeCall)
            && ['battle', 'battlePreview', 'move', 'study', 'check'].includes(cmd.type)) return reject('place');
      }
      if (campaign.presentation && !opensOffMap(cmd)
          && !['present', 'curtain', 'qr', 'without', 'aside', 'revoke', 'reseat'].includes(cmd.type)
          && !(seat.role === 'gm' && preparing(campaign, scene, cmd))) return reject('paused');
      // A ray stands on a crossing of lines, the far edges are among them: the order asks Core itself.
      if ('at' in cmd && cmd.at && !inBounds(cmd.at, board)) return reject('invalid');
      if (cmd.type === 'move' && !inBounds(cmd.from, board)) return reject('invalid');
      const template = cmd.type === 'area' ? cmd.area : undefined;
      if (template && (template.origin.x > cols || template.origin.y > rows)) return reject('invalid');
      if (next.initiativeCall && (cmd.type === 'turn' || (cmd.type === 'add' && cmd.start))) return reject('pending');
      const proposed = proposal(next);
      if (proposed && cmd.type === 'advance' && cmd.id !== next.turn) return reject('stale');
      if (proposed && seat.role === 'play' && cmd.type === 'action') return reject('pending');
      if (next.waiting && cmd.type === 'callWave') return reject('pending');
      if (next.waiting && !(next.waiting.issued.type==='check' && (cmd.type==='turn' || cmd.type==='check')) && !alongsideWaiting(cmd,next) && !['answerPrompt', 'answerPreview', 'createScene', 'showScene', 'selectScene', 'deleteScene', 'copyScene', 'fog', 'without', 'revoke', 'reseat', 'qr', 'curtain', 'present', 'roll'].includes(cmd.type))
        return reject(proposed ? 'pending' : 'waiting');
      if (cmd.type === 'move' && seat.role === 'play' && [...clients.values()].some(({ drag }) =>
          drag && drag.scene === scene.id && drag.hero === cmd.id && performance.now() < drag.until)) return reject('dragging');
      if (usesBattle(next, cmd)) {
        if (seat.role === 'gm' && proposed && alongsideWaiting(cmd,next)) delete next.waiting;
        // Бой, начатый прямо на карте, прежние короткие наложения оставляет в прошлом бою, как и начатый расстановкой.
        if (cmd.type === 'turn' && seat.role === 'gm' && cmd.id && !next.initiative) enterFight(draft, next);
        const result = actAtTable(draft, next, seat, cmd, notes);
        if (result.kind === 'reject' && result.reason === 'invalid' && seat.role === 'play' && 'id' in cmd && next.tokens.some(t => t.id === cmd.id && fallen(t)))
          return reject('down');
        // Застигнутому нельзя ничего, и знать причину может он сам и мастер.
        if (result.kind === 'reject' && ['invalid', 'access', 'blocked', 'range'].includes(result.reason) && 'id' in cmd
            && ['move', 'action', 'battle'].includes(cmd.type) && (seat.role === 'gm' || seat.role === 'play' && cmd.id === seat.id) && caught(next, cmd.id))
          return reject('surprised');
        if (result.kind === 'reject' && result.reason === 'invalid' && declined(scene, cmd)) return giveUp(scene.waiting!);
        if (result.kind === 'reject') return reject(result.bad ? { reason: 'roll', bad: result.bad } : result.reason);
        if (result.kind === 'preview') return send(socket, { type: 'ack', forecast: result.forecast });
        const lead = seat.role === 'play' ? seat.id : 'gm';
        const audience = seat;
        let rolled: OwnAnswer | undefined;
        const confirm = (record: import('./battle-run.ts').OpenBattle | undefined, event?: CombatEvent, told: readonly CombatEvent[] = []) => {
          const asked = [scene.waiting, ...scene.checks ?? []].flatMap(w => w?.asked ?? []);
          if (cmd.type === 'answerPrompt' && audience.role === 'play' && record &&
              projectFor(campaign, currentScene(campaign), audience, undefined).paused) {
            const q = asked.find(a => a.id === cmd.prompt)?.question;
            if (q) rolled = ownRoll(audience.id, q, record.answers[q.key], event, told.find(e => e.actor === audience.id && e.results.some(r => r.attack)));
            if (rolled) answers.set(audience.id, { requestId, rolled });
          }
          send(socket, { type: 'ack', rolled });
        };
        // Хиты и скорость мастер ставит на фигуре через правила, а отметка «поправлено рукой» нужна и здесь.
        if (seat.role === 'gm' && 'id' in cmd && (cmd.type === 'health' || cmd.type === 'action')) {
          const now = next.tokens.find(t => t.id === cmd.id), was = now?.kind === 'mob' && scene.tokens.find(t => t.id === cmd.id);
          if (now && was) byHand(was, now);
        }
        if (result.kind === 'pause') {
          if (!proposal(next) && next.waiting?.issued.type==='move' && next.waiting.command.type==='move' && next.waiting.command.path)
            progress(next.waiting.issued,[...next.waiting.command.path],next.waiting.by==='gm');
          settlePause(campaign, draft, presence, leadOf(cmd, lead, scene));
          const partial = !proposal(next) && next.waiting ? waitingParts(next.waiting, result.notices, result.episodes) : [];
          for (const event of partial) markSite(event,next,scene);
          save.run(cmd.type, draft);
          campaign = draft;
          confirm(next.waiting, partial.at(-1), partial);
          return publishAll(partial, trail);
        }
        if (result.issued.type === 'turn' || result.issued.type === 'advance') openGap(draft, next, scene);
        const parts = partsOf(result.result, result.issued);
        for (const part of parts) {
          part.outcome = partEvent(result.result, part);
          if (part.outcome) markSite(part.outcome,next,part.main ? scene : undefined,part.main ? result.result.record.command : undefined);
        }
        const main = parts.find(p => p.main) ?? parts.at(-1)!, traits = traitEvents(result.result);
        for (const event of traits) markSite(event, next, scene);
        if (traits.length) main.traits = traits;
        if (parts.length === 1 && cmd.type === 'answerPrompt' && scene.waiting) main.outcome ??= openEvent(scene.waiting, scene.tokens);
        const report = main.outcome;
        if (report && result.request) report.request=result.request;
        if (report && result.issued.type === 'battle') for (const row of report.results) {
          const actor = result.result.state.actors[row.id];
          if (scene.engine?.actors[row.id]?.dead && actor && !actor.dead && actor.hp > 0) row.revived=true;
        }
        if (report && result.issued.type === 'health' && result.issued.change.kind !== 'deathSave') report.private = report.secret = true;
        if (report && result.issued.type === 'battle' && result.issued.private) {
          report.private = true;
          if (result.result.record.by === 'gm') report.secret = true;
        }
        if (report?.blind && !report.blind.place && !report.blind.hit) {
          const missed = report.results.find(r => r.hit === false);
          const target = missed && next.tokens.find(t => t.id === missed.id);
          notes.push(target ? 'Промах по: ' + target.name : 'Удар в пустую клетку');
        }
        if (report && result.issued.type === 'study') studied(draft, next, result.issued, report, notes);
        const { record } = result.result;
        if (record.command.type === 'move' && record.command.path && result.issued.type === 'move') {
          progress(result.issued, [...record.command.path], record.by === 'gm');
        }
        const death = deathEvent(result.result);
        if (death && record.answered.some(a => a.who === death.actor && a.byHand)) {
          const save = death.results[0]?.save;
          if (save) notes.push(next.tokens.find(t => t.id === death.actor)?.name + ': спасбросок от смерти, ' + save.total + ' вручную');
        }
        if (result.issued.type==='health' && result.issued.showDamage && result.issued.change.kind==='damage'
            && draft.activeId===next.id && !campaign.curtain && !campaign.presentation)
          event={kind:'damage',impact:{id:randomUUID(),token:result.issued.id,amount:result.issued.change.amount,expiresAt:Date.now()+2400}};
        const saved = commit({ draft, next, death, event, cause: result.issued.type, cmd: result.issued,
          by: record.by, actor: result.issued.type === 'turn' && !result.issued.id ? undefined : record.command.actor,
          outcome: report, chain: { parts, before: result.before, episodes: result.result.episodes ?? [] }, notes, answers: record.answered });
        if (typeof saved === 'string') return reject(saved);
        event = saved.event;
        if (cmd.type === 'answerPrompt' && result.issued.type !== 'rest') moveRest();
        const again = scene.waiting?.id === record.id ? scene.waiting : undefined;
        const told = parts.slice(again?.told ?? 0).flatMap(p => p.outcome ?? []).concat(traits.slice(again?.toldTraits ?? 0));
        confirm(record, told.find(e => e.results.some(r => r.id === lead)) ?? report, told);
        if (result.issued.type === 'turn' && result.issued.verdict) event = {
          kind: 'ending', scene: next.id, word: { id: randomUUID(), verdict: result.issued.verdict, expiresAt: Date.now() + 8000 },
        };
        return publishAll(told, trail, event, death);
      }
      // The GM names no hero in a rest, a player only the own one.
      if (cmd.type === 'rest' || (plug && !('id' in cmd))) {
        if (settled(plug!(cmd, context()))) return;
      } else if (cmd.type === 'initiativeRoll' || cmd.type === 'finishInitiative') {
        const reason = collect(draft, next, seat, cmd, notes);
        if (reason) return reject(reason);
      } else if (isStage(cmd)) {
        const result = stageCommand(draft, next, seat, cmd);
        if (typeof result === 'string') return reject(result);
        id = result?.id;
      } else if (cmd.type === 'camera') {
        if (cmd.context !== scene.id || scene.id !== campaign.activeId) return reject('sceneChanged');
        if (campaign.curtain) return reject('paused');
        if (cmd.revision !== (next.cameraRevision ?? 0)) return reject('stale');
        if (cmd.camera) next.camera = cmd.camera;
        else delete next.camera;
        next.cameraRevision = cmd.revision + 1;
      } else if (cmd.type === 'roll') {
        const reason = addRoll(draft, seat, cmd);
        if (reason) return reject(reason);
        id = draft.rolls![0]!.id;
        if (cmd.visibility === 'public') event = { kind: 'roll', roll: draft.rolls![0]! };
      } else if (cmd.type === 'terrain') {
        const reason = changeTerrain(draft, next, maps, cmd);
        if (reason) return reject(reason);
      } else if (cmd.type === 'lighting') {
        if (!cmd.context) return reject('sceneChanged');
        if (cmd.revision !== (next.lightingRevision ?? 0)) return reject('stale');
        if (next.waiting) return reject('pending');
        if (cmd.lighting.sources.some(source => !inBounds(source.at, board)) ||
            Object.keys(cmd.lighting.darkvision).some(id => !next.tokens.some(t => t.id === id && t.kind === 'hero'))) {
          return reject('invalid');
        }
        next.lighting = cmd.lighting;
        next.lightingRevision = cmd.revision + 1;
      } else if (cmd.type === 'mark') {
        if (!cmd.context) return reject('sceneChanged');
        if (next.waiting) return reject('pending');
        if (cmd.mapRevision !== (next.mapRevision ?? 0) || cmd.revision !== (next.markRevision ?? 0)) return reject('stale');
        const updated = applyMark(next.marks, cmd.change, board);
        if (!updated) return reject('invalid');
        next.marks = updated;
        next.markRevision = cmd.revision + 1;
      } else if (cmd.type === 'group') {
        if (!cmd.context) return reject('sceneChanged');
        if (next.waiting) return reject('pending');
        const updated = applyGroup(next.tokens, cmd);
        if (typeof updated === 'string') return reject(updated);
        next.tokens = updated;
      } else if (cmd.type === 'fog') {
        if (!cmd.context) return reject('sceneChanged');
        if (cmd.revision !== (next.fogRevision ?? 0) || cmd.mapRevision !== (next.mapRevision ?? 0)) return reject('stale');
        if (cmd.mask !== null && !validateFog(cmd.mask, board)) return reject('invalid');
        const mask = cmd.mask?.toLowerCase();
        next.fog = mask === fillFog(board, true) ? undefined : mask;
        next.fogRevision = cmd.revision + 1;
      } else if (cmd.type === 'area') {
        if (!cmd.context) return reject('sceneChanged');
        if (cmd.revision !== (next.areaRevision ?? 0)) return reject('stale');
        next.area = cmd.area ? templateOnly(cmd.area) : undefined;
        next.areaRevision = cmd.revision + 1;
      } else if (cmd.type === 'opportunities') {
        if (draft.scenes.some(s => s.waiting)) return reject('pending');
        draft.opportunities = cmd.enabled;
        if (cmd.by === 'gm') draft.chaseBy = 'gm';
        else if (cmd.by) delete draft.chaseBy;
      } else if (cmd.type === 'copyScene') {
        if (cmd.prep && draft.scenes.some(s => s.id === cmd.id && s.template)) return reject('access');
        id = cmd.prep ? copyDraft(draft, cmd.id) : copyScene(draft, cmd.id);
        if (!id) return reject('sceneChanged');
      } else if (cmd.type === 'reorderScene') {
        if (!reorderScene(draft, cmd.before, cmd.after)) return reject('stale');
      } else if (cmd.type === 'createScene' || cmd.type === 'updateScene') {
        const target = cmd.type === 'updateScene' ? draft.scenes.find(s => s.id === cmd.id) : undefined;
        if (cmd.type === 'updateScene' && !target) return reject('sceneChanged');
        // A started copy keeps the name of its draft.
        if (!target?.template && draft.scenes.some(s => s !== target && !s.template && s.name.toLowerCase() === cmd.name.toLowerCase())) {
          return reject('duplicateScene');
        }
        const calibration = cmd.calibration;
        if (calibration) {
          if (target && (target.id !== scene.id || cmd.context !== target.id)) return reject('sceneChanged');
          if (calibration.revision !== (target?.mapRevision ?? 0)) return reject('stale');
          if (!validGrid(maps, calibration.asset, calibration.grid)) return reject('invalid');
        }
        if (target) {
          target.name = cmd.name;
          target.music = cmd.music;
          if (cmd.type === 'updateScene' && cmd.note !== undefined) target.note = cmd.note || undefined;
          if (cmd.map) {
            const reason = replaceMap(target, image(cmd.map), undefined, undefined, undefined, undefined, quietly(draft, target));
            if (reason) return reject(reason);
          }
        } else {
          id = randomUUID();
          const info = { id, name: cmd.name, music: cmd.music };
          const preset = calibration && games.reliefLibrary.load(maps.libraryKey(calibration.asset), calibration.grid);
          if (!createScene(draft, info, image(cmd.map), calibration?.grid, preset && { walls: [], relief: preset.relief },
            cmd.type === 'createScene' ? cmd.prep : undefined)) {
            return reject('fit');
          }
        }
        if (calibration) {
          // The new scene is selected in the draft only. A failed calibration
          // must not commit the name, soundtrack, party positions or selection.
          const reason = replaceMap(currentScene(draft, true), null, calibration.grid, calibration.asset, maps, games.reliefLibrary,
            target && quietly(draft, target));
          if (reason) return reject(reason);
        }
        if (cmd.type === 'createScene' && cmd.from) {
          const made = currentScene(draft, true), reason = takeMap(draft, made, cmd.from);
          if (reason) return reject(reason);
        }
      } else if (cmd.type === 'selectScene' || cmd.type === 'showScene' || cmd.type === 'deleteScene') {
        if (!draft.scenes.some(s => s.id === cmd.id)) return reject('sceneChanged');
        if (cmd.type === 'deleteScene') {
          // Together with the copies started from it.
          const gone = new Set(draft.scenes.filter(s => s.id === cmd.id || s.template === cmd.id).map(s => s.id));
          if (gone.has(draft.activeId)) return reject('access');
          // Герой мог унести с той карты чужой испуг: вместе с испугавшим кончается и он.
          clearFigures(currentScene(draft), draft.scenes.filter(s => gone.has(s.id)).flatMap(s => s.tokens.filter(t => t.kind === 'mob')));
          draft.scenes = draft.scenes.filter(s => !gone.has(s.id));
          if (gone.has(draft.selectedId)) draft.selectedId = draft.activeId;
        } else {
          draft.selectedId = cmd.id;
          if (cmd.type === 'showScene') {
            leaveFight(draft, currentScene(draft));
            draft.activeId = cmd.id;
            const shown = currentScene(draft);
            if (shown.initiative) enterFight(draft, shown);
          } else if (cmd.prep) prepare(draft, cmd.id);
        }
      } else if (cmd.type === 'revoke') {
        if (!freeSeat(draft, cmd.id)) return reject('stale');
      } else if (cmd.type === 'reseat') {
        const busy = Object.values(draft.owners);
        if (!busy.includes(cmd.id)) return reject('stale');
        if (scene.id !== draft.activeId) return reject('party');
        if (draft.sheets?.[cmd.id] || draft.sheets?.[cmd.hero] || busy.includes(cmd.hero)
            || !next.tokens.some(t => t.id === cmd.hero && t.kind === 'hero')
            || !presence.here(cmd.id)) return reject('access');
        moveSeat(draft, cmd.id, cmd.hero);
      } else if (cmd.type === 'curtain') {
        draft.curtain = cmd.closed;
      } else if (cmd.type === 'present') {
        if (scene.id !== campaign.activeId) return reject('sceneChanged');
        const source = cmd.image;
        let hash: string | null;
        if (source === null || typeof source === 'string') hash = image(source);
        else if ('current' in source) {
          if (source.current !== campaign.presentation?.image) return reject('stale');
          hash = source.current;
        } else {
          if (!publicPortraits(scene).some(t => t.id === source.id && t.portrait === source.portrait)) return reject('stale');
          hash = source.portrait;
        }
        draft.presentation = hash ? { image: hash, caption: cmd.caption } : undefined;
      } else if (cmd.type === 'initiative') {
        if (!next.initiative || cmd.revision !== next.revision) return reject('stale');
        const edited = editInitiative(next.initiative, cmd.order, cmd.scores);
        if (!edited) return reject('invalid');
        next.initiative = edited;
        next.revision++;
      } else if (cmd.type === 'qr') draft.qr = cmd.show;
      else if (cmd.type === 'map') {
        const reason = replaceMap(next, image(cmd.image), undefined, undefined, undefined, undefined, quietly(draft, next, cmd.trim));
        if (reason) return reject(reason);
      } else if (cmd.type === 'calibrate') {
        if (!cmd.context) return reject('sceneChanged');
        if ((next.mapRevision ?? 0) !== cmd.revision) return reject('stale');
        if (!validGrid(maps, cmd.asset, cmd.grid)) return reject('invalid');
        const reason = replaceMap(next, null, cmd.grid, cmd.asset, maps, games.reliefLibrary, quietly(draft, next, cmd.trim));
        if (reason) return reject(reason);
      } else if (cmd.type === 'addHero') {
        if (scene.id !== campaign.activeId) return reject('party');
        id = randomUUID();
        if (!cmd.at) {
          const reason = addPlayer(draft, next, cmd, id, image(cmd.portrait));
          if (reason) return reject(reason);
        } else {
          const { at } = cmd, waits = offstage(next);
          if (!waits && excludedCell(next.terrain?.relief, at)) return reject('blocked');
          if (groupOf(next.tokens, draft.aside).length >= maxHeroes) return reject('full');
          if (!waits && next.tokens.some(t => contains(t, at))) return reject('occupied');
          const hero: Token = {
            id, kind: 'hero', ...at, name: cmd.name, color: cmd.color, portrait: image(cmd.portrait),
            movement: { speed: cmd.speed, spent: 0 }, reach: cmd.reach,
          };
          if (waits) leave(hero);
          next.tokens.push(hero);
        }
      } else if (cmd.type === 'add') {
        // A mob of the GM's own is taken from the library itself: a list opened long ago knows it as it was. What the GM has changed
        // before placing it stays, unless the window did not know the present mob.
        const own = cmd.origin && games.shelf.find(cmd.origin.id), fresh = own && own.version !== cmd.origin!.version ? own.face : undefined;
        const { name, hidden, count = 1 } = cmd, { color, hp, ac, note, speed, reach } = fresh ? { ...fresh, color: fresh.color as Token['color'] } : cmd;
        const creature = own?.face.plain ?? cmd.creature;
        if (cmd.start && (hidden || next.turn || cmd.wave)) return reject('access');
        const wave = cmd.wave && next.waves?.find(w => w.id === cmd.wave);
        if (cmd.wave && !wave) return reject('stale');
        const list = wave ? wave.tokens : next.tokens;
        if (list.length + count > maxAxis ** 2) return reject('full');
        const figure = creature ? {
          emblem: cmd.figure?.emblem, side: cmd.figure?.side ?? 'enemy' as const, facing: cmd.figure?.facing ?? 0, size: creature.size,
          space: creature.size === 'gargantuan' ? cmd.figure?.space : undefined,
        } : cmd.figure;
        const seed: Token = {
          id: randomUUID(), kind: 'mob', ...cmd.at, name, color, hidden, figure, portrait: null,
        };
        const places = deployment(wave ? waveBoard(next, wave) : next, seed, count, draft.strictness !== 'off');
        if (typeof places === 'string') return reject(places);
        const portrait = image(fresh ? games.shelf.image(own!.id) : cmd.portrait);
        const added: string[] = [];
        // One more of those the GM does not count is not counted either.
        const kind = kindOf({ name, origin: cmd.origin, stats: { ac, note, creature } }), alike = list.filter(t => t.kind === 'mob' && kindOf(t) === kind);
        const minor = alike.length && alike.every(t => t.minor) ? true as const : undefined;
        // Without a fight the mobs are numbered by what the players see: mobNames. It takes a name with a number at its end as it is,
        // so for a few called «Страж 7» the numbers are given here, and so they are in a fight that goes on.
        const fight = next.initiative || next.initiativeCall, plain = count === 1 || !fight && name === unnumbered(name), taken = new Set(everyone(next).map(t => t.name));
        for (let i = 0; i < count; i++) {
          const newId = i === 0 ? seed.id : randomUUID();
          id ??= newId;
          added.push(newId);
          const label = plain ? name : fight ? name.slice(0, 29).trimEnd() + ' ' + (i + 1) : freeNumber(name, 1, taken);
          taken.add(label);
          list.push({
            id: newId, kind: 'mob', ...places[i]!, name: label, color, figure, origin: own ? originOf(own) : cmd.origin, ...(own && { record: own.record }),
            movement: { speed, spent: 0 }, reach, hidden, health: startingHealth(hp),
            stats: { ac, note, creature }, portrait, minor,
            reveal: cmd.reveal, dossier: cmd.dossier ?? (own ? dossierOf(own.record) : creature?.srd ? srdDossier(creature.srd) : undefined),
          });
          startHand(list.at(-1)!);
        }
        // A wave rolls when it comes.
        if (cmd.roll && !wave) enroll(draft, next, added);
        if (cmd.start) {
          passTurn(draft, next, { turn: id!, initiative: startInitiative(rosterIds(next), id!) }, false, notes);
          next.revision++;
        }
      } else {
        // A mob of a wave stands on a board of its own: with the mobs of the map, without the heroes.
        const named = 'id' in cmd ? cmd.id : undefined;
        const wave = named && !next.tokens.some(t => t.id === named) ? waveOf(next, named) : undefined;
        if (wave && !waveEdits.has(cmd.type)) return reject('access');
        const field = wave ? waveBoard(next, wave) : next;
        const token = named && field.tokens.find(t => t.id === named);
        if (!token) return reject('access');
        if (scene.id !== campaign.activeId && token.kind === 'hero' && cmd.type !== 'move' && cmd.type !== 'figure') return reject('party');
        switch (cmd.type) {
          case 'inspiration': {
            // PHB 2014 p. 125. A single flag, independent of whose turn it is.
            if (token.kind !== 'hero' || (seat.role !== 'gm' && cmd.active)) return reject('access');
            if ((token.inspirationRevision ?? 0) !== cmd.revision || !!token.inspiration === cmd.active) return reject('stale');
            if (cmd.active) token.inspiration = true;
            else delete token.inspiration;
            token.inspirationRevision = cmd.revision + 1;
            break;
          }
          case 'health': {
            if (!wave || seat.role !== 'gm') return reject('access');
            const denied = healthInWave(draft, next, field.tokens.filter(t => t.id === token.id), cmd);
            if (denied) return reject(denied.reason);
            break;
          }
          case 'inventory':
          case 'reward': {
            if (cmd.type === 'inventory' ? seat.role !== 'play' : seat.role !== 'gm') return reject('access');
            const binding = draft.sheets?.[token.id], before = binding?.n;
            const known = campaign.sheets?.[token.id]?.profile, was = known && seenOf(token, known);
            const reason = changePossessions(draft, token, cmd);
            if (reason) return reject(reason);
            // What the things have done to the hero. Without it the GM would not learn of an armour put on.
            if (binding && known && was) notes.push(...changesOf(known, binding.profile, was, seenOf(token, binding.profile)).map(line => `${token.name}: ${line}`));
            // And the things themselves, in words of the sheet: only the phone knows their names.
            if (cmd.type === 'inventory') notes.push(...cmd.lines ?? []);
            // The things came with a new build: the phone learns which version of the sheet that is.
            if (binding && binding.n !== before) id = String(binding.n);
            break;
          }
          case 'adjust': {
            const binding = draft.sheets?.[cmd.id];
            if (!cmd.context || seat.role !== 'play' || !binding) return reject('access');
            if (binding.revision !== cmd.revision) return reject('stale');
            const change = cmd.change;
            if (!('delta' in change)) return reject('invalid');
            {
              const row = change.kind === 'pact' ? binding.profile.pact
                : binding.profile.resources.find(r => r.id === change.resource && !r.unlimited && !thingCounters.has(r.id));
              if (!row) return reject('range');
              if (change.kind !== 'pact' && heldPools(token.effects).has(change.resource)) return reject('access');
              const used = adjustUsed(row, change.delta);
              if (used === undefined) return reject('range');
              row.used = used;
            }
            binding.revision++;
            refreshActor(draft, next, token.id);
            break;
          }
          case 'action': {
            if (cmd.change.kind !== 'mode' || cmd.initiativeRevision !== next.revision || cmd.revision !== (token.actions?.revision ?? 0))
              return reject('stale');
            if (token.defeated || !token.movement || next.turn && next.turn !== token.id || !canUseMode(traveller(next, token), cmd.change.mode)) return reject('access');
            if (seat.role !== 'gm' && fallen(token)) return reject('down');
            if (cmd.change.mode === 'walk') delete token.movement.mode;
            else token.movement.mode = cmd.change.mode;
            reviseActions(token);
            break;
          }
          case 'defeat':
            if (!!token.defeated !== cmd.defeated) {
              token.defeated = cmd.defeated || undefined;
            }
            break;
          case 'move': {
            if (token.away) return reject('place');
            if (seat.role === 'play') {
              const now = performance.now();
              for (const [peer, { drag }] of clients) {
                if (peer.readyState === 1 && drag && drag.scene === scene.id && drag.hero === token.id && now < drag.until) return reject('dragging');
              }
            }
            // Off the map there is no route and nothing to spend.
            const route = routeFor(field, token, wave ? { ...cmd, relocate: true } : cmd, seat.role === 'gm',
              draft.opportunities !== false, draft);
            if (typeof route === 'string') return reject(route);
            Object.assign(token, cmd.at);
            if (route.path) moved({ token, path: route.path, gm: seat.role === 'gm', waypoints: cmd.waypoints });
            break;
          }
          case 'figure': {
            if (seat.role !== 'gm') return reject('access');
            if ((token.figureRevision ?? 0) !== cmd.revision) return reject('stale');
            const reason = setFigure(field, token, cmd.figure, draft.strictness !== 'off');
            if (reason) return reject(reason);
            break;
          }
          case 'reveal':
            if (seat.role !== 'gm' || token.kind !== 'mob') return reject('access');
            if ((token.revealRevision ?? 0) !== cmd.revision) return reject('stale');
            token.reveal = cmd.reveal;
            token.revealRevision = cmd.revision + 1;
            if (cmd.dossier) token.dossier = cmd.dossier;
            break;
          case 'hide':
            if (token.kind !== 'mob') return reject('access');
            if (!canPlace(field.tokens, { ...token, hidden: cmd.hidden })) return reject('occupied');
            token.hidden = cmd.hidden;
            break;
          case 'edit':
            if (cmd.reach !== undefined) {
              if (seat.role !== 'gm') return reject('access');
              token.reach = cmd.reach;
            }
            if (seat.role === 'play' && (next.turn || draft.sheets?.[token.id])
                && cmd.speed !== token.movement!.speed) return reject('access');
            if (next.turn && cmd.speed !== token.movement!.speed) reviseActions(token);
            token.movement!.speed = cmd.speed;
            if (next.engine?.actors[token.id] && !draft.sheets?.[token.id]) next.engine.actors[token.id]!.speed.walk = cmd.speed;
            nameByHand(token, cmd.name);
            token.color = cmd.color;
            if (cmd.portrait !== undefined) token.portrait = image(cmd.portrait);
            if (token.kind === 'mob' && cmd.stats) {
              if ((cmd.figureRevision ?? 0) !== (token.figureRevision ?? 0)) return reject('stale');
              if (cmd.stats.creature && cmd.stats.creature.size !== token.stats?.creature?.size) {
                const reason = resizeTemplate(field, token, cmd.stats.creature.size, draft.strictness !== 'off');
                if (reason) return reject(reason);
              }
              const source = cmd.stats.creature?.srd;
              // The attacks and the kind of the GM's own mob are in its record. Another creature taken from the book puts the record away.
              if (token.record && !source && cmd.stats.creature) {
                token.stats = { ...cmd.stats, creature: { ...cmd.stats.creature, attacks: token.stats!.creature!.attacks, shares: token.stats!.creature!.shares } };
                break;
              }
              if (token.record) { delete token.record; delete token.origin; }
              if (source !== token.stats?.creature?.srd) {
                // Another creature has not used anything yet.
                delete token.spent;
                delete token.slots;
                // A new template must not inherit auto-disclosure or reveal its
                // replacement text, even if an older editor is still open.
                token.reveal = { name: token.reveal?.name, portrait: token.reveal?.portrait };
                token.dossier = source ? srdDossier(source) : undefined;
                token.revealRevision = (token.revealRevision ?? 0) + 1;
              }
              token.stats = cmd.stats;
            }
            break;
          case 'remove':
            freeSeat(draft, token.id);
            if (draft.sheets) delete draft.sheets[token.id];
            for (const location of draft.scenes) if (location.lighting?.darkvision[token.id] != null) {
              delete location.lighting.darkvision[token.id];
              location.lightingRevision = (location.lightingRevision ?? 0) + 1;
            }
            field.tokens = field.tokens.filter(t => t !== token);
            break;
          // A command nobody has handled must not pass as done.
          default:
            if (!plug) return reject('access');
            if (settled(plug(cmd, context(token)))) return;
        }
        // Compared with the figure before the command, whichever window it has come from.
        const was = token.kind === 'mob' && everyone(scene).find(t => t.id === token.id);
        if (was) byHand(was, token);
        if (wave) keepWave(wave, field);
      }
    }
    if (cmd.type !== 'login') {
      const before = campaign;
      const saved = commit({ draft, next, cause: told.type, cmd: told, by: seat.role === 'play' ? seat.id : 'gm', outcome, event, notes, id, aside });
      if (typeof saved === 'string') return reject(saved);
      ({ event } = saved);
      if (before.selectedId !== campaign.selectedId || before.activeId !== campaign.activeId
          || campaign.curtain || campaign.presentation) {
        for (const client of clients.values()) delete client.drag;
      } else if (cmd.type === 'move' && seat.role === 'gm') {
        const owner = clients.get(socket);
        if (owner?.drag?.hero === cmd.id) delete owner.drag;
      }
    }
    // Change live sessions only after SQLite has accepted the new ownership.
    const copied = cmd.type === 'heroFile' && cmd.way === 'copy';
    if (cmd.type === 'revoke' || cmd.type === 'reseat' || copied) {
      const over = cmd.type === 'reseat' ? cmd.hero : copied ? id : undefined;
      if (copied) heroGone(cmd.id);
      for (const [old, client] of clients) {
        if (client.seat.role !== 'play' || client.seat.id !== cmd.id) continue;
        if (over) {
          client.seat = { role: 'play', id: over };
          client.sent.clear();
          delete client.rolls;
          delete client.lastReport;
        } else {
          clients.delete(old);
          if (old.readyState === 1) send(old, { type: 'reject', reason: 'login' });
        }
      }
    }
    if (cmd.type === 'join' || cmd.type === 'returnHero') return sit(socket, id!, key!, returning, event);
    if (cmd.type === 'login') occupy(socket, seat, seat.role === 'gm' ? '' : cmd.key);
    send(socket, { type: 'ack', key, id, stuck });
    meet();
    publish(trail, event, outcome);
  }

  meet();

  for (const path of ['/gm', '/play', '/display', '/j/:code']) {
    app.get(path, async (_, reply) => reply.sendFile('table.html'));
  }
  app.get('/api/table', { websocket: true }, (socket, req) => {
    if (isSheetOrigin(req)) outside.add(socket);
    socket.on('message', raw => {
      let data: unknown;
      try { data = JSON.parse(String(raw)); } catch { data = null; }
      const result = command.safeParse(data);
      if (!result.success) return send(socket, { type: 'reject', reason: 'invalid' });
      try { handle(socket, req, result.data, (data as { requestId?: unknown }).requestId); }
      catch (err) {
        games.failed(err);
        send(socket, { type: 'reject', reason: 'save' });
      } finally { games.endRequest(); }
    });
    socket.on('close', () => {
      parked.delete(socket);
      if (!clients.delete(socket)) return;
      meet();
      publish();
    });
  });
  bench?.({ campaign: () => campaign, shelf: games.shelf, instead: games.instead,
    picture(hash) {
      const data = read.get(hash)?.data;
      return data == null ? undefined : String(data);
    } });
  return keys.gm;
}
