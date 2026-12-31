import { freshMovement } from '@vtt/shared/table/movement-speed.ts';
import { randomUUID } from 'node:crypto';
import { startingHealth } from '@vtt/shared/table/health.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { defaultGrid, inBounds, maxAxis, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import { freeNumber } from '@vtt/shared/table/scenes.ts';
import { erased } from '@vtt/shared/table/terrain.ts';
import { creatureDrops, everyone } from './fields.ts';
import { deployment } from './figures.ts';
import type { Campaign, Scene } from './locations.ts';
import { quietly, replaceMap } from './maps.ts';
import { deal } from './mob-names.ts';
import { renewInFight } from './mob-shelf.ts';
import type { Handlers } from './modules.ts';
import { enroll } from './queue.ts';
import { waveBoard, waveOf } from './waves.ts';

/* The preparation: scenes that nobody at the table sees yet. The commands are the ones of the open map, here stands what
 * tells one from the other and what only the editor needs. */

/** What changes a map or whoever stands on it, and no fight. */
const edits: ReadonlySet<string> = new Set<Command['type']>([
  'add', 'cloneMob', 'minorMobs', 'edit', 'figure', 'reveal', 'hide', 'group', 'remove', 'move', 'health', 'defeat', 'effect', 'wave', 'assignWave',
  'terrain', 'fog', 'lighting', 'mark', 'area', 'zone', 'place', 'map', 'calibrate', 'takeMap', 'erase',
]);
const lists: ReadonlySet<string> = new Set<Command['type']>(['createScene', 'updateScene', 'copyScene', 'reorderScene', 'deleteScene']);

/** Goes on while the players look at a picture: they see none of it before the map returns. */
export function preparing({ activeId }: Campaign, scene: Scene, cmd: Command): boolean {
  if (cmd.type === 'selectScene') return true;
  if (cmd.type === 'updateScene') return cmd.id !== activeId || !cmd.map && !cmd.calibration;
  if (lists.has(cmd.type)) return true;
  // The rules of movement belong to the whole campaign.
  if (cmd.type === 'terrain' && cmd.change.kind === 'rules') return false;
  // A fight under the picture takes the new numbers too: the players see none of them.
  return cmd.type === 'renewMob' || scene.id !== activeId && edits.has(cmd.type);
}

type Entry = { id: string; n: number; cause: string; label: string; by: string; scene?: string; round?: number; locked?: string; undoes?: string; touched: string[] };
/** The last edit of the open scene and of the list of scenes. Never a blow, and never another scene.
 * entries: of the present game, oldest first. */
export function prepUndo(entries: readonly Entry[], undone: ReadonlySet<string>, scene: string): Pick<View, 'sceneUndo' | 'sceneRedo' | 'listUndo'> {
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  /** An undo is about what it has undone, however many times over. */
  const about = (entry: Entry): Entry | undefined => entry.undoes === undefined ? entry : byId.has(entry.undoes) ? about(byId.get(entry.undoes)!) : undefined;
  function here(entry: Entry) {
    const it = about(entry);
    // The number of the round is there only while a fight goes on.
    return !!it && it.by === 'gm' && (it.cause === 'updateScene' ? it.touched.includes(scene) : it.scene === scene && it.round === undefined && edits.has(it.cause));
  }
  const open = (entry: Entry) => !entry.locked && !undone.has(entry.id);
  const named = ({ id, label }: Entry) => ({ id, label });
  const own = entries.filter(here), last = own.findLast(entry => entry.undoes === undefined);
  const back = own.findLast(entry => entry.undoes !== undefined && open(entry) && !!about(entry) && undone.has(about(entry)!.id));
  const undo = own.findLast(entry => entry.undoes === undefined && open(entry)), redo = back && back.n > (last?.n ?? 0) ? about(back) : undefined;
  const list = entries.findLast(entry => entry.undoes === undefined && open(entry) && entry.by === 'gm' && lists.has(entry.cause));
  return {
    sceneUndo: undo && named(undo), sceneRedo: redo && { id: back!.id, label: redo.label }, listUndo: list && { ...named(list), cause: list.cause },
  };
}

/** The picture of another scene with its grid and what is drawn on it. Its creatures, fog, entrance and cover stay there. */
export function takeMap(campaign: Campaign, scene: Scene, from: string, trim?: true) {
  const source = campaign.scenes.find(s => s.id === from);
  if (!source || source === scene || !source.asset && !source.map) return 'stale';
  return replaceMap(scene, source.map, source.grid && structuredClone(source.grid), source.asset, undefined, undefined, quietly(campaign, scene, trim), source);
}

/** Another one of the same: whole, rested and under the same name. The table numbers them when the scene is shown.
 * In a fight that goes on already it gets its number and its place in the queue at once. */
export const handlers: Handlers = {
  takeMap({ context, from, revision, trim }, { campaign, scene, seat }) {
    if (seat.role !== 'gm') return 'access';
    if (context !== scene.id) return 'sceneChanged';
    return revision === (scene.mapRevision ?? 0) ? takeMap(campaign, scene, from, trim) : 'stale';
  },
  erase(cmd, { campaign, scene, seat }) {
    if (seat.role !== 'gm') return 'access';
    if (cmd.context !== scene.id) return 'sceneChanged';
    if (scene.waiting) return 'pending';
    if (cmd.revision !== (scene.terrainRevision ?? 0) || cmd.mapRevision !== (scene.mapRevision ?? 0)) return 'stale';
    // What the players see of the fog changes only by a decision about the fog, see BrushPanel.draft.
    if (cmd.fog && scene.id === campaign.activeId) return 'access';
    const board = scene.grid ?? defaultGrid, { terrain, entry, cover, fog } = scene;
    if (!cmd.points.every(p => inBounds(p, board))) return 'invalid';
    const left = erased({ terrain, entry, cover, fog }, board, cmd), relief = left.terrain?.relief;
    if (relief && scene.tokens.some(t => !t.away && spansRelief(relief, t, span(t)))) return 'fit';
    for (const key of ['entry', 'cover', 'fog'] as const) {
      if (left[key] === undefined) delete scene[key];
      else scene[key] = left[key];
    }
    scene.terrain = left.terrain;
    scene.terrainRevision = cmd.revision + 1;
    if (fog !== left.fog) scene.fogRevision = (scene.fogRevision ?? 0) + 1;
  },
  minorMobs({ ids, on }, { scene, seat }) {
    if (seat.role !== 'gm') return 'access';
    const named = new Set(ids), mobs = everyone(scene).filter(t => t.kind === 'mob' && named.has(t.id));
    if (mobs.length !== ids.length) return 'stale';
    for (const mob of mobs) if (on) mob.minor = true; else delete mob.minor;
  },
  renewMob({ scene: id, mob }, { campaign, seat, shelf, image, notes }) {
    if (seat.role !== 'gm') return 'access';
    const fight = campaign.scenes.find(s => s.id === id);
    if (!fight) return 'sceneChanged';
    // A blow that waits for an answer is counted by the numbers it was begun with.
    if (fight.waiting) return 'pending';
    const result = renewInFight(fight, mob, shelf, image, campaign.strictness !== 'off');
    if (!result) return 'stale';
    const { renewed, stuck } = result;
    if (renewed) notes.push(shelf.find(mob)!.face.name + ': бой взял новые числа и действия');
    if (stuck.length) notes.push('Остались прежними: ' + stuck.map(({ name }) => name).join(', '));
    return { stuck };
  },
  cloneMob({ mob }, { campaign, scene, seat }) {
    if (seat.role !== 'gm') return 'access';
    const wave = waveOf(scene, mob), list = wave ? wave.tokens : scene.tokens, source = list.find(t => t.id === mob);
    if (source?.kind !== 'mob') return 'access';
    if (list.length >= maxAxis ** 2) return 'full';
    const at = deployment(wave ? waveBoard(scene, wave) : scene, source, 1, campaign.strictness !== 'off', true);
    if (typeof at === 'string') return at === 'full' ? 'fit' : at;
    const copy: Token = { ...structuredClone(source), ...at[0]!, id: randomUUID(), name: source.name.replace(/\s+\d+$/, ''), 
      movement: freshMovement(source.movement!) };
    for (const key of creatureDrops) delete copy[key];
    for (const key of ['defeated', 'effects', 'actions', 'lowered'] as const) delete copy[key];
    copy.health = startingHealth(source.health?.max ?? null);
    if (scene.initiative || scene.initiativeCall) {
      const all = [scene.tokens, ...(scene.waves ?? []).map(w => w.tokens)].flat();
      deal(copy, freeNumber(copy.name, 2, new Set(all.map(t => t.name))));
    }
    list.push(copy);
    // A wave rolls when it comes.
    if (!wave) enroll(campaign, scene, [copy.id]);
    return { id: copy.id };
  },
};
