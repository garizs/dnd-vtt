import { heldBy } from '@garizs/dnd-core/active';
import { besideMasters } from '@garizs/dnd-core/engine/initiative';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Space } from '@garizs/dnd-core/geometry/grid';
import type { OnField } from '@garizs/dnd-core/mechanic';
import { canUseMode, freshMovement, resetMovement } from '@vtt/shared/table/movement-speed.ts';
import { reviseActions } from '@vtt/shared/table/actions.ts';
import type { DiceMode, StudyPart } from '@vtt/shared/table/field.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { MapMark } from '@vtt/shared/table/marks.ts';
import type { RestMark, RestRecord } from '@vtt/shared/table/rest.ts';
import type { Collection } from '@vtt/shared/table/collection.ts';
import { besideMaster, entryCells, expected, leave, offstage } from './entry.ts';
import { companionsOf, takesTurn } from './followers.ts';
import { freshKeys, partyKeys, resetCopy } from './fields.ts';
import type { Gap } from './battle-lair.ts';
import { passTurn } from './battle-queue.ts';
import { carryParty, copyBattle } from './battle-party.ts';
import { byStanding } from './places.ts';
import type { OpenRest } from './rest.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import { canPlace, fits, footprint, sizeOf, sizeRank, span, tinyCapacity } from '@vtt/shared/table/footprint.ts';
import { colors, defaultGrid, exampleSpeed, maxSceneName, type Area, type Cell, type LocationInfo, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { reconcileInitiative, startInitiative, type Initiative } from '@vtt/shared/table/initiative.ts';
import type { Wave } from '@vtt/shared/table/scenes.ts';

type Board = {
  /** Мир текущей сцены между завершёнными действиями. Пока ждём ответа, он не меняется. */
  engine?: import('@garizs/dnd-core/engine/world').State;
  waiting?: import('./battle-table.ts').PendingBattle;
  checks?: import('./battle-checks.ts').Check[];
  battleRevision?: number;
  terrain?: View['terrain'];
  lighting?: View['lighting'];
  lightingRevision?: number;
  terrainRevision?: number;
  /** Начальный номер сбора сохраняется при отзыве выданного телефонам запроса. */
  initiativeCall?: Collection & { startedAs?: string };
  camera?: View['camera'];
  cameraRevision?: number;
  marks?: MapMark[];
  markRevision?: number;
  fog?: string;
  fogRevision?: number;
  asset?: string;
  mapRevision?: number;
  grid?: View['grid'];
  /** by: where whoever has cast it stood. Never leaves the server. */
  area?: Area & { by?: Space };
  areaRevision?: number;
  tokens: Token[];
  map: string | null;
  turn: string | null;
  initiative: Initiative | null;
  revision: number;
  /** Маски клеток, как у тумана: где входят герои и где можно спрятаться. */
  entry?: string; cover?: string;
  /** Места на поле: лава, облако, «Божественное оружие». Пустого списка не бывает. */
  field?: OnField[]; fieldRevision?: number;
  /** Логово на счёт 20. */
  gap?: Gap;
  /** Мобы, которых на карте ещё нет. */
  waves?: Wave[];
  /** Старший номер среди пришедших волн: новая не берёт номер той, что уже была в бою. */
  waveTop?: number;
  /** Заготовка: героев на карте нет до показа. */
  prep?: true;
  /** Запущенная копия: из какой сцены и идёт ли бой. У заготовки только status: 'done' — проведена. */
  template?: string; status?: 'live' | 'done';
  /** Бой начат там, где герои уже стояли: чьим двойником из заготовки стал каждый номер. See twins.ts. */
  twins?: Record<string, string>;
};
type Room = {
  alternating?: boolean;
  strictness?: View['strictness'];
  sheets?: Record<string, {
    profile: HeroProfile; revision: number; operation?: string; build?: string;
    /** books: the hash of a row in images. short: this program has no class or subclass of the hero, and neither have the books. */
    saved?: { nickname?: string; exportedAt: number; character: string; books?: string; short?: true };
    /** The number of this version of the sheet. */
    n?: number;
    /** The level the GM has allowed. */
    grow?: number;
    /** The last rests at the table, for the phone to take over. */
    rested?: RestMark[];
    /** The long rest he has had here before he came as a copy: the number of it among the rests. */
    slept?: string;
  }>;
  sessionResults?: View['sessionResults'];
  retiredTransfers?: string[];
  rolls?: View['rolls'];
  edition: '2014';
  /** The print of the key of a phone → the hero. The last one plays. See seats.ts. */
  owners: Record<string, string>;
  opportunities?: boolean;
  /** The GM settles opportunity attacks by hand. Absent: the table does. */
  chaseBy?: 'gm';
  /** Who throws for the mobs. Absent: the table. */
  dice?: DiceMode;
  /** What the group has learnt, by the kind of a mob: see kindOf in scenes.ts. */
  known?: Record<string, StudyPart[]>;
  /** The rest the group agrees on, or the last one. Nothing in it has touched a hero before it is over. */
  rest?: OpenRest;
  /** Finished rests, oldest first. */
  rests?: RestRecord[];
  presentation?: View['presentation'];
  curtain?: boolean;
  /** The TV shows the QR. The entry does not depend on it. */
  qr?: boolean;
  /** Heroes away from the game today: off the map and out of the queue. */
  aside?: string[];
  /** Those of them whom a return to a save has put there, not the GM: they had not joined yet. */
  latecomers?: string[];
  /** Whom the fight waits for. */
  hold?: string[];
  /** For whom the GM acts until the phone returns. */
  without?: string[];
  /** Rounds that have passed in all finished fights and between them. See clockOf in effects.ts. */
  clock?: number;
  /** The fight the group has been taken out of, and the short effects of the heroes that belong to it. See leaveFight in effects.ts. */
  left?: { fight: string; effects: string[] };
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
    edition: '2014', owners: {}, map: null, turn: null, qr: true, initiative: null, revision: 0,
    tokens: [
      mob('Дозорный', 10, 4, false, colors[4]),
      mob('Волк', 12, 5, false, colors[5]),
      mob('Вожак', 13, 2, true, colors[4]),
    ],
  };
}

type FormerScene = { postponed?: unknown; engine?: { clock?: { postponed?: unknown } }; initiativeCall?: { muster?: unknown } };
/** Прежние экраны задерживали ход и собирали инициативу без мест. Очередь такого сохранения уже стоит как надо,
 * а незаконченный сбор продолжается обычным: герои там, где стояли. Пишет поверх state. */
export function fromFormer<T>(state: T): T {
  const scenes: unknown = (state as { scenes?: unknown } | null)?.scenes;
  if (Array.isArray(scenes)) for (const scene of scenes as (FormerScene & { id: string } | null)[]) {
    if (!scene) continue;
    delete scene.postponed;
    if (scene.engine?.clock) delete scene.engine.clock.postponed;
    if (scene.initiativeCall) scene.initiativeCall.muster ??= { from: scene.id, stay: true };
  }
  return state;
}

/** Без сохранения стол начинается с показательной карты. */
export function loadCampaign(saved?: Campaign): Campaign {
  if (saved) return fromFormer(saved);
  const { edition, owners, qr, ...board } = demo(), id = randomUUID();
  const scene: Scene = { ...board, id, name: 'Каменная переправа', blank: false, music: null };
  const campaign: Campaign = { edition, owners, qr, activeId: id, selectedId: id, scenes: [scene], soundtrack: null };
  syncRoster(campaign, scene);
  return campaign;
}

export function currentScene(campaign: Campaign, gm = false) {
  return campaign.scenes.find(s => s.id === (gm ? campaign.selectedId : campaign.activeId))!;
}

// The creature being dragged belongs to this map. Everything that acts on the
// hero, fear included, travels with them to other maps.
export function freshHero(hero: Token): Token {
  const copy: Token = {
    ...hero, figure: hero.figure && { ...hero.figure },
    movement: freshMovement(hero.movement!),
  };
  for (const key of freshKeys) delete copy[key];
  delete copy.away;
  delete copy.exiled;
  return copy;
}

type Place = Pick<Scene, 'grid' | 'tokens' | 'fog' | 'terrain' | 'entry'>;
// Count occupied cells in a single pass over the roster. An incoming
// phone without a figure has the same placement rules as a medium hero.
export function spawnCell(scene: Place, token?: Token): Cell | undefined {
  const { cols, rows } = scene.grid ?? defaultGrid;
  if (scene.entry && !token?.hidden) {
    const [first] = entryCells(scene, token);
    if (first !== undefined) return { x: first % cols, y: Math.floor(first / cols) };
  }
  const width = token ? span(token) : 1;
  if (width > cols || width > rows) return;
  const tiny = token && sizeOf(token) === 'tiny';
  const occupied = new Uint8Array(cols * rows);
  for (const other of scene.tokens) {
    if (other.away || other.id === token?.id || !!other.hidden !== !!token?.hidden) continue;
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

function placeArrivals(residents: Token[], arriving: Token[], { grid, fog, terrain, entry }: Omit<Place, 'tokens'>) {
  if (!arriving.length) return true;
  const tokens = [...residents];
  // Plan in size order without changing the roster or the initiative order.
  for (const token of [...arriving].sort(largeFirst)) {
    const cell = spawnCell({ tokens, grid, fog, terrain, entry }, token);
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
  return placeArrivals(large, [...solid.slice(large.length), ...tiny], { grid: board });
}

/** Запуски стоят в конце списка, новая сцена встаёт перед ними. */
export function insertScene({ scenes }: Campaign, scene: Scene, at = scenes.length) {
  const started = scenes.findIndex(s => s.template);
  scenes.splice(scene.template ? scenes.length : started < 0 ? at : Math.min(at, started), 0, scene);
}

/** prep: a draft from the first moment. The heroes neither take its cells nor have to fit on it. */
export function createScene(
  campaign: Campaign, info: LocationInfo, map: string | null, grid?: View['grid'], terrain?: Scene['terrain'], prep?: true,
) {
  const board = grid ?? defaultGrid;
  const party = currentScene(campaign, true).tokens.filter(t => t.kind === 'hero');
  const absent = new Set(party.filter(t => t.away).map(t => t.id));
  const heroes = party.map(freshHero);
  if (prep) heroes.forEach(leave);
  // Whom the GM has put aside needs no place here either.
  const aside = new Set(campaign.aside), present = prep ? [] : heroes.filter(hero => !aside.has(hero.id));
  heroes.filter(hero => aside.has(hero.id)).forEach(leave);
  const tokens: Token[] = [];
  const displaced: Token[] = [];
  for (const hero of present) {
    if (!absent.has(hero.id) && fits(hero, board) && canPlace(tokens, hero)
        && (!terrain?.relief || !spansRelief(terrain.relief, hero, span(hero)))) tokens.push(hero);
    else displaced.push(hero);
  }
  if (!placeArrivals(tokens, displaced, { grid: board, terrain })) {
    if (terrain?.relief ? !placeArrivals([], present, { grid: board, terrain }) : !repack(present, board)) return false;
  }
  const created: Scene = { ...info, tokens: heroes, blank: true, map, grid, turn: null, initiative: null, revision: 0, ...(prep && { prep }) };
  carryParty(currentScene(campaign), created);
  insertScene(campaign, created);
  campaign.selectedId = info.id;
  return true;
}

/** Whether a hero joined, left or changed in something other scenes share. */
export function partyChanged(before: Scene, after: Scene) {
  const heroes = new Map(before.tokens.filter(t => t.kind === 'hero').map(t => [t.id, t]));
  const now = after.tokens.filter(t => t.kind === 'hero');
  const travels = (t: Token) => [partyKeys.map(key => t[key]), t.movement!.speed, t.movement!.speeds, t.movement!.quickRise, t.movement!.freeClimb];
  const effects = (scene: Scene) => scene.engine?.active.filter(a => heroes.has(a.bearer)) ?? [];
  return now.length !== heroes.size || !isDeepStrictEqual(effects(before), effects(after)) || now.some(t => {
    const old = heroes.get(t.id);
    const prior = before.engine?.actors[t.id], unit = after.engine?.actors[t.id];
    return !old || !isDeepStrictEqual(travels(old), travels(t)) || !isDeepStrictEqual(prior, unit);
  });
}

/** Whom the GM has put aside is a hero of the campaign. Somebody who is gone leaves the list too. */
export function trimAside(campaign: Campaign, heroes: { has(id: string): boolean }) {
  const aside = campaign.aside?.filter(id => heroes.has(id)), late = campaign.latecomers?.filter(id => aside?.includes(id));
  if (aside?.length) campaign.aside = aside;
  else delete campaign.aside;
  if (late?.length) campaign.latecomers = late;
  else delete campaign.latecomers;
}

// Figure, position and turn resources belong to a location. Identity, speed and health follow the party.
// What exactly travels is written in fields.ts.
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
    const waits = (hero: Token) => offstage(scene) || !!campaign.aside?.includes(hero.id);
    added.filter(waits).forEach(leave);
    if (!placeArrivals(tokens, added.filter(hero => !hero.away), scene)) return false;
    tokens.push(...added);
    rosters.set(scene, tokens);
  }
  trimAside(campaign, heroes);
  for (const [scene, tokens] of rosters) {
    scene.tokens = tokens;
    let availabilityChanged = false;
    for (const copy of tokens) {
      if (copy.kind !== 'hero') continue;
      const hero = heroes.get(copy.id)!;
      if (!!copy.defeated !== !!hero.defeated) availabilityChanged = true;
      const affected = !isDeepStrictEqual(copy.effects, hero.effects);
      Object.assign(copy, Object.fromEntries(partyKeys.map(key => [key, hero[key]])));
      if (copy.movement!.speed !== hero.movement!.speed || copy.movement!.quickRise !== hero.movement!.quickRise
          || copy.movement!.freeClimb !== hero.movement!.freeClimb || !isDeepStrictEqual(copy.movement!.speeds, hero.movement!.speeds)) {
        copy.movement!.speed = hero.movement!.speed;
        copy.movement!.speeds = hero.movement!.speeds;
        if (hero.movement!.quickRise) copy.movement!.quickRise = true;
        else delete copy.movement!.quickRise;
        if (hero.movement!.freeClimb) copy.movement!.freeClimb = true;
        else delete copy.movement!.freeClimb;
        if (copy.movement!.mode && !canUseMode(copy, copy.movement!.mode)) delete copy.movement!.mode;
        reviseActions(copy);
      } else if (affected && (scene.turn || copy.actions)) reviseActions(copy);
    }
    carryParty(source, scene);
    // Без листа скорость героя хранит фигура, движок помнит свою копию.
    for (const { id, movement, kind } of tokens) if (kind === 'hero' && movement && scene.engine?.actors[id] && !campaign.sheets?.[id])
      scene.engine.actors[id]!.speed.walk = movement.speed;
    syncRoster(campaign, scene, availabilityChanged);
  }
  return true;
}

/** Герои, которых ждали за краем, встают в зону или на открытые клетки. Кто не с нами, остаётся там. false — не помещаются. */
export function arrive(campaign: Campaign, scene: Scene): boolean {
  const { cols, rows } = scene.grid ?? defaultGrid;
  // Without a drawn zone the table seats them in its usual order, from C5.
  const usual = (i: number) => (i % cols - 2 + cols) % cols * rows + (Math.floor(i / cols) - 4 + 4 * rows) % rows;
  const coming = scene.tokens.filter(t => expected(campaign, t)).sort(largeFirst);
  for (const hero of coming.filter(t => !t.master)) {
    const cells = scene.entry ? [] : entryCells(scene, hero).sort((a, b) => usual(a) - usual(b));
    const at = cells.length ? { x: cells[0]! % cols, y: Math.floor(cells[0]! / cols) } : spawnCell(scene, hero);
    if (!at) return false;
    Object.assign(hero, at);
    delete hero.away;
  }
  // Спутнику не нашлось места рядом: он ждёт за краем и группу не держит.
  for (const mate of coming.filter(t => t.master)) {
    const master = scene.tokens.find(t => t.id === mate.master!.id);
    const at = master && !master.away && besideMaster(scene, mate, master);
    if (!at) continue;
    Object.assign(mate, at);
    delete mate.away;
  }
  delete scene.prep;
  syncRoster(campaign, scene);
  return true;
}

/** Здесь идёт бой или стол ждёт решения. */
export const underway = (scene: Scene): boolean =>
  !!(scene.initiative || scene.initiativeCall || scene.waiting);

/** Открыть как заготовку: героев на карте нет. Показанную и ту, где идёт бой, не трогает. */
export function prepare(campaign: Campaign, id: string): void {
  const scene = campaign.scenes.find(s => s.id === id);
  if (!scene || id === campaign.activeId || scene.template || underway(scene)) return;
  scene.prep = true;
  for (const token of scene.tokens) if (token.kind === 'hero') leave(token);
}

/** Everybody on the map, the hidden too: they act like the rest (PHB 2014 p. 189). */
export const rosterIds = (scene: Scene) => scene.tokens.filter(t => (!t.away || t.exiled) && (!t.master || !!t.master.own && takesTurn(scene, t.id))).map(t => t.id);
export const defeatedIds = (scene: Scene) => new Set(scene.tokens.filter(t => t.defeated).map(t => t.id));

export { passTurn } from './battle-queue.ts';

/** Что об очереди знают игроки: ход, раунд и порядок без скрытых. */
export function publicQueue({ tokens, turn, initiative }: Scene): string {
  if (!initiative) return '';
  const hidden = new Set(tokens.filter(t => t.hidden).map(t => t.id));
  return JSON.stringify([turn && hidden.has(turn) ? null : turn, initiative.round, initiative.order.filter(id => !hidden.has(id))]);
}

/** Номер очереди растёт, когда меняется видимая её часть: иначе он выдал бы скрытого. */
export function noteQueue(before: Scene | undefined, after: Scene) {
  if (before && before.revision === after.revision && publicQueue(before) !== publicQueue(after)) after.revision++;
}

/** Keep the active participant and their budget through edits to the roster.
 * noteQueue numbers a change of the roster itself, so that the hidden stay unknown. */
export function syncRoster(campaign: Campaign, scene: Scene, availabilityChanged = false, notes: string[] = []) {
  const ids = rosterIds(scene);
  if (!scene.turn) return;
  if (!scene.initiative) {
    scene.initiative = startInitiative(ids, scene.turn);
    scene.revision++;
    return;
  }
  const known = new Set(scene.initiative.order), { initiative, turn } = reconcileInitiative(scene.initiative, scene.turn, ids, defeatedIds(scene));
  // Пришедший спутник встаёт за хозяином, а не в конец.
  if (initiative && scene.engine && initiative.order.some(id => !known.has(id))) initiative.order = besideMasters(scene.engine, initiative.order);
  const passes = turn !== scene.turn;
  if (availabilityChanged || passes) scene.revision++;
  if (!passes) return void (scene.initiative = initiative);
  passTurn(campaign, scene, { turn, initiative }, false, notes);
  // Следующий мог погибнуть, едва начав ход: его спасбросок от смерти бросает стол. Тогда ходит тот, кто за ним.
  if (!scene.waiting) syncRoster(campaign, scene, false, notes);
}

/** Watches who is out of the fight, whatever has caused it. Each call moves the queues of the scenes
 * where that has changed since the last one, and says if there were any. A hidden creature loses
 * its turn like the rest, but must not raise the public number of the queue. */
export function queuesFrom({ scenes }: Campaign) {
  const known = new Map(scenes.map(s => [s.id, defeatedIds(s)]));
  return (campaign: Campaign, notes: string[] = []) => campaign.scenes.filter(scene => {
    const was = known.get(scene.id), now = defeatedIds(scene);
    known.set(scene.id, now);
    const changed = was ? scene.tokens.filter(t => was.has(t.id) !== now.has(t.id)) : [];
    if (changed.length) syncRoster(campaign, scene, changed.some(t => !t.hidden), notes);
    return changed.length > 0;
  }).length > 0;
}

function copyName(scenes: Scene[], original: string) {
  const taken = new Set(scenes.filter(scene => !scene.template).map(scene => scene.name.toLowerCase()));
  const base = original.replace(/ \(копия(?: \d+)?\)$/i, '');
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' (копия)' : ' (копия ' + i + ')';
    // Leave room within the limit in UTF-16 units without splitting a surrogate pair.
    const name = base.slice(0, maxSceneName - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** Stage a fresh encounter beside the original without interrupting the active table.
 * copies receives the new number of every creature, of what it concentrates on and of every place, under the former one. */
export function copyScene(campaign: Campaign, id: string, copies = new Map<string, string>()) {
  if (id !== campaign.selectedId) return;
  const copy = addCopy(campaign, id, copies);
  if (copy) campaign.selectedId = copy.id;
  return copy?.id;
}

/** A copy from the list of scenes: a draft as well, and the GM stays where he is. */
export function copyDraft(campaign: Campaign, id: string) {
  const copy = addCopy(campaign, id);
  if (!copy) return;
  copy.prep = true;
  for (const token of copy.tokens) if (token.kind === 'hero') leave(token);
  return copy.id;
}

function addCopy(campaign: Campaign, id: string, copies = new Map<string, string>()): Scene | undefined {
  const index = campaign.scenes.findIndex(scene => scene.id === id);
  if (index < 0) return;
  const { terrain, ...source } = campaign.scenes[index]!;
  const copy: Scene = structuredClone(source);
  // Shared until the first edit, like the draft of a command.
  if (terrain) copy.terrain = terrain;
  const mates = new Set(companionsOf(copy).map(t => t.id));
  copy.tokens = copy.tokens.filter(t => !mates.has(t.id));
  copy.id = randomUUID();
  copy.name = copyName(campaign.scenes, copy.name);
  resetCopy(copy);
  // The hero is the same one everywhere. A rage from the original fight must not end here.
  for (const token of copy.tokens) delete token.raging;
  for (const token of copy.tokens) { delete token.actions; delete token.fought; resetMovement(token); }
  const renewed = new Map<string, string>();
  for (const wave of copy.waves ?? []) wave.id = randomUUID();
  // The place of a spell stays in the original, and so does the concentration that has held nothing else.
  const effects = copy.tokens.flatMap(t => t.effects ?? []);
  const idle = new Set(source.field?.flatMap(({ concentration: hold }) => hold && !heldBy(effects, hold).length ? hold : []));
  for (const one of copy.field ?? []) {
    const uid = randomUUID();
    renewed.set(one.uid, uid);
    copies.set(one.uid, uid);
    one.uid = uid;
  }
  const everyone = [...copy.tokens, ...(copy.waves ?? []).flatMap(w => w.tokens)];
  for (const token of everyone) {
    if (token.kind === 'hero') continue;
    const source = token.id;
    token.id = randomUUID();
    copies.set(source, token.id);
    // What a place does to whoever stands inside comes back by itself, from the place of the copy.
    const own = token.effects?.filter(e => !byStanding(e) && !idle.has(e.uid));
    if (own?.length) token.effects = own;
    else delete token.effects;
    for (const { uid, concentration } of token.effects ?? []) {
      renewed.set(uid, randomUUID());
      if (concentration === uid) copies.set(uid, renewed.get(uid)!);
    }
  }
  // New creatures have their own effects from each other. What hangs on a hero is one
  // list for all scenes, so the hero still fears the original creature and not its copy.
  const now = (id: string) => copies.get(id) ?? id;
  for (const token of everyone) {
    if (token.master?.pursuit) token.master.pursuit.target = now(token.master.pursuit.target);
    if (token.master?.intruder) token.master.intruder = now(token.master.intruder);
    if (token.kind === 'mob' && token.effects) token.effects = token.effects.map(e => ({
      ...e, uid: renewed.get(e.uid)!, on: token.id, since: { ...e.since, turn: now(e.since.turn) }, ...(e.from && { from: now(e.from) }),
      ...(e.concentration && { concentration: renewed.get(e.concentration) ?? e.concentration }),
      ...(e.zone && { zone: renewed.get(e.zone) ?? e.zone }),
    }));
  }
  copyBattle(source, copy, now);
  // Copied while the heroes were choosing their places: a draft again.
  if (copy.tokens.some(t => expected(campaign, t))) {
    copy.prep = true;
    for (const token of copy.tokens) if (token.kind === 'hero') leave(token);
  }
  insertScene(campaign, copy, index + 1);
  return copy;
}

/** Compare both neighbours in their original order so a delayed click can't undo a swap.
 * Started copies are listed inside their drafts and don't count. */
export function reorderScene(campaign: Campaign, before: string, after: string) {
  const { scenes } = campaign;
  const drafts = scenes.filter(scene => !scene.template);
  const index = drafts.findIndex(scene => scene.id === before);
  if (index < 0 || drafts[index + 1]?.id !== after) return false;
  const [a, b] = [scenes.indexOf(drafts[index]!), scenes.indexOf(drafts[index + 1]!)];
  [scenes[a], scenes[b]] = [scenes[b]!, scenes[a]!];
  return true;
}
