import { randomUUID } from 'node:crypto';
import { beginTurn, reviseActions } from '../src/table/actions.ts';
import type { HeroProfile } from '../src/table/profile.ts';
import type { MapMark } from '../src/table/marks.ts';
import type { Collection } from '../src/table/collection.ts';
import type { PendingRoute } from './opportunities.ts';
import { startingHealth } from '../src/table/health.ts';
import { colors, defaultGrid, exampleSpeed, inBounds, sameCell, type LocationInfo, type Token, type View } from '../src/table/protocol.ts';
import {
  reconcileInitiative, startInitiative, type Initiative,
} from '../src/table/initiative.ts';

type Board = {
  terrain?: View['terrain'];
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
  sheets?: Record<string, { profile: HeroProfile; revision: number; operation?: string; build?: string }>;
  rolls?: View['rolls'];
  edition: '2014';
  owners: Record<string, string>;
  open: boolean;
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

export function createScene(campaign: Campaign, info: LocationInfo, map: string | null) {
  const tokens = currentScene(campaign, true).tokens.filter(t => t.kind === 'hero').map(t => ({
    ...t, movement: { speed: t.movement!.speed, spent: 0 }, actions: undefined, turnSpells: undefined, turnActs: undefined, raging: undefined,
  }));
  const scene: Scene = { ...info, tokens, blank: true, map, turn: null, initiative: null, revision: 0 };
  // A new location starts with the default grid even when the party came from a bigger map.
  for (const token of tokens) {
    if (!inBounds(token, defaultGrid)) Object.assign(token, spawnCell(scene)!);
  }
  campaign.scenes.push(scene);
  campaign.selectedId = info.id;
}

export function spawnCell(scene: Scene) {
  const { cols, rows } = scene.grid ?? defaultGrid;
  for (let i = 0; i < cols * rows; i++) {
    const cell = { x: (2 + Math.floor(i / rows)) % cols, y: (4 + i) % rows };
    if (!scene.tokens.some(t => !t.hidden && sameCell(t, cell))) return cell;
  }
}

// Positions and turn resources belong to a location. Identity, speed and health follow the party.
export function syncParty(campaign: Campaign, source: Scene) {
  const heroes = source.tokens.filter(t => t.kind === 'hero');
  for (const scene of campaign.scenes) {
    if (scene === source) continue;
    let availabilityChanged = false;
    scene.tokens = scene.tokens.filter(t => t.kind !== 'hero' || heroes.some(h => h.id === t.id));
    for (const hero of heroes) {
      const copy = scene.tokens.find(t => t.id === hero.id);
      if (copy) {
        if (!!copy.defeated !== !!hero.defeated) availabilityChanged = true;
        copy.name = hero.name;
        copy.portrait = hero.portrait;
        copy.color = hero.color;
        copy.reach = hero.reach;
        copy.health = hero.health;
        if (!hero.health?.current || hero.defeated) delete copy.raging;
        copy.slots = hero.slots;
        copy.healthRevision = hero.healthRevision;
        copy.defeated = hero.defeated;
        if (copy.movement!.speed !== hero.movement!.speed) {
          copy.movement!.speed = hero.movement!.speed;
          if (scene.turn) reviseActions(copy);
        }
      } else {
        const cell = spawnCell(scene);
        if (!cell) return false;
        scene.tokens.push({ ...hero, ...cell, movement: { speed: hero.movement!.speed, spent: 0 },
          actions: undefined, turnSpells: undefined, turnActs: undefined, raging: undefined });
      }
    }
    syncRoster(scene, availabilityChanged);
  }
  return true;
}

export const visibleIds = (scene: Scene) => scene.tokens.filter(t => !t.hidden).map(t => t.id);
export const defeatedIds = (scene: Scene) => new Set(scene.tokens.filter(t => t.defeated).map(t => t.id));

/** Called on an actual turn boundary, including a new round with one participant. */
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
    token.movement!.spent = 0;
    delete token.movement!.odd;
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
  startTurnOrEndCombat(copy);
  for (const token of copy.tokens) {
    if (token.kind === 'hero') continue;
    token.id = randomUUID();
    delete token.healthRevision;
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
