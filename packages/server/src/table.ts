import { adjustUsed } from '@garizs/dnd-core/resources';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isSheetOrigin, registerPlayerOrigin } from './player-origin.ts';
import type { WebSocket } from 'ws';
import {
  advanceInitiative, editInitiative, startInitiative,
} from '@vtt/shared/table/initiative.ts';
import { actionsOf, applyAction, reviseActions } from '@vtt/shared/table/actions.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { addRoll, PlayerRolls } from './dice.ts';
import { DisplayEvents, type DisplayEvent } from './display-events.ts';
import { publicPortraits } from '@vtt/shared/table/presentation.ts';
import { excludedCell } from '@vtt/shared/table/relief.ts';
import { rememberEdit, restoreEdit, type Undo } from './undo.ts';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import { applyHealth, deathSave, battle, combatFor } from './combat.ts';
import { activeWeapons, creatureAttack } from './combat-creatures.ts';
import { CombatUndo } from './combat-undo.ts';
import { coveredTargets } from '@vtt/shared/table/effect-path.ts';
import { openGames } from './campaigns.ts';
import { registerReadiness } from './readiness.ts';
import { applyMark, publicMarks } from '@vtt/shared/table/marks.ts';
import { applyGroup } from '@vtt/shared/table/groups.ts';
import { artFor, locationForGM, registerMaps, replaceMap, validGrid } from './maps.ts';
import {
  checkPendingMove, checkRoute, displayTrail, moveToken, playerMovement, resolveMove, type CompletedMove,
} from './opportunities.ts';
import { changeTerrain, draftCampaign, terrainFor } from './terrain.ts';
import { alignCall, callFor, canDelay, collect } from './collection.ts';
import { createLobby, type Join } from './lobby.ts';
import { admission, candidates, continueSeat, grantSeat, knownSeat, packSource, validLogin, validSource } from './saved-hero.ts';
import { createSignals } from './signals.ts';
import { clearLine } from '@vtt/shared/table/distance.ts';
import { sight } from './vision.ts';
import { changeHealth, startingHealth } from '@vtt/shared/table/health.ts';
import { enemyFor } from '@vtt/shared/table/reveal.ts';
import { srdDossier } from './srd/dossier.ts';
import { applySlots } from '@vtt/shared/table/slots.ts';
import { applySpell } from '@vtt/shared/table/casting.ts';
import { areaCells } from '@vtt/shared/table/areas.ts';
import type { Area, CastPosition, CastSnapshot } from '@vtt/shared/table/protocol.ts';
import { applyAct } from '@vtt/shared/table/abilities.ts';
import { buildTag, sameBuild, updateBuild } from '@vtt/shared/table/reconcile.ts';
import {
  activeTransfers, bindSheet, changePossessions, checkTransfer, finishSession, reflectExhaustion, resultFor, resumeEvening,
} from './session-results.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { fillFog, revealedCells, validateFog, visibleToken } from '@vtt/shared/table/fog.ts';
import { canPlace, contains, footprint, fullyVisible } from '@vtt/shared/table/footprint.ts';
import { deployment, resizeTemplate, setFigure } from './figures.ts';
import { defaultGrid, inBounds, command, maxAxis, maxHeroes, recoveryLifetime, type Command, type Token, type View, type Response } from '@vtt/shared/table/protocol.ts';

import {
  copyScene, createScene, currentScene, defeatedIds, reorderScene, spawnCell,
  startTurnOrEndCombat, syncParty, syncRoster, visibleIds,
  type Campaign, type Scene,
} from './locations.ts';

type Seat = { role: 'gm' | 'display' } | { role: 'play'; id: string };
const secret = () => randomBytes(24).toString('hex');
const send = (socket: WebSocket, msg: Response) => socket.send(JSON.stringify(msg));

// Only after GM approval and a full sameBuild check. The first enriched v1
// snapshot supplies missing references without changing the binding's receipt,
// scene figure, live counters or allocation of actions.
function completeLegacyCard(saved: HeroProfile, incoming: HeroProfile) {
  if (saved.passivePerception !== undefined || incoming.passivePerception === undefined) return;
  saved.passivePerception = incoming.passivePerception;
  if (incoming.size !== undefined) saved.size ??= incoming.size;
  if (incoming.darkvision !== undefined) saved.darkvision ??= incoming.darkvision;
}

// PHB 2014 pp. 191–192, 204–205 / DMG 2014 p. 250. Capture geometric
// overlap against the complete roster once per accepted operation. Fog is
// a label for the GM, never a filter. The GM determines spell-specific effects.
function castSnapshot(scene: Scene, caster: Token, area: Area, alternating = false): CastSnapshot {
  const grid = scene.grid ?? defaultGrid;
  const open = revealedCells(scene.fog, grid);
  const covered = new Set(areaCells(area, grid).map(c => c.y * grid.cols + c.x));
  function position(t: Token): CastPosition {
    return {
      id: t.id, name: t.name, x: t.x, y: t.y, figure: t.figure && { ...t.figure },
      hidden: t.hidden || undefined, fogged: !fullyVisible(t, grid, open) || undefined,
    };
  }
  const targets = scene.tokens.filter(t => footprint(t).some(c => covered.has(c.y * grid.cols + c.x)));
  return {
    caster: { ...position(caster), kind: caster.kind, color: caster.color },
    alternating, targets: targets.map(position),
  };
}

function projectFor(campaign: Campaign, scene: Scene, seat: Seat, invite: string | undefined, preview = false): View {
  // During preparation even a reconnecting device must receive no scene or new artwork.
  if (!preview && campaign.curtain && seat.role !== 'gm') {
    return { curtain: true, paused: true, tokens: [], map: null, turn: null };
  }
  // Opening on a handout must not also publish the map prepared behind it to phones.
  if (campaign.presentation && seat.role !== 'gm') {
    const show = seat.role === 'display' ? { presentation: campaign.presentation } : { paused: true };
    return { ...show, tokens: [], map: null, turn: null };
  }
  const grid = scene.grid ?? defaultGrid;
  const gm = seat.role === 'gm';
  const open = gm ? undefined : revealedCells(scene.fog, grid);
  const { visible, sightMask, brightMask } = sight(campaign, scene, seat);
  const tokens = gm ? scene.tokens.map(t => t.health?.current === 0 && campaign.sheets?.[t.id]
    ? { ...t, deathSaves: campaign.sheets[t.id]!.profile.deathSaves } : t) : scene.tokens.filter(t => visible.has(t.id)).map(t => ({
    ...(seat.role === 'play' && seat.id === t.id
      ? { movement: t.movement, actions: t.actions, health: t.health, healthRevision: t.healthRevision, slots: t.slots,
          deathSaves: t.deathSaves, deathRoll: t.deathRoll,
          inspiration: t.inspiration, inspirationRevision: t.inspirationRevision,
          fearSource: t.fearSource && visible.has(t.fearSource) ? t.fearSource : undefined }
      : {}),
    defeated: t.defeated,
    id: t.id, x: t.x, y: t.y, kind: t.kind, color: t.color,
    figure: t.figure?.emblem && (t.reveal?.name === false || t.reveal?.portrait === false)
      ? { ...t.figure, emblem: undefined } : t.figure,
    name: t.reveal?.name === false ? '???' : t.name,
    portrait: t.reveal?.portrait === false ? null : t.portrait,
    enemy: enemyFor(t),
  }));
  if (seat.role === 'play' && !visible.has(seat.id)) {
    return { fogged: true, paused: true, tokens: [], map: null, turn: null };
  }
  const queue = scene.initiative;
  const binding = seat.role === 'play' && campaign.sheets?.[seat.id];
  const own = seat.role === 'play' && binding ? scene.tokens.find(t => t.id === seat.id) : undefined;
  return {
    sheet: binding ? {
      build: binding.build ?? buildTag(binding.profile), level: binding.profile.level,
      characterId: binding.profile.characterId, revision: binding.revision, operation: binding.operation,
      transferId: binding.profile.transferId,
      xp: binding.profile.xp, money: binding.profile.money, inventory: binding.profile.inventory,
      exhaustion: binding.profile.inventory ? own?.movement?.conditions?.exhaustion ?? 0 : undefined,
      pact: binding.profile.pact, resources: binding.profile.resources, concentration: binding.profile.concentration,
      deathSaves: own?.health?.current === 0 ? binding.profile.deathSaves : undefined,
      turnSpells: own?.turnSpells, turnActs: own?.turnActs, raging: !!own?.raging,
    } : undefined,
    ...(seat.role === 'play' && campaign.opportunities !== false ? playerMovement(scene, seat.id, campaign) : {}),
    ...terrainFor(scene, gm),
    sightMask, brightMask,
    lighting: gm ? scene.lighting : undefined,
    lightingRevision: gm ? scene.lightingRevision ?? 0 : undefined,
    terrainRevision: gm ? scene.terrainRevision ?? 0 : undefined,
    alternating: campaign.alternating, strictness: campaign.strictness,
    tokens, map: open ? null : scene.map, grid: open && scene.map ? grid : scene.grid,
    locationId: scene.id, locationName: scene.name, blank: scene.blank,
    art: artFor(scene, gm),
    marks: gm ? scene.marks : publicMarks(scene.marks, grid, scene.fog),
    markRevision: gm ? scene.markRevision ?? 0 : undefined,
    fog: scene.fog, fogRevision: gm ? scene.fogRevision ?? 0 : undefined,
    mapRevision: seat.role === 'gm' ? scene.mapRevision ?? 0 : undefined,
    camera: seat.role === 'play' ? undefined : scene.camera,
    cameraRevision: gm ? scene.cameraRevision ?? 0 : undefined,
    rolls: gm ? campaign.rolls : undefined,
    // Clients determine hits from their own visible roster. No private target IDs on the wire.
    area: scene.area,
    areaRevision: seat.role === 'gm' ? scene.areaRevision ?? 0 : undefined,
    invite: seat.role !== 'play' ? invite : undefined,
    curtain: seat.role === 'gm' && campaign.curtain ? true : undefined,
    presentation: seat.role === 'gm' ? campaign.presentation : undefined,
    paused: !!campaign.presentation,
    initiativeCall: callFor(campaign, scene, seat),
    initiativeRevision: gm || (seat.role === 'play' && !queue) ? scene.revision : undefined,
    initiative: queue ? {
      canDelay: gm ? scene.id === campaign.activeId && !campaign.curtain && canDelay(scene) : undefined,
      order: gm ? queue.order : queue.order.filter(id => visible.has(id)), round: queue.round, revision: scene.revision,
      scores: seat.role === 'gm' ? queue.scores : undefined,
    } : undefined,
    turn: tokens.some(t => t.id === scene.turn) ? scene.turn : null,
    self: seat.role === 'play' ? seat.id : undefined,
  };
}

/** One active campaign per host. The catalogue is private to the master. */
export function registerTable(app: FastifyInstance, file: string,
  origin: string | (() => string | NonNullable<View['addresses']>),
  redeemDesktop?: (ticket: string, req: FastifyRequest) => boolean) {
  registerPlayerOrigin(app);
  // Invitation routing is local to this host. Never store an adapter in a
  // campaign, accept an arbitrary URL, or modify the bound server sockets.
  let selectedOrigin: string | undefined;
  function invitation() {
    const options = typeof origin === 'function' ? origin() : origin;
    if (typeof options === 'string') return { base: options };
    if (options.length === 0) throw Error('Нет адреса для подключения.');
    const selected = options.find(a => a.origin === selectedOrigin) ?? options[0]!;
    return { base: selected.origin, addresses: options.length > 1 ? options : undefined };
  }
  const gmKey = secret();
  const games = openGames(app, file, gmKey);
  let campaign = games.initial;
  let { db, save, read, insert, maps } = games.active;
  registerReadiness(app, () => ({ db, campaign }), gmKey);
  let undo: Undo | undefined;
  let combatUndo: CombatUndo | undefined;
  function image(data: string | null | undefined) {
    if (!data) return null;
    const hash = createHash('sha256').update(data).digest('hex');
    insert.run(hash, data);
    return hash;
  }

  function addPlayer(draft: Campaign, next: Scene, cmd: Join, id: string) {
    if (next.tokens.filter(t => t.kind === 'hero').length >= maxHeroes) return 'full';
    const at = spawnCell(next);
    if (!at) return 'full';
    const profile = cmd.profile;
    if (profile) {
      if (cmd.speed !== profile.speed || cmd.name !== profile.name) return 'invalid';
      // A character ID is not an access credential. Replacing the existing
      // owner requires the GM's explicit transfer to a volunteering device.
      if (Object.values(draft.sheets ?? {}).some(s => s.profile.characterId === profile.characterId)) return 'duplicateHero';
    }
    next.tokens.push({
      id, kind: 'hero', ...(profile ? bindSheet(draft, id, profile) : { movement: { speed: cmd.speed, spent: 0 } }),
      ...at, name: cmd.name, color: cmd.color,
      ...((profile?.size === 'small' || cmd.emblem) && {
        figure: { size: profile?.size ?? 'medium', side: 'party', facing: 0, emblem: cmd.emblem },
      }),
      portrait: image(cmd.portrait),
    });
  }

  let displayKey = secret();
  registerMaps(app, () => maps, () => campaign, gmKey, () => displayKey, hash => String(read.get(hash)!.data), games.reliefLibrary);
  let code = String(randomInt(10000)).padStart(4, '0');
  // Only the GM drags figures. Phones preview locally, then confirm a move.
  // Keep the reservation on its owning connection, never in SQLite or public views.
  type Drag = { scene: string; hero: string; until: number };
  const clients = new Map<WebSocket, {
    seat: Seat; sent: Set<string>; previous?: string; drag?: Drag; events?: DisplayEvents;
    lastReport?: CombatEvent; lastPreview?: CombatEvent; rolls?: PlayerRolls;
  }>();
  const attempts = new Map<string, { since: number; count: number }>();
  const lobby = createLobby(send);
  // Browser storage is origin-scoped. Check the issuing address on the
  // server as well, including when a browser profile was copied elsewhere.
  const addresses = new WeakMap<WebSocket, string>();
  const scope = (socket: WebSocket) => games.view(campaign).campaign.id + '\0' + (addresses.get(socket) ?? invitation().base);
  const signals = createSignals(publish);
  app.addHook('onClose', async () => signals.reset());
  // A guest can volunteer its own socket. Only the GM can assign a hero to it.
  // No room code, roster or personal data is disclosed to this guest.
  const recoveries = new Map<WebSocket, { pin: string; expires: number; profile?: HeroProfile }>();
  games.register(() => campaign, (game, next, switched) => {
    campaign = next;
    undo = undefined;
    combatUndo = undefined;
    if (switched) {
      signals.reset();
      ({ db, save, read, insert, maps } = game);
      displayKey = secret();
      const old = code;
      do { code = String(randomInt(10000)).padStart(4, '0'); } while (old === code);
      lobby.clear('code');
      recoveries.clear();
      attempts.clear();
      for (const [socket, client] of clients) {
        if (client.seat.role === 'gm') {
          client.sent.clear();
          delete client.drag;
          continue;
        }
        clients.delete(socket);
        if (socket.readyState === 1) send(socket, { type: 'reject', reason: 'login' });
      }
    }
    publish();
  });

  function recoveryTarget(pin: string) {
    for (const [socket, ticket] of recoveries) {
      if (ticket.expires <= Date.now() || socket.readyState !== 1) recoveries.delete(socket);
      else if (ticket.pin === pin) return socket;
    }
    return undefined;
  }

  function publish(trail?: View['trail'], event?: DisplayEvent, outcome?: CombatEvent) {
    lobby.refresh(campaign);
    const signal = signals.current(campaign);
    function showSignal(view: View) {
      if (signal && view.locationId === campaign.activeId
          && (!signal.from || view.tokens.some(t => t.id === signal.from))
          && clearLine(signal.points, view.grid ?? defaultGrid, view.sightMask ?? view.fog)) view.signal = signal;
    }
    const seats = [...clients.values()].map(c => c.seat);
    const { base, addresses } = invitation();
    const invite = campaign.open && !campaign.presentation ? base + '/j/' + code : undefined;
    const online = new Set(seats.flatMap(s => s.role === 'play' ? [s.id] : []));
    function publicRoster(frame: View) {
      if (frame.invite && !frame.paused) frame.online = frame.tokens
        .filter(t => t.kind === 'hero' && online.has(t.id)).map(t => t.id);
    }
    for (const [socket, client] of clients) {
      const { seat, sent } = client;
      const scene = currentScene(campaign, seat.role === 'gm');
      if (socket.readyState !== 1) continue;
      if (seat.role === 'play' && !scene.tokens.some(t => t.id === seat.id)) {
        clients.delete(socket);
        send(socket, { type: 'reject', reason: 'login' });
        continue;
      }
      const view = projectFor(campaign, scene, seat, invite);
      // Outside projectFor so even a paused owner can collect their file.
      if (seat.role === 'play') {
        (client.rolls ??= new PlayerRolls()).project(view, campaign.rolls, event?.kind === 'roll' ? event.roll : undefined);
        view.sessionResult = resultFor(campaign, seat.id);
        if (view.sessionResult || campaign.sheets?.[seat.id]?.closed) view.sessionFinished = true;
      }
      if (seat.role === 'display') publicRoster(view);
      showSignal(view);
      if (seat.role === 'gm') {
        Object.assign(view, games.view(campaign));
        // Render the exact same public projection the display will get after reopening.
        view.preview = projectFor(campaign, scene, { role: 'display' }, invite, true);
        publicRoster(view.preview);
        showSignal(view.preview);
        if (scene.initiative) {
          view.heroSight = {};
          for (const { kind, id } of scene.tokens) {
            if (kind !== 'hero') continue;
            const { visible, sightMask, brightMask } = sight(campaign, scene, { role: 'play', id });
            view.heroSight[id] = [...visible];
            if (sightMask || brightMask) (view.heroMasks ??= {})[id] = { sightMask, brightMask };
          }
        }
        view.locations = campaign.scenes.map(locationForGM);
        view.activeId = campaign.activeId;
        view.casts = scene.casts;
        view.undo = undo?.ticket;
        if (scene.turn && scene.id === campaign.activeId && !campaign.curtain && !campaign.presentation) {
          const actor = scene.tokens.find(t => t.id === scene.turn);
          if (actor?.kind === 'mob') view.activeWeapons = activeWeapons(actor);
        }
        if (combatUndo?.available(campaign)) view.combatUndo = combatUndo.event.id;
        view.opportunities = campaign.opportunities !== false;
        view.terrainSource = !!scene.asset && maps.hasGeometry(scene.asset);
        if (scene.pendingMove) {
          const { request, id, at, cost, exits, waypoints } = scene.pendingMove;
          view.pendingMove = { request, id, at, cost, exits, waypoints };
        }
        const active = currentScene(campaign);
        if (active !== scene && !campaign.curtain && !campaign.presentation) {
          view.live = projectFor(campaign, active, { role: 'display' }, invite);
          publicRoster(view.live);
          showSignal(view.live);
        }
        view.awaitingLocation = active !== scene && active.pendingMove
          ? active.id : campaign.scenes.find(s => s !== scene && s.pendingMove)?.id;
        view.soundtrack = campaign.soundtrack;
        view.lobby = lobby.view(campaign);
        view.activeTransfers = activeTransfers(campaign).length || undefined;
        view.sessionResults = campaign.sessionResults;
        view.displayKey = displayKey;
        view.playUrl = base + '/play';
        view.addresses = addresses;
        const owned = new Set(Object.values(campaign.owners));
        view.gmHeroes = scene.tokens.filter(t => t.kind === 'hero' && !owned.has(t.id)).map(t => t.id);
        for (const token of scene.tokens) {
          const profile = token.kind === 'hero' && campaign.sheets?.[token.id]?.profile;
          if (!profile) continue;
          // Never attach the binding to the token, its public preview or the TV.
          const { level, ac, initiative, size, passivePerception, darkvision } = profile;
          view.heroCards ??= {};
          view.heroCards[token.id] = { level, ac, initiative, size, passivePerception, darkvision };
          const binding = campaign.sheets![token.id]!;
          if (profile.money && !binding.closed && !resultFor(campaign, token.id)) {
            Object.assign(view.heroCards[token.id]!, { xp: profile.xp, money: profile.money, revision: binding.revision });
          }
        }
        view.displays = seats.filter(s => s.role === 'display').length;
        view.online = [...new Set(seats.flatMap(s => s.role === 'play' && scene.tokens.some(t => t.id === s.id) ? [s.id] : []))];
      }
      const display = seat.role === 'display' ? view : seat.role === 'gm' ? view.live ?? view.preview : undefined;
      let newImpact = false;
      if (display?.locationId === campaign.activeId && !campaign.curtain && !campaign.presentation) {
        if (client.events?.scene !== campaign.activeId) client.events = new DisplayEvents(campaign.activeId);
        newImpact = client.events.project(display, event, undo?.ticket.id);
      } else delete client.events;
      // Neither an expired impact nor an old trail may cause a public
      // frame on the next private edit. Only compare stable projections.
      const snapshot = JSON.stringify({ type: 'view', view } satisfies Response);
      const showTrail = trail && display?.locationId === campaign.activeId
        && display.tokens.some(t => t.id === trail.token);
      // Only receivers of the original event get a correction. Never promote
      // an invisible target into a public result when the scene is rewound.
      if (outcome && !outcome.undone) {
        view.outcome = combatFor(outcome, seat, view);
        client.lastReport = view.outcome;
      } else if (outcome && client.lastReport?.id === outcome.id) {
        view.outcome = combatFor({ ...client.lastReport, undone: true }, seat, view);
        delete client.lastReport;
      } else if (client.lastReport) {
        // Losing sight permanently prunes an earlier result on this socket.
        client.lastReport = combatFor(client.lastReport, seat, view);
      }
      if (seat.role === 'gm' && display && display.locationId === campaign.activeId && view.outcome
          && !campaign.curtain && !campaign.presentation) {
        if (!view.outcome.undone) {
          display.outcome = combatFor(view.outcome, { role: 'display' }, display);
          client.lastPreview = display.outcome;
        } else if (client.lastPreview?.id === view.outcome.id) {
          display.outcome = combatFor({ ...client.lastPreview, undone: true }, { role: 'display' }, display);
          delete client.lastPreview;
        }
      } else if (client.lastPreview) {
        client.lastPreview = display && combatFor(client.lastPreview, { role: 'display' }, display);
      }
      if (client.previous === snapshot && !showTrail && !newImpact && !view.outcome) continue;
      client.previous = snapshot;
      // Only transfer artwork referenced by this seat's projection, once per connection.
      const extra = view.live ? [view.live.map, ...view.live.tokens.map(t => t.portrait)] : [];
      for (const hash of [view.presentation?.image, view.map, ...view.tokens.map(t => t.portrait), ...extra]) {
        if (!hash || sent.has(hash)) continue;
        send(socket, { type: 'image', hash, data: String(read.get(hash)!.data) });
        sent.add(hash);
      }
      if (display && (showTrail || client.events?.impacts.size)) {
        if (showTrail) display.trail = trail;
        if (client.events?.impacts.size) display.impacts = [...client.events.impacts.values()];
        send(socket, { type: 'view', view });
      } else if (view.outcome) send(socket, { type: 'view', view });
      else socket.send(snapshot);
    }
  }

  function handle(socket: WebSocket, req: FastifyRequest, cmd: Command, requestId: unknown) {
    const ip = req.ip;
    const reject = (reason: Extract<Response, { type: 'reject' }>['reason']) =>
      send(socket, { type: 'reject', reason });
    let seat = clients.get(socket)?.seat;
    if (seat && seat.role !== 'display') {
      const replay = games.replay(seat.role === 'play' ? seat.id : 'gm', requestId, cmd);
      if (replay === 'duplicate') return send(socket, { type: 'ack' });
      if (replay === 'invalid') return reject('invalid');
    }
    if (seat?.role === 'play' && (resultFor(campaign, seat.id) || campaign.sheets?.[seat.id]?.closed)) return reject('access');
    if (cmd.type === 'withdraw') {
      if (!lobby.remove(socket)) return reject('access');
      send(socket, { type: 'ack' });
      return publish();
    }
    if (cmd.type === 'chooseHero') {
      const reason = lobby.choose(campaign, socket, cmd.hero);
      if (reason) {
        lobby.remove(socket);
        reject(reason);
      }
      return publish();
    }
    if (lobby.has(socket)) return reject('access');
    if (cmd.type === 'recover' || cmd.type === 'cancelRecovery') {
      if (seat) return reject('access');
      if (cmd.type === 'cancelRecovery') {
        recoveries.delete(socket);
        return send(socket, { type: 'ack' });
      }
      let pin: string;
      do { pin = String(randomInt(1_000_000)).padStart(6, '0'); } while (recoveryTarget(pin));
      recoveries.set(socket, { pin, expires: Date.now() + recoveryLifetime, profile: cmd.profile });
      return send(socket, { type: 'ack', pin });
    }
    const scene = currentScene(campaign, seat?.role === 'gm');
    if (cmd.type === 'selectAddress') {
      if (seat?.role !== 'gm') return reject('access');
      if (!invitation().addresses?.some(a => a.origin === cmd.origin)) return reject('invalid');
      selectedOrigin = cmd.origin;
      send(socket, { type: 'ack' });
      return publish();
    }
    if (cmd.type === 'drag') {
      const owner = clients.get(socket);
      if (owner?.seat.role !== 'gm') return reject('access');
      // Like a cancelled gesture, a late pointer event in a former scene is a no-op.
      if (cmd.id === null) {
        if (owner.drag?.scene === cmd.context) delete owner.drag;
      } else if (cmd.context === scene.id && scene.id === campaign.activeId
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
      if (from && !scene.tokens.some(t => t.id === from && visibleToken(scene.fog, board, t))) return reject('paused');
      const reason = signals.point(scene, cmd.points, from);
      if (reason) return reject(reason);
      send(socket, { type: 'ack' });
      return publish();
    }
    if (cmd.type === 'undo') {
      if (seat?.role !== 'gm') return reject('access');
      const last = undo?.ticket.id === cmd.id ? undo : undefined;
      const strike = combatUndo?.event.id === cmd.id ? combatUndo : undefined;
      const restored = last ? restoreEdit(campaign, last) : strike?.restore(campaign);
      if (!restored) return reject('stale');
      const report = last?.outcome ?? strike?.event;
      const cancelled = report && { ...report, undone: true };
      save.run(cmd.type, JSON.stringify(restored));
      campaign = restored;
      undo = undefined;
      if (cancelled) combatUndo = undefined;
      send(socket, { type: 'ack' });
      return publish(undefined, { kind: 'undo', ticket: cmd.id, id: randomUUID(), expiresAt: Date.now() + 2400 }, cancelled);
    }
    if (cmd.type === 'decide' && !cmd.accept) {
      if (seat?.role !== 'gm') return reject('access');
      const item = lobby.find(cmd.request);
      if (!item) return reject('stale');
      lobby.deny(item[0], 'access');
      send(socket, { type: 'ack' });
      return publish();
    }
    const draft = draftCampaign(campaign);
    const next = currentScene(draft, seat?.role === 'gm');
    let trail: View['trail'];
    let event: DisplayEvent | undefined;
    let outcome: CombatEvent | undefined;
    const moved = (move: CompletedMove) => { trail = displayTrail(campaign, scene, move); };
    let key: string | undefined;
    let id: string | undefined;
    let transfer: { target: WebSocket; id: string; key: string; returning?: boolean } | undefined;

    if (cmd.type === 'login') {
      if (seat) return reject('access');
      const owner = campaign.owners[cmd.key];
      if (isSheetOrigin(req) && !owner) return reject('login');
      if (cmd.key === gmKey) seat = { role: 'gm' };
      else if (redeemDesktop?.(cmd.key, req)) {
        seat = { role: 'gm' };
        key = gmKey;
      }
      else if (cmd.key === displayKey) seat = { role: 'display' };
      else if (owner && validLogin(campaign.sheets?.[owner], cmd.key, scope(socket))) seat = { role: 'play', id: owner };
      else return reject('login');
    } else if (cmd.type === 'join' || cmd.type === 'returnHero') {
      if (seat) return reject('access');
      if (campaign.presentation || campaign.curtain) return reject('paused');
      let attempt = attempts.get(ip);
      if (!attempt || Date.now() - attempt.since > 60000) {
        attempt = { since: Date.now(), count: 0 };
        attempts.set(ip, attempt);
      }
      if (attempt.count >= 10 || !campaign.open || cmd.code !== code) {
        attempt.count++;
        return reject('code');
      }
      if (cmd.type === 'join') {
        if (cmd.profile && (cmd.speed !== cmd.profile.speed || cmd.name !== cmd.profile.name)) return reject('invalid');
        if (cmd.source && (!cmd.profile?.inventory || !validSource(cmd.source.character, cmd.profile.characterId))) return reject('invalid');
      }
      const restored = cmd.type === 'returnHero' && knownSeat(campaign, cmd, scope(socket));
      if (restored && cmd.type === 'returnHero') {
        continueSeat(draft, restored, cmd.nickname);
        transfer = { target: socket, id: restored, key: secret(), returning: true };
        grantSeat(draft, restored, transfer.key, scope(socket));
        seat = { role: 'play', id: restored };
      } else if (cmd.type === 'returnHero' || campaign.moderated || cmd.profile?.transferId || cmd.source) {
        const reason = lobby.request(campaign, socket, cmd);
        if (reason) return reject(reason);
        recoveries.delete(socket);
        return publish();
      } else {
        id = randomUUID();
        const reason = addPlayer(draft, next, cmd, id);
        if (reason) return reject(reason);
        key = secret();
        draft.owners[key] = id;
        seat = { role: 'play', id };
      }
    } else {
      if (!seat || seat.role === 'display') return reject('access');
      if (seat.role === 'play') {
        if (campaign.curtain) return reject('paused');
        const heroId = seat.id;
        const hero = scene.tokens.find(t => t.id === heroId);
        if (!hero || !visibleToken(scene.fog, board, hero)) return reject('paused');
        if (cmd.type !== 'roll') {
          if (cmd.type !== 'move' && cmd.type !== 'edit' && cmd.type !== 'advance' && cmd.type !== 'health'
              && cmd.type !== 'action' && cmd.type !== 'cancelMove' && cmd.type !== 'slots' && cmd.type !== 'cast'
              && cmd.type !== 'act' && cmd.type !== 'adjust' && cmd.type !== 'updateProfile' && cmd.type !== 'inspiration'
              && cmd.type !== 'initiativeRoll' && cmd.type !== 'inventory') return reject('access');
          if (cmd.id !== seat.id) return reject('access');
        }
        if (cmd.type === 'move' && scene.turn && scene.turn !== seat.id) return reject('access');
      }
      if (campaign.presentation && !['present', 'curtain', 'transfer', 'finishSession'].includes(cmd.type)) return reject('paused');
      if ('at' in cmd && !inBounds(cmd.at, board)) return reject('invalid');
      if (cmd.type === 'move' && !inBounds(cmd.from, board)) return reject('invalid');
      const template = cmd.type === 'area' || cmd.type === 'cast' ? cmd.area
        : cmd.type === 'act' ? cmd.abilityAim?.area : undefined;
      if (template && (template.origin.x > cols || template.origin.y > rows)) return reject('invalid');
      if (next.pendingMove && (cmd.type === 'turn'
          || (cmd.type === 'action' && cmd.id === next.pendingMove.id))) return reject('pending');
      if (next.initiativeCall && (cmd.type === 'turn' || (cmd.type === 'add' && cmd.start))) return reject('pending');
      if (cmd.type === 'collectInitiative' || cmd.type === 'initiativeRoll' || cmd.type === 'finishInitiative' || cmd.type === 'delay') {
        const reason = collect(draft, next, seat, cmd);
        if (reason) return reject(reason);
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
      } else if (cmd.type === 'resolveCast') {
        if (!cmd.context) return reject('sceneChanged');
        const notice = next.casts?.find(c => c.operation === cmd.operation);
        if (!notice) return reject('stale');
        if (cmd.show) {
          if (!notice.area || cmd.revision !== (next.areaRevision ?? 0)) return reject('stale');
          // Publish just the template, never the private snapshot or notice.
          next.area = notice.area;
          next.areaRevision = cmd.revision + 1;
        }
        next.casts = next.casts!.filter(c => c !== notice);
      } else if (cmd.type === 'terrain') {
        const reason = changeTerrain(draft, next, maps, cmd);
        if (reason) return reject(reason);
      } else if (cmd.type === 'lighting') {
        if (!cmd.context) return reject('sceneChanged');
        if (cmd.revision !== (next.lightingRevision ?? 0)) return reject('stale');
        if (next.pendingMove) return reject('pending');
        if (cmd.lighting.sources.some(source => !inBounds(source.at, board)) ||
            Object.keys(cmd.lighting.darkvision).some(id => !next.tokens.some(t => t.id === id && t.kind === 'hero'))) {
          return reject('invalid');
        }
        next.lighting = cmd.lighting;
        next.lightingRevision = cmd.revision + 1;
      } else if (cmd.type === 'mark') {
        if (!cmd.context) return reject('sceneChanged');
        if (next.pendingMove) return reject('pending');
        if (cmd.mapRevision !== (next.mapRevision ?? 0) || cmd.revision !== (next.markRevision ?? 0)) return reject('stale');
        const updated = applyMark(next.marks, cmd.change, board);
        if (!updated) return reject('invalid');
        next.marks = updated;
        next.markRevision = cmd.revision + 1;
      } else if (cmd.type === 'group') {
        if (!cmd.context) return reject('sceneChanged');
        if (next.pendingMove) return reject('pending');
        const updated = applyGroup(next.tokens, cmd);
        if (typeof updated === 'string') return reject(updated);
        next.tokens = updated;
      } else if (cmd.type === 'fog') {
        if (!cmd.context) return reject('sceneChanged');
        if (next.pendingMove) return reject('pending');
        if (cmd.revision !== (next.fogRevision ?? 0) || cmd.mapRevision !== (next.mapRevision ?? 0)) return reject('stale');
        if (cmd.mask !== null && !validateFog(cmd.mask, board)) return reject('invalid');
        const mask = cmd.mask?.toLowerCase();
        next.fog = mask === fillFog(board, true) ? undefined : mask;
        next.fogRevision = cmd.revision + 1;
      } else if (cmd.type === 'area') {
        if (!cmd.context) return reject('sceneChanged');
        if (cmd.revision !== (next.areaRevision ?? 0)) return reject('stale');
        next.area = cmd.area ?? undefined;
        next.areaRevision = cmd.revision + 1;
      } else if (cmd.type === 'opportunities') {
        if (draft.scenes.some(s => s.pendingMove)) return reject('pending');
        draft.opportunities = cmd.enabled;
      } else if (cmd.type === 'resolveMove' || cmd.type === 'cancelMove') {
        const reason = resolveMove(next, cmd, draft, moved);
        if (reason) return reject(reason);
      } else if (cmd.type === 'copyScene') {
        id = copyScene(draft, cmd.id);
        if (!id) return reject('sceneChanged');
      } else if (cmd.type === 'reorderScene') {
        if (!reorderScene(draft, cmd.before, cmd.after)) return reject('stale');
      } else if (cmd.type === 'createScene' || cmd.type === 'updateScene') {
        const target = cmd.type === 'updateScene' ? draft.scenes.find(s => s.id === cmd.id) : undefined;
        if (cmd.type === 'updateScene' && !target) return reject('sceneChanged');
        if (draft.scenes.some(s => s !== target && s.name.toLowerCase() === cmd.name.toLowerCase())) return reject('duplicateScene');
        const calibration = cmd.calibration;
        if (calibration) {
          if (target && (target.id !== scene.id || cmd.context !== target.id)) return reject('sceneChanged');
          if (calibration.revision !== (target?.mapRevision ?? 0)) return reject('stale');
          if (!validGrid(maps, calibration.asset, calibration.grid)) return reject('invalid');
        }
        if (target) {
          target.name = cmd.name;
          target.music = cmd.music;
          if (cmd.map) {
            const reason = replaceMap(target, image(cmd.map));
            if (reason) return reject(reason);
          }
        } else {
          id = randomUUID();
          const info = { id, name: cmd.name, music: cmd.music };
          const preset = calibration && games.reliefLibrary.load(maps.libraryKey(calibration.asset), calibration.grid);
          if (!createScene(draft, info, image(cmd.map), calibration?.grid, preset && { walls: [], relief: preset.relief })) {
            return reject('fit');
          }
        }
        if (calibration) {
          // The new scene is selected in the draft only. A failed calibration
          // must not commit the name, soundtrack, party positions or selection.
          const reason = replaceMap(currentScene(draft, true), null, calibration.grid, calibration.asset, maps, games.reliefLibrary);
          if (reason) return reject(reason);
        }
      } else if (cmd.type === 'selectScene' || cmd.type === 'showScene' || cmd.type === 'deleteScene') {
        if (!draft.scenes.some(s => s.id === cmd.id)) return reject('sceneChanged');
        if (cmd.type === 'deleteScene') {
          if (cmd.id === draft.activeId) return reject('access');
          draft.scenes = draft.scenes.filter(s => s.id !== cmd.id);
          if (draft.selectedId === cmd.id) draft.selectedId = draft.activeId;
        } else {
          draft.selectedId = cmd.id;
          if (cmd.type === 'showScene') draft.activeId = cmd.id;
        }
      } else if (cmd.type === 'startSession') {
        draft.open = true;
        draft.moderated = true;
      } else if (cmd.type === 'finishSession') {
        const reason = finishSession(draft);
        if (reason) return reject(reason);
      } else if (cmd.type === 'decide') {
        if (scene.id !== draft.activeId) return reject('party');
        const item = lobby.find(cmd.request);
        if (!item || !draft.open || draft.curtain) return reject('stale');
        const [target, { join, hero, recovery, nextSession, candidates: matches, borrow }] = item;
        function changedSheet(reason: 'differentBuild' | 'stale' | 'duplicateHero') {
          // Tell the applicant the request ended without disclosing the current build or owner.
          lobby.deny(target, 'stale');
          reject(reason);
          publish();
        }
        if (!draft.moderated && !join.profile?.transferId && !join.source && !matches) return reject('stale');
        if (cmd.hero && !matches) return reject('stale');
        const conflict = join.profile && checkTransfer(draft, join.profile);
        if (conflict) return changedSheet(conflict);
        const selected = cmd.hero ?? hero ?? randomUUID();
        if (matches) {
          const requested = matches.find(row => row.id === selected);
          if (!requested || !candidates(draft, join.name, borrow).some(row =>
            row.id === selected && row.characterId === requested.characterId)) return reject('stale');
          continueSeat(draft, selected, join.name);
        } else if (!hero) {
          const reason = addPlayer(draft, next, join, selected);
          if (reason) return reject(reason);
          syncRoster(next);
          if (!syncParty(draft, next)) return reject('full');
        } else if (recovery) {
          // Never overwrite current combat values with a phone's earlier snapshot.
          const binding = draft.sheets?.[hero];
          if (!join.profile || !binding || binding.profile.characterId !== join.profile.characterId) return changedSheet('differentBuild');
          if (nextSession) {
            const reason = resumeEvening(draft, hero, join.profile);
            if (reason) return reason === 'full' ? reject(reason) : changedSheet(reason);
          } else {
            if (!sameBuild(binding.profile, join.profile) || resultFor(draft, hero)) return changedSheet('differentBuild');
            completeLegacyCard(binding.profile, join.profile);
            if (join.profile.transferId) binding.profile.transferId = join.profile.transferId;
            if (!binding.profile.inventory && join.profile.inventory) {
              binding.profile.inventory = join.profile.inventory;
              binding.profile.money = join.profile.money;
              binding.profile.xp = join.profile.xp;
            }
          }
        } else if (join.profile || draft.sheets?.[hero] || Object.values(draft.owners).includes(hero)
            || !next.tokens.some(t => t.id === hero && t.kind === 'hero')) return reject('stale');
        if (join.source) {
          const binding = draft.sheets![selected]!;
          if (!binding.saved || nextSession) binding.saved = {
            ...join.source, character: packSource(join.source.character),
          };
        }
        transfer = { target, id: selected, key: secret(), returning: !!matches };
        grantSeat(draft, selected, transfer.key, scope(target));
      } else if (cmd.type === 'revoke' || cmd.type === 'reseat') {
        const keys = Object.keys(draft.owners).filter(k => draft.owners[k] === cmd.id);
        const binding = draft.sheets?.[cmd.id];
        if (!keys.length && !binding?.access) return reject('stale');
        if (cmd.type === 'revoke') {
          for (const k of keys) delete draft.owners[k];
          if (binding) delete binding.access;
        } else {
          if (scene.id !== draft.activeId) return reject('party');
          if (draft.sheets?.[cmd.id] || draft.sheets?.[cmd.hero] || Object.values(draft.owners).includes(cmd.hero)
              || !next.tokens.some(t => t.id === cmd.hero && t.kind === 'hero')
              || ![...clients.values()].some(c => c.seat.role === 'play' && c.seat.id === cmd.id)) return reject('access');
          for (const k of keys) draft.owners[k] = cmd.hero;
        }
      } else if (cmd.type === 'transfer') {
        if (!next.tokens.some(t => t.id === cmd.id && t.kind === 'hero')) return reject('access');
        const target = recoveryTarget(cmd.pin);
        if (!target) return reject('pin');
        const mismatch = () => {
          // The GM may simply have selected the wrong miniature. Keep the PIN
          // usable for that phone without disclosing anything about this seat.
          send(target, { type: 'reject', reason: 'access' });
          reject('differentBuild');
        };
        const profile = recoveries.get(target)?.profile;
        const saved = draft.sheets?.[cmd.id]?.profile;
        if (draft.sheets?.[cmd.id]?.saved && (!profile || saved?.characterId !== profile.characterId
            || draft.sheets[cmd.id]!.closed)) return mismatch();
        if (saved?.transferId || profile?.transferId) {
          // A six-digit recovery PIN cannot change which handoff owns the receipt.
          if (!saved || !profile || saved.characterId !== profile.characterId
              || saved.transferId !== profile.transferId || resultFor(draft, cmd.id)) return mismatch();
        }
        if (profile) {
          // The imported file has its own local ID. Rebind only after explicit GM approval.
          // Never copy counts or turn state from the guest's potentially outdated file.
          const existing = draft.sheets?.[cmd.id];
          if (!existing || !sameBuild(existing.profile, profile)) return mismatch();
          if (Object.entries(draft.sheets!).some(([id, s]) => id !== cmd.id &&
              s.profile.characterId === profile.characterId)) return reject('duplicateHero');
          completeLegacyCard(existing.profile, profile);
          existing.profile.characterId = profile.characterId;
          existing.revision++;
        }
        transfer = { target, id: cmd.id, key: secret() };
        grantSeat(draft, cmd.id, transfer.key, scope(target));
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
      } else if (cmd.type === 'advance') {
        // Reject non-active seats identically whether or not a private request exists.
        if (!next.turn || !next.initiative || cmd.id !== next.turn || cmd.revision !== next.revision) return reject('stale');
        if (next.pendingMove) return reject('pending');
        Object.assign(next, advanceInitiative(next.initiative, next.turn, defeatedIds(next)));
        next.revision++;
        startTurnOrEndCombat(next);
      } else if (cmd.type === 'initiative') {
        if (!next.initiative || cmd.revision !== next.revision) return reject('stale');
        const edited = editInitiative(next.initiative, cmd.order, cmd.scores);
        if (!edited) return reject('invalid');
        next.initiative = edited;
        next.revision++;
      } else if (cmd.type === 'invite') draft.open = cmd.open;
      else if (cmd.type === 'map') {
        const reason = replaceMap(next, image(cmd.image));
        if (reason) return reject(reason);
      } else if (cmd.type === 'calibrate') {
        if (!cmd.context) return reject('sceneChanged');
        if ((next.mapRevision ?? 0) !== cmd.revision) return reject('stale');
        if (!validGrid(maps, cmd.asset, cmd.grid)) return reject('invalid');
        const reason = replaceMap(next, null, cmd.grid, cmd.asset, maps, games.reliefLibrary);
        if (reason) return reject(reason);
      } else if (cmd.type === 'turn') {
        // A delayed handoff to someone who's already started must not restart their turn.
        const revision = next.initiative ? next.revision : null;
        if (cmd.revision !== undefined && cmd.revision !== revision) return reject('stale');
        if (cmd.remove) {
          if (!cmd.context) return reject('sceneChanged');
          if (cmd.id || !next.initiative) return reject('access');
          if (cmd.revision === undefined) return reject('stale');
          const remove = new Set(cmd.remove);
          if (remove.size !== cmd.remove.length) return reject('invalid');
          const mobs = next.tokens.filter(t => t.kind === 'mob' && remove.has(t.id));
          if (mobs.length !== remove.size) return reject('access');
          next.tokens = next.tokens.filter(t => !remove.has(t.id));
        }
        const active = next.tokens.find(t => t.id === cmd.id && !t.hidden && !t.defeated);
        if (cmd.id && !active) return reject('access');
        next.turn = cmd.id;
        if (!cmd.id) next.initiative = null;
        else next.initiative ??= startInitiative(visibleIds(next), cmd.id);
        next.revision++;
        // Selecting the current participant here is the GM's explicit “Новый ход”.
        startTurnOrEndCombat(next, true);
      } else if (cmd.type === 'addHero') {
        if (scene.id !== campaign.activeId) return reject('party');
        if (excludedCell(next.terrain?.relief, cmd.at)) return reject('blocked');
        if (next.tokens.filter(t => t.kind === 'hero').length >= maxHeroes) return reject('full');
        if (next.tokens.some(t => contains(t, cmd.at))) return reject('occupied');
        id = randomUUID();
        next.tokens.push({
          id, kind: 'hero', ...cmd.at, name: cmd.name, color: cmd.color, portrait: image(cmd.portrait),
          movement: { speed: cmd.speed, spent: 0 }, reach: cmd.reach,
        });
      } else if (cmd.type === 'add') {
        const { name, color, hidden, hp, ac, note, speed, count = 1 } = cmd;
        if (cmd.start && (hidden || next.turn)) return reject('access');
        if (next.tokens.length + count > maxAxis ** 2) return reject('full');
        const figure = cmd.creature ? {
          emblem: cmd.figure?.emblem, side: cmd.figure?.side ?? 'enemy' as const, facing: cmd.figure?.facing ?? 0, size: cmd.creature.size,
          space: cmd.creature.size === 'gargantuan' ? cmd.figure?.space : undefined,
        } : cmd.figure;
        const seed: Token = {
          id: randomUUID(), kind: 'mob', ...cmd.at, name, color, hidden, figure, portrait: null,
        };
        const places = deployment(next, seed, count, draft.strictness !== 'off');
        if (typeof places === 'string') return reject(places);
        const portrait = image(cmd.portrait);
        for (let i = 0; i < count; i++) {
          const newId = i === 0 ? seed.id : randomUUID();
          id ??= newId;
          const label = count > 1 ? name.slice(0, 29) + ' ' + (i + 1) : name;
          next.tokens.push({
            id: newId, kind: 'mob', ...places[i]!, name: label, color, figure,
            movement: { speed, spent: 0 }, reach: cmd.reach, hidden, health: startingHealth(hp),
            stats: { ac, note, creature: cmd.creature }, portrait,
            reveal: cmd.reveal, dossier: cmd.dossier ?? (cmd.creature?.srd ? srdDossier(cmd.creature.srd) : undefined),
          });
        }
        if (cmd.start) {
          next.turn = id!;
          startTurnOrEndCombat(next);
        }
      } else {
        const token = next.tokens.find(t => t.id === cmd.id);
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
          case 'inventory':
          case 'reward': {
            if (cmd.type === 'inventory' ? seat.role !== 'play' : seat.role !== 'gm') return reject('access');
            const reason = changePossessions(draft, token, cmd);
            if (reason) return reject(reason);
            break;
          }
          case 'updateProfile': {
            const binding = draft.sheets?.[cmd.id];
            if (!cmd.context || seat.role !== 'play' || !binding || cmd.profile.characterId !== binding.profile.characterId
                || cmd.profile.transferId !== binding.profile.transferId
                || draft.scenes.some(s => !!s.initiative || !!s.initiativeCall || !!s.pendingMove || s.casts?.some(c => c.id === cmd.id))) return reject('access');
            if (binding.revision !== cmd.revision || (token.healthRevision ?? 0) !== cmd.healthRevision ||
                token.slots?.revision !== cmd.slotRevision) return reject('stale');
            const { inventory, money, xp } = binding.profile;
            const result = updateBuild(binding.profile, token, { ...cmd.profile, inventory, money, xp });
            if (!result || cmd.profile.level < binding.profile.level) return reject('spendingConflict');
            if (binding.saved) {
              if (!cmd.character || !validSource(cmd.character, binding.profile.characterId)) return reject('invalid');
              binding.saved.character = packSource(cmd.character);
            }
            binding.profile = result.profile;
            binding.build = buildTag(result.profile);
            binding.revision++;
            Object.assign(token, result.token);
            break;
          }
          case 'adjust': {
            const binding = draft.sheets?.[cmd.id];
            if (!cmd.context || seat.role !== 'play' || !binding) return reject('access');
            if (binding.revision !== cmd.revision) return reject('stale');
            const change = cmd.change;
            if (change.kind === 'endConcentration') {
              if (!binding.profile.concentration) return reject('access');
              binding.profile.concentration = null;
            } else if (change.kind === 'endRage') {
              if (!token.raging) return reject('access');
              delete token.raging;
            } else {
              const row = change.kind === 'pact' ? binding.profile.pact
                : binding.profile.resources.find(r => r.id === change.resource && !r.unlimited);
              if (!row) return reject('range');
              const used = adjustUsed(row, change.delta);
              if (used === undefined) return reject('range');
              row.used = used;
            }
            binding.revision++;
            break;
          }
          case 'creatureAttack': {
            if (seat.role !== 'gm' || cmd.context !== scene.id || scene.id !== campaign.activeId) return reject('access');
            if (draft.curtain) return reject('paused');
            if (next.pendingMove) return reject('pending');
            const result = creatureAttack(draft, next, token, cmd);
            if (typeof result === 'string') return reject(result);
            outcome = result;
            break;
          }
          case 'act':
          case 'cast': {
            if (!cmd.context || seat.role !== 'play') return reject('access');
            const binding = draft.sheets?.[cmd.id];
            if (!binding) return reject('access');
            if (binding.operation === cmd.operation) return send(socket, { type: 'ack' });
            if (binding.revision !== cmd.revision || cmd.actionRevision !== actionsOf(token).revision
                || cmd.slotRevision !== token.slots?.revision
                || cmd.initiativeRevision !== (next.initiative ? next.revision : null)) return reject('stale');
            if (next.pendingMove?.id === token.id) return reject('pending');
            if (cmd.type === 'act') {
              const reason = applyAct(binding.profile, token, next.turn, cmd.request);
              if (reason) return reject(reason);
              if (cmd.abilityAim) {
                if (cmd.aim || cmd.request.kind !== 'abilities' || cmd.request.cards.length !== 1) return reject('invalid');
                if ((next.casts?.length ?? 0) >= 32) return reject('pending');
                if (next.casts?.some(c => c.operation === cmd.operation)) return reject('stale');
                const { targets, area, label, range } = cmd.abilityAim;
                if (!!area === !!targets.length || new Set(targets).size !== targets.length) return reject('invalid');
                const available = sight(draft, next, seat).visible;
                if (targets.some(id => !available.has(id))) return reject('access');
                // The owner can point at known targets but never enumerate an area.
                // Resolve coverage privately, leaving special effects to the GM.
                const snapshot = area && castSnapshot(next, token, area, draft.alternating);
                if (snapshot && area) {
                  const affected = coveredTargets(next, token, area, range === 'self');
                  if (!affected) return reject('range');
                  const inside = new Set(affected.map(t => t.id));
                  snapshot.targets = snapshot.targets.filter(t => inside.has(t.id));
                }
                const ids = snapshot ? snapshot.targets.map(t => t.id) : targets;
                const pending = 'Сверьте действие умения с его карточкой и примените последствия вручную.';
                outcome = { id: randomUUID(), actor: token.id, label, private: true, pending,
                  results: ids.map(id => ({ id, pending })) };
                next.casts ??= [];
                next.casts.push({ id: token.id, operation: cmd.operation, ability: true, outcomeId: outcome.id,
                  label, targets, area, range, level: 0, snapshot });
              } else if (cmd.aim) {
                if (cmd.request.kind !== 'attack') return reject('invalid');
                const { attackId } = cmd.request;
                const attack = binding.profile.attacks.find(a => a.id === attackId);
                if (!attack) return reject('access');
                const result = battle(draft, next, token, cmd, { kind: 'attack', attack });
                if (typeof result === 'string') return reject(result);
                outcome = result;
              } else if (cmd.request.kind === 'attack') {
                outcome = { id: randomUUID(), actor: token.id, private: true,
                  label: cmd.request.attackId === 'unarmed' ? 'Безоружный удар' : 'Атака оружием',
                  pending: 'Сверьте бросок атаки с классом доспеха цели и примените урон вручную.', results: [] };
              }
              binding.operation = cmd.operation;
              binding.revision++;
              break;
            }
            if ((next.casts?.length ?? 0) >= 32) return reject('pending');
            if ((cmd.area && cmd.targets.length) || new Set(cmd.targets).size !== cmd.targets.length) return reject('invalid');
            const available = sight(draft, next, seat).visible;
            if (cmd.targets.some(id => !available.has(id))) return reject('access');
            if (next.casts?.some(c => c.operation === cmd.operation)) return reject('stale');
            const source = cmd.request.source;
            const spell = binding.profile.spells.find(s => s.id === cmd.request.spellId
              && s.classId === cmd.request.classId && s.resourceId === cmd.request.resourceId);
            if (!spell) return reject('access');
            const reason = applySpell(binding.profile, token, next.turn, cmd.request);
            if (reason) return reject(reason);
            binding.operation = cmd.operation;
            binding.revision++;
            const level = source === 'pact' ? binding.profile.pact!.level
              : source?.startsWith('spellcasting:') ? Number(source.split(':')[1]) : spell.fixedSlot ?? spell.level;
            if (cmd.resolve) {
              const result = battle(draft, next, token, cmd, { kind: 'spell', spell, level });
              if (typeof result === 'string') return reject(result);
              outcome = result;
              if (!result.pending && !result.results.some(r => r.pending)) break;
            } else {
              outcome = { id: randomUUID(), actor: token.id, private: true, label: 'Заклинание',
                pending: 'Определите последствия заклинания по карточке.', results: [] };
            }
            const snapshot = cmd.area && castSnapshot(next, token, cmd.area, draft.alternating);
            if (snapshot && outcome && !outcome.pending) {
              const pending = new Set(outcome.results.filter(r => r.pending).map(r => r.id));
              snapshot.targets = snapshot.targets.filter(t => pending.has(t.id));
            }
            next.casts ??= [];
            next.casts.push({
              outcomeId: cmd.resolve ? outcome?.id : undefined,
              partial: outcome && !outcome.pending && outcome.results.some(r => !r.pending) || undefined,
              id: cmd.id, operation: cmd.operation, label: cmd.label, targets: cmd.targets, area: cmd.area, level,
              snapshot,
              range: cmd.range, attack: spell.attack ?? undefined, save: spell.save ?? undefined,
            });
            break;
          }
          case 'action': {
            if (!next.initiative && cmd.change.kind !== 'conditions' && cmd.change.kind !== 'mode') return reject('access');
            if (cmd.initiativeRevision !== next.revision || cmd.revision !== actionsOf(token).revision) return reject('stale');
            if (cmd.change.kind === 'conditions') {
              if (seat.role !== 'gm' || (cmd.change.speeds && draft.sheets?.[token.id])) return reject('access');
              const source = cmd.change.fearSource;
              if (source && !next.tokens.some(t => t.id === source)) return reject('stale');
            }
            const reason = applyAction(token, next.turn, seat.role === 'gm', cmd.change);
            if (reason) return reject(reason);
            // PHB 2014 pp. 48, 203, 290–292. Persist the condition and its
            // consequences together, so a reconnect sees only the final state.
            if (cmd.change.kind === 'conditions') {
              const binding = draft.sheets?.[token.id];
              const effects = cmd.change.conditions;
              if (binding) reflectExhaustion(binding, effects.exhaustion);
              if (binding && incapacitated(effects) && binding.profile.concentration) {
                binding.profile.concentration = null;
                binding.revision++;
              }
              if (effects.unconscious) delete token.raging;
            }
            break;
          }
          case 'slots': {
            if (draft.sheets?.[token.id] && cmd.change.kind === 'set') return reject('access');
            const reason = applySlots(token, cmd.revision, cmd.change);
            if (reason) return reject(reason);
            break;
          }
          case 'health': {
            if (cmd.showDamage && (seat.role !== 'gm' || cmd.change.kind !== 'damage')) return reject('access');
            if (draft.sheets?.[token.id] && cmd.change.kind === 'clear') return reject('access');
            if (seat.role === 'play' && draft.sheets?.[token.id] && cmd.change.kind === 'set'
                && cmd.change.max !== token.health?.max) return reject('access');
            if ((token.healthRevision ?? 0) !== cmd.revision) return reject('stale');
            const health = changeHealth(token.health, cmd.change);
            if (!health && cmd.change.kind !== 'clear') return reject('invalid');
            const binding = draft.sheets?.[token.id];
            if (cmd.deathSaves && (!binding || health?.current !== 0 || cmd.change.kind !== 'set')) return reject('invalid');
            if (cmd.change.kind === 'deathSave') {
              if (token.kind !== 'hero' || !health) return reject('invalid');
              const face = randomInt(1, 21);
              const result = deathSave(binding ? binding.profile.deathSaves : token.deathSaves, face);
              if (!result) return reject('invalid');
              applyHealth(token, binding, cmd.change, { ...health, current: result.current }, result.saves);
              token.deathRoll = face;
              break;
            }
            if (cmd.change.kind === 'damage' && cmd.change.critical && (token.kind !== 'hero' || token.health?.current !== 0)) return reject('invalid');
            // PHB 2014 pp. 196–198. Share actual losses only: temporary HP
            // absorb damage first, overkill cannot take ordinary HP below 0.
            if (cmd.showDamage && health && token.health && scene.id === campaign.activeId) {
              event = { kind: 'damage', impact: {
                id: randomUUID(), token: token.id, expiresAt: Date.now() + 3200,
                lost: token.health.current - health.current, absorbed: token.health.temp - health.temp,
              } };
            }
            applyHealth(token, binding, cmd.change, health, cmd.deathSaves);
            break;
          }
          case 'defeat':
            if (!!token.defeated !== cmd.defeated) {
              token.defeated = cmd.defeated || undefined;
              if (cmd.defeated) delete token.raging;
              if (!token.hidden) syncRoster(next, true);
            }
            break;
          case 'move': {
            if (seat.role === 'play') {
              const now = performance.now();
              for (const [peer, { drag }] of clients) {
                if (peer.readyState === 1 && drag && drag.scene === scene.id && drag.hero === token.id && now < drag.until) return reject('dragging');
              }
            }
            const reason = moveToken(next, token, cmd, seat.role === 'gm', draft.opportunities !== false, draft, moved);
            if (reason) return reject(reason);
            break;
          }
          case 'figure': {
            if (seat.role !== 'gm') return reject('access');
            if ((token.figureRevision ?? 0) !== cmd.revision) return reject('stale');
            const reason = setFigure(next, token, cmd.figure, draft.strictness !== 'off');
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
            if (!canPlace(next.tokens, { ...token, hidden: cmd.hidden })) return reject('occupied');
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
            token.name = cmd.name;
            token.color = cmd.color;
            if (cmd.portrait !== undefined) token.portrait = image(cmd.portrait);
            if (token.kind === 'mob' && cmd.stats) {
              if ((cmd.figureRevision ?? 0) !== (token.figureRevision ?? 0)) return reject('stale');
              if (cmd.stats.creature && cmd.stats.creature.size !== token.stats?.creature?.size) {
                const reason = resizeTemplate(next, token, cmd.stats.creature.size, draft.strictness !== 'off');
                if (reason) return reject(reason);
              }
              const source = cmd.stats.creature?.srd;
              if (source !== token.stats?.creature?.srd) {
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
            if (draft.sheets) delete draft.sheets[token.id];
            for (const location of draft.scenes) if (location.lighting?.darkvision[token.id] != null) {
              delete location.lighting.darkvision[token.id];
              location.lightingRevision = (location.lightingRevision ?? 0) + 1;
            }
            next.tokens = next.tokens.filter(t => t !== token);
            for (const k of Object.keys(draft.owners)) if (draft.owners[k] === token.id) delete draft.owners[k];
            break;
        }
      }
    }
    if (cmd.type !== 'login') {
      // A finished seat may only download until the next opening. Preserve
      // active sessions on QR rotation, as well as non-file clients.
      if (cmd.type === 'startSession' || (cmd.type === 'invite' && cmd.open)) {
        for (const [k, owner] of Object.entries(draft.owners)) {
          const binding = draft.sheets?.[owner];
          if (resultFor(draft, owner) || (binding?.saved && binding.closed)) delete draft.owners[k];
        }
        for (const binding of Object.values(draft.sheets ?? {})) if (!binding.saved) delete binding.closed;
      }
      if (['join', 'addHero', 'add', 'hide', 'remove', 'group'].includes(cmd.type)) syncRoster(next);
      const changesParty = cmd.type === 'join' || cmd.type === 'addHero' || cmd.type === 'creatureAttack'
        || (cmd.type === 'action' && cmd.change.kind === 'conditions' && next.tokens.some(t => t.id === cmd.id && t.kind === 'hero'))
        || ((cmd.type === 'edit' || cmd.type === 'remove' || cmd.type === 'health' || cmd.type === 'defeat'
            || cmd.type === 'slots' || cmd.type === 'cast' || cmd.type === 'act' || cmd.type === 'updateProfile'
            || cmd.type === 'inspiration' || cmd.type === 'inventory')
          && scene.tokens.some(token => token.id === cmd.id && token.kind === 'hero'));
      if (changesParty && !syncParty(draft, next)) return reject('full');
      for (const location of draft.scenes) {
        if (cmd.type === 'remove' || cmd.type === 'turn' || cmd.type === 'group') {
          const roster = new Set(location.tokens.map(t => t.id));
          for (const token of location.tokens) {
            if (token.fearSource && !roster.has(token.fearSource)) {
              delete token.fearSource;
              reviseActions(token);
            }
          }
        }
        if (location.initiativeCall) {
          const before = campaign.scenes.find(s => s.id === location.id);
          if (before) alignCall(before, location);
        }
        checkPendingMove(location, draft);
      }
      // Staging a scene, including behind the curtain, must not change what the group hears.
      if (!draft.curtain) draft.soundtrack = currentScene(draft).music;
      save.run(cmd.type, JSON.stringify(draft));
      if (campaign.selectedId !== draft.selectedId || campaign.activeId !== draft.activeId
          || draft.curtain || draft.presentation) {
        for (const client of clients.values()) delete client.drag;
      } else if (cmd.type === 'move' && seat.role === 'gm') {
        const owner = clients.get(socket);
        if (owner?.drag?.hero === cmd.id) delete owner.drag;
      }
      if (outcome) {
        const ids = new Set([outcome.actor, ...outcome.results.map(r => r.id)]);
        outcome.participants = next.tokens.filter(t => ids.has(t.id))
          .map(({ id, name, hidden }) => ({ id, name, hidden }));
        undo = { before: campaign, ticket: { id: outcome.id, label: 'результат боя' }, outcome };
        combatUndo = new CombatUndo(outcome, campaign, draft);
      } else {
        undo = seat.role === 'gm' ? rememberEdit(campaign, cmd) : undefined;
        if (!combatUndo?.keep(cmd)) combatUndo = undefined;
      }
      campaign = draft;
    }
    // Change live sessions only after SQLite has accepted the new ownership.
    if (cmd.type === 'startSession' || (cmd.type === 'invite' && cmd.open)) {
      for (const [old, client] of clients) {
        if (client.seat.role !== 'play' || (!resultFor(campaign, client.seat.id)
            && !campaign.sheets?.[client.seat.id]?.closed)) continue;
        clients.delete(old);
        if (old.readyState === 1) send(old, { type: 'reject', reason: 'login' });
      }
    }
    if (cmd.type === 'startSession') {
      const old = code;
      do { code = String(randomInt(10000)).padStart(4, '0'); } while (old === code);
      attempts.clear();
      lobby.clear('code');
    }
    if (cmd.type === 'revoke' || cmd.type === 'reseat') {
      lobby.taken(cmd.id);
      for (const [old, client] of clients) {
        if (client.seat.role !== 'play' || client.seat.id !== cmd.id) continue;
        if (cmd.type === 'reseat') {
          client.seat = { role: 'play', id: cmd.hero };
          client.sent.clear();
          delete client.rolls;
          delete client.lastReport;
        } else {
          clients.delete(old);
          if (old.readyState === 1) send(old, { type: 'reject', reason: 'login' });
        }
      }
    }
    if (transfer) {
      const { target, key, id } = transfer;
      lobby.remove(target);
      lobby.taken(id);
      recoveries.delete(target);
      for (const [old, client] of clients) {
        if (client.seat.role !== 'play' || client.seat.id !== id) continue;
        clients.delete(old);
        if (old.readyState === 1) send(old, { type: 'reject', reason: 'login' });
      }
      clients.set(target, { seat: { role: 'play', id }, sent: new Set() });
      const portrait = transfer.returning && currentScene(campaign).tokens.find(token => token.id === id)?.portrait;
      send(target, { type: 'ack', key, id, admission: admission(campaign, games.view(campaign).campaign.id, id, !!transfer.returning,
        portrait ? String(read.get(portrait)?.data ?? '') : undefined) });
    }
    recoveries.delete(socket);
    if (!clients.has(socket)) clients.set(socket, { seat, sent: new Set() });
    if (transfer?.target !== socket) send(socket, { type: 'ack', key, id });
    publish(trail, event, outcome);
  }

  for (const path of ['/gm', '/play', '/display', '/j/:code']) {
    app.get(path, async (_, reply) => reply.sendFile('table.html'));
  }
  app.get('/api/table', { websocket: true }, (socket, req) => {
    if (req.headers.origin) addresses.set(socket, req.headers.origin + '\0' + req.headers.host);
    socket.on('message', raw => {
      let data: unknown;
      try { data = JSON.parse(String(raw)); } catch { data = null; }
      const result = command.safeParse(data);
      if (!result.success) return send(socket, { type: 'reject', reason: 'invalid' });
      try { handle(socket, req, result.data, (data as { requestId?: unknown }).requestId); }
      catch (err) {
        app.log.error(err);
        send(socket, { type: 'reject', reason: 'save' });
      } finally { games.endRequest(); }
    });
    socket.on('close', () => {
      recoveries.delete(socket);
      if (lobby.remove(socket) || clients.delete(socket)) publish();
    });
  });
  return gmKey;
}
