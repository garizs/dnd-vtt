import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { canUseMode, resetMovement } from '@vtt/shared/table/movement-speed.ts';
import { beginTurn, reviseActions } from '@vtt/shared/table/actions.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { MapMark } from '@vtt/shared/table/marks.ts';
import type { Collection } from '@vtt/shared/table/collection.ts';
import type { PendingRoute } from './opportunities.ts';
import { startingHealth } from '@vtt/shared/table/health.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import { canPlace, fits, footprint, sizeOf, sizeRank, span, tinyCapacity } from '@vtt/shared/table/footprint.ts';
import { colors, defaultGrid, exampleSpeed, type Cell, type LocationInfo, type Token, type View } from '@vtt/shared/table/protocol.ts';
import {
  reconcileInitiative, startInitiative, type Initiative,
} from '@vtt/shared/table/initiative.ts';

type Board = {
  terrain?: View['terrain'];
  lighting?: View['lighting'];
  lightingRevision?: number;
  terrainRevision?: number;
  initiativeCall?: Collection;
  camera?: View['camera'];
  cameraRevision?: number;
  postponed?: { round: number; ids: string[] };
  marks?: MapMark[];
  markRevision?: number;
  fog?: string;
  fogRevision?: number;
  casts?: View['casts'];
  asset?: string;
  mapRevision?: number;
  grid?: View['grid'];
  area?: View['area'];
  areaRevision?: number;
  tokens: Token[];
  map: string | null;
  turn: string | null;
  initiative: Initiative | null;
  pendingMove?: PendingRoute;
  revision: number;
};
type Room = {
  alternating?: boolean;
  strictness?: View['strictness'];
  sheets?: Record<string, {
    profile: HeroProfile; revision: number; operation?: string; build?: string; closed?: true;
    saved?: { nickname: string; exportedAt: number; character: string };
    access?: string; continued?: true;
  }>;
  sessionResults?: View['sessionResults'];
  retiredTransfers?: string[];
  rolls?: View['rolls'];
  edition: '2014';
  owners: Record<string, string>;
  open: boolean;
  moderated?: boolean;
  opportunities?: boolean;
  presentation?: View['presentation'];
  curtain?: boolean;
};
export type Scene = LocationInfo & Board & { blank: boolean };
export type Campaign = Room & {
  name?: string;
  rules?: string;
  scenes: Scene[];
  activeId: string;
  selectedId: string;
  soundtrack: LocationInfo['music'];
};

function demo(): Board & Room {
  const mob = (name: string, x: number, y: number, hidden: boolean, color: Token['color']): Token => ({
    kind: 'mob', movement: { speed: exampleSpeed, spent: 0 }, id: randomUUID(), portrait: null,
    x, y, hidden, color, name, stats: { ac: null, note: '' },
  });
  return {
    edition: '2014', owners: {}, map: null, turn: null, open: true, initiative: null, revision: 0,
    tokens: [
      mob('Дозорный', 10, 4, false, colors[4]),
      mob('Волк', 12, 5, false, colors[5]),
      mob('Вожак', 13, 2, true, colors[4]),
    ],
  };
}

export function loadCampaign(saved: Campaign | (Board & Room) = demo()): Campaign {
  if ('scenes' in saved) return saved;
  const { edition, owners, open, presentation, curtain, ...board } = saved;
  const id = randomUUID();
  const scene: Scene = {
    ...board, id, name: board.map ? 'Своя карта' : 'Каменная переправа', blank: false, music: null,
  };
  // Rehearsals created before movement budgets and the initiative editor.
  for (const token of scene.tokens) token.movement ??= { speed: exampleSpeed, spent: 0 };
  scene.revision ??= 0;
  scene.initiative ??= null;
  syncRoster(scene);
  return { edition, owners, open, presentation, curtain, activeId: id, selectedId: id, scenes: [scene], soundtrack: null };
}

/** Before the HP tracker a mob had just one optional HP number in its private notes. */
export function migrateHealth(campaign: Campaign) {
  let changed = false;
  for (const scene of campaign.scenes) {
    for (const token of scene.tokens) {
      const stats = token.stats;
      if (!stats || !('hp' in stats)) continue;
      if (typeof stats.hp === 'number') token.health ??= startingHealth(stats.hp);
      delete stats.hp;
      changed = true;
    }
  }
  return changed;
}

export function currentScene(campaign: Campaign, gm = false) {
  return campaign.scenes.find(s => s.id === (gm ? campaign.selectedId : campaign.activeId))!;
}

// The creature being dragged and the source of fear belong to this map.
// Speed penalties affecting the character travel with them to other maps.
function heroConditions(from: Token, destination?: Token) {
  const conditions = { ...from.movement?.conditions };
  if (destination?.movement?.conditions?.dragging) conditions.dragging = destination.movement.conditions.dragging;
  else delete conditions.dragging;
  return Object.keys(conditions).length ? conditions : undefined;
}

function freshHero(hero: Token): Token {
  return {
    ...hero, figure: hero.figure && { ...hero.figure }, fearSource: undefined,
    movement: { speed: hero.movement!.speed, speeds: hero.movement!.speeds, spent: 0, conditions: heroConditions(hero) },
    actions: undefined, turnSpells: undefined, turnActs: undefined, raging: undefined,
  };
}

// Count occupied cells in a single pass over the roster. An incoming
// phone without a figure has the same placement rules as a medium hero.
export function spawnCell(scene: Pick<Scene, 'grid' | 'tokens' | 'fog' | 'terrain'>, token?: Token) {
  const { cols, rows } = scene.grid ?? defaultGrid;
  const width = token ? span(token) : 1;
  if (width > cols || width > rows) return;
  const tiny = token && sizeOf(token) === 'tiny';
  const occupied = new Uint8Array(cols * rows);
  for (const other of scene.tokens) {
    if (other.id === token?.id || !!other.hidden !== !!token?.hidden) continue;
    const units = tiny && sizeOf(other) === 'tiny' ? 1 : tinyCapacity;
    for (const cell of footprint(other)) occupied[cell.y * cols + cell.x]! += units;
  }
  const open = token?.hidden ? undefined : revealedCells(scene.fog, { cols, rows });
  // Keep the original C5-first order within each visibility class. If no
  // complete footprint is open, the player stays paused until the GM reveals it.
  let fallback: Cell | undefined;
  search:
  for (let i = 0; i < cols * rows; i++) {
    const cell = { x: (2 + Math.floor(i / rows)) % cols, y: (4 + i) % rows };
    if (token && !fits(token, { cols, rows }, cell)) continue;
    if (scene.terrain?.relief && spansRelief(scene.terrain.relief, cell, width)) continue;
    let visible = true;
    for (let y = cell.y; y < cell.y + width; y++) {
      for (let x = cell.x; x < cell.x + width; x++) {
        const index = y * cols + x;
        if (occupied[index]! >= tinyCapacity) continue search;
        if (open && !open.has(index)) visible = false;
      }
    }
    if (visible || !open?.size) return cell;
    fallback ??= cell;
  }
  return fallback;
}

const largeFirst = (a: Token, b: Token) => span(b) - span(a) || sizeRank(b) - sizeRank(a);

function placeArrivals(residents: Token[], arriving: Token[], grid?: View['grid'], fog?: string, terrain?: Scene['terrain']) {
  if (!arriving.length) return true;
  const tokens = [...residents];
  // Plan in size order without changing the roster or the initiative order.
  for (const token of [...arriving].sort(largeFirst)) {
    const cell = spawnCell({ tokens, grid, fog, terrain }, token);
    if (!cell) return false;
    Object.assign(token, cell);
    tokens.push(token);
  }
  return true;
}

// Only for a fresh location with at most eight heroes. A first-fit
// sweep can fragment the board even when a valid layout exists. Search the
// larger squares first, skipping equivalent swaps of equal-size figures.
function repack(heroes: Token[], board: typeof defaultGrid) {
  const { cols, rows } = board;
  const tiny = heroes.filter(t => sizeOf(t) === 'tiny');
  const solid = heroes.filter(t => sizeOf(t) !== 'tiny').sort(largeFirst);
  const needed = solid.reduce((n, t) => n + span(t) ** 2, Math.ceil(tiny.length / tinyCapacity));
  if (needed > cols * rows) return false;
  const large = solid.filter(t => span(t) > 1);
  // Any prefix consists of squares at least as wide as its last one.
  // Reject impossible layouts before backtracking on a narrow board.
  if (large.some((t, i) => Math.floor(cols / span(t)) * Math.floor(rows / span(t)) <= i)) return false;
  const taken = Array<bigint>(rows).fill(0n);
  function place(index: number, start: number): boolean {
    const current = large[index];
    if (!current) return true;
    const width = span(current);
    const same = index + 1 < large.length && span(large[index + 1]!) === width;
    for (let y = Math.floor(start / cols); y + width <= rows; y++) {
      let blocked = 0n;
      for (let row = y; row < y + width; row++) blocked |= taken[row]!;
      for (let x = Math.max(0, start - y * cols); x + width <= cols; x++) {
        const mask = BigInt((1 << width) - 1) << BigInt(x);
        if (blocked & mask) continue;
        for (let row = y; row < y + width; row++) taken[row]! |= mask;
        if (place(index + 1, same ? y * cols + x + width : 0)) {
          Object.assign(current, { x, y });
          return true;
        }
        for (let row = y; row < y + width; row++) taken[row]! ^= mask;
      }
    }
    return false;
  }
  if (!place(0, 0)) return false;
  // Single-cell figures always fit in the remaining area. Stack tiny heroes last.
  return placeArrivals(large, [...solid.slice(large.length), ...tiny], board);
}

export function createScene(
  campaign: Campaign, info: LocationInfo, map: string | null, grid?: View['grid'], terrain?: Scene['terrain'],
) {
  const board = grid ?? defaultGrid;
  const heroes = currentScene(campaign, true).tokens.filter(t => t.kind === 'hero').map(freshHero);
  const tokens: Token[] = [];
  const displaced: Token[] = [];
  for (const hero of heroes) {
    if (fits(hero, board) && canPlace(tokens, hero)
        && (!terrain?.relief || !spansRelief(terrain.relief, hero, span(hero)))) tokens.push(hero);
    else displaced.push(hero);
  }
  if (!placeArrivals(tokens, displaced, board, undefined, terrain)) {
    if (terrain?.relief ? !placeArrivals([], heroes, board, undefined, terrain) : !repack(heroes, board)) return false;
  }
  campaign.scenes.push({ ...info, tokens: heroes, blank: true, map, grid, turn: null, initiative: null, revision: 0 });
  campaign.selectedId = info.id;
  return true;
}

// Figure, position and turn resources belong to a location. Identity, speed and health follow the party.
export function syncParty(campaign: Campaign, source: Scene) {
  const heroes = new Map(source.tokens.filter(t => t.kind === 'hero').map(t => [t.id, t]));
  const rosters = new Map<Scene, Token[]>();
  // Check every destination before changing the roster in any of them.
  for (const scene of campaign.scenes) {
    if (scene === source) continue;
    const arrivals = new Map(heroes);
    const tokens: Token[] = [];
    for (const token of scene.tokens) {
      if (token.kind === 'hero') {
        if (!heroes.has(token.id)) continue;
        arrivals.delete(token.id);
      }
      tokens.push(token);
    }
    const added = Array.from(arrivals.values(), freshHero);
    if (!placeArrivals(tokens, added, scene.grid, scene.fog, scene.terrain)) return false;
    tokens.push(...added);
    rosters.set(scene, tokens);
  }
  for (const [scene, tokens] of rosters) {
    scene.tokens = tokens;
    let availabilityChanged = false;
    for (const copy of tokens) {
      if (copy.kind !== 'hero') continue;
      const hero = heroes.get(copy.id)!;
      if (!!copy.defeated !== !!hero.defeated) availabilityChanged = true;
      copy.name = hero.name;
      copy.portrait = hero.portrait;
      copy.color = hero.color;
      copy.reach = hero.reach;
      copy.health = hero.health;
      copy.deathSaves = hero.deathSaves;
      copy.deathRoll = hero.deathRoll;
      if (!hero.health?.current || hero.defeated || hero.movement?.conditions?.unconscious) delete copy.raging;
      copy.slots = hero.slots;
      copy.healthRevision = hero.healthRevision;
      copy.inspiration = hero.inspiration;
      copy.inspirationRevision = hero.inspirationRevision;
      copy.defeated = hero.defeated;
      const conditions = heroConditions(hero, copy);
      if (copy.movement!.speed !== hero.movement!.speed || !isDeepStrictEqual(copy.movement!.speeds, hero.movement!.speeds)
          || !isDeepStrictEqual(copy.movement!.conditions, conditions)) {
        copy.movement!.speed = hero.movement!.speed;
        copy.movement!.speeds = hero.movement!.speeds;
        copy.movement!.conditions = conditions;
        if (copy.movement!.mode && !canUseMode(copy, copy.movement!.mode)) delete copy.movement!.mode;
        reviseActions(copy);
      }
    }
    syncRoster(scene, availabilityChanged);
  }
  return true;
}

export const visibleIds = (scene: Scene) => scene.tokens.filter(t => !t.hidden).map(t => t.id);
export const defeatedIds = (scene: Scene) => new Set(scene.tokens.filter(t => t.defeated).map(t => t.id));

/** PHB 2014 pp. 189–190, 193. Refresh only the participant starting a turn, even when alone. */
export function startTurnOrEndCombat(scene: Scene, restart = false) {
  if (scene.postponed && scene.initiative?.round !== scene.postponed.round) delete scene.postponed;
  for (const token of scene.tokens) {
    delete token.turnSpells;
    delete token.turnActs;
  }
  if (scene.turn) {
    // Delaying only changes the initiative order. A reaction spent while waiting
    // stays spent when the same participant resumes in this round.
    if (!restart && scene.postponed?.ids.includes(scene.turn)) return;
    beginTurn(scene.tokens.find(t => t.id === scene.turn)!);
    return;
  }
  // A reaction spent in the previous encounter must not carry into the next.
  for (const token of scene.tokens) {
    delete token.actions;
    delete token.raging;
    resetMovement(token);
  }
}

/** Keep the active participant and their budget through edits to the roster. */
export function syncRoster(scene: Scene, availabilityChanged = false) {
  if (scene.postponed) {
    const roster = new Set(visibleIds(scene));
    scene.postponed.ids = scene.postponed.ids.filter(id => roster.has(id));
    if (!scene.postponed.ids.length) delete scene.postponed;
  }
  if (!scene.turn) return;
  const ids = visibleIds(scene);
  if (!scene.initiative) {
    scene.initiative = startInitiative(ids, scene.turn);
    scene.revision++;
    return;
  }
  const { initiative, turn } = reconcileInitiative(scene.initiative, scene.turn, ids, defeatedIds(scene));
  const before = scene.initiative.order;
  if (!availabilityChanged && turn === scene.turn && initiative && initiative.order.length === before.length
      && initiative.order.every((id, i) => id === before[i])) return;
  scene.initiative = initiative;
  scene.revision++;
  if (turn !== scene.turn) {
    scene.turn = turn;
    startTurnOrEndCombat(scene);
  }
}

function copyName(scenes: Scene[], original: string) {
  const taken = new Set(scenes.map(scene => scene.name.toLowerCase()));
  const base = original.replace(/ \(копия(?: \d+)?\)$/i, '');
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' (копия)' : ' (копия ' + i + ')';
    // Leave room within the form's 48 UTF-16 units without splitting a surrogate pair.
    const name = base.slice(0, 48 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** Stage a fresh encounter beside the original without interrupting the active table. */
export function copyScene(campaign: Campaign, id: string) {
  const index = campaign.scenes.findIndex(scene => scene.id === id);
  if (id !== campaign.selectedId || index < 0) return;
  const copy = structuredClone(campaign.scenes[index]!);
  copy.id = randomUUID();
  copy.name = copyName(campaign.scenes, copy.name);
  copy.turn = null;
  copy.initiative = null;
  copy.revision = 0;
  delete copy.pendingMove;
  delete copy.casts;
  delete copy.initiativeCall;
  delete copy.postponed;
  delete copy.areaRevision;
  delete copy.lightingRevision;
  startTurnOrEndCombat(copy);
  const copies = new Map<string, string>();
  for (const token of copy.tokens) {
    if (token.kind === 'hero') continue;
    const source = token.id;
    token.id = randomUUID();
    copies.set(source, token.id);
    delete token.healthRevision;
  }
  for (const token of copy.tokens) {
    if (token.fearSource) token.fearSource = copies.get(token.fearSource) ?? token.fearSource;
  }
  campaign.scenes.splice(index + 1, 0, copy);
  campaign.selectedId = copy.id;
  return copy.id;
}

/** Compare both neighbours in their original order so a delayed click can't undo a swap. */
export function reorderScene(campaign: Campaign, before: string, after: string) {
  const { scenes } = campaign;
  const index = scenes.findIndex(scene => scene.id === before);
  if (index < 0 || scenes[index + 1]?.id !== after) return false;
  [scenes[index], scenes[index + 1]] = [scenes[index + 1]!, scenes[index]!];
  return true;
}
