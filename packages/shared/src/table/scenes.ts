import { z } from 'zod';
import type { Token } from './protocol.ts';
import type { Side } from './footprint.ts';
import type { Origin } from './bestiary.ts';

const id = z.uuid();
const at = z.strictObject({ x: z.int().min(0), y: z.int().min(0) });
const ids = z.array(id).max(500).refine(list => new Set(list).size === list.length);
/** The round a wave arrives on. null waits for the button. */
export const waveRound = z.int().min(2).max(999).nullable();
/** Editor limit for one scene. */
export const maxWaves = 32;

/** A stroke over the cells where heroes enter, or where one can hide. */
export const zoneCommand = z.object({
  type: z.literal('zone'), layer: z.enum(['entry', 'cover']), on: z.boolean(), mapRevision: z.int().nonnegative(),
  shape: z.strictObject({
    kind: z.enum(['brush', 'rect']), points: z.array(at).min(1).max(2000), radius: z.int().min(0).max(5),
  }),
});
/** wave: null adds a wave, its number returns in ack.id. remove takes it away together with its mobs. */
export const waveCommand = z.object({
  type: z.literal('wave'), wave: id.nullable(), round: waveRound, remove: z.literal(true).optional(),
});
/** Mobs from the map into a wave, between waves, or back onto the map (null). */
export const assignWave = z.object({ type: z.literal('assignWave'), ids: ids.min(1), wave: id.nullable() });
export const callWave = z.object({ type: z.literal('callWave'), wave: id });
/** One more of the same on the nearest free cell, on the map or in the same wave. Its number returns in ack.id. */
export const cloneMob = z.object({ type: z.literal('cloneMob'), mob: id });
/** «Не считать»: too weak to change the outcome of the fight, see difficulty.ts of Core. On the map and in the waves. */
export const minorMobs = z.object({ type: z.literal('minorMobs'), ids: ids.min(1), on: z.boolean() });
/** The GM's own mob as the library has it now, for its figures in a fight that has begun. scene: that fight, whatever is open. */
export const renewMob = z.object({ type: z.literal('renewMob'), scene: id, mob: id });
export const startScene = z.object({ type: z.literal('startScene'), id });
export const placeHero = z.object({ type: z.literal('placeHero'), id, at, call: id });
/** The whole list of the surprised, before the fight begins. */
export const surpriseCommand = z.object({ type: z.literal('surprise'), call: id, ids });

/** number: «Волна 3», the same from the preparation to the arrival, whatever has come or been taken away before it. */
export type Wave = { id: string; number: number; round: number | null; tokens: Token[] };
/** Numbers for those that have none yet or somebody else's: the first in the list keeps it, the others go on after all of them.
 * top: the highest number that has already come. */
export function numberWaves(waves: (Pick<Wave, 'id'> & { number?: number })[], top = 0): void {
  const taken = new Set<number>();
  for (const wave of waves) {
    if (!wave.number || taken.has(wave.number)) wave.number = Math.max(top, ...waves.map(w => w.number ?? 0)) + 1;
    taken.add(wave.number);
  }
}
/** What everybody sees while the heroes take their places. */
export type Muster = {
  call: string;
  /** Free cells, a mask like the fog. */
  zone?: string;
  heroes: (Pick<Token, 'id' | 'name' | 'color' | 'portrait' | 'figure'> & {
    state: 'place' | 'roll' | 'ready'; total?: number;
  })[];
};

/** The kind of a mob: the GM's own template, an SRD entry, or the name without its number. */
export function kindOf({ name, origin, stats }: Pick<Token, 'name' | 'origin' | 'stats'>) {
  if (origin) return 'origin:' + origin.id;
  const srd = stats?.creature?.srd;
  return srd ? 'srd:' + srd : 'name:' + name.replace(/\s+\d+$/, '');
}

/** Under what the group keeps what it has learnt of this mob, the first one takes what is new. While the kind is secret (guise) the lessons
 * are about the guise itself, and afterwards they stay beside those about the kind. */
export function lessonsOf(token: Pick<Token, 'name' | 'origin' | 'stats'> & { guise?: boolean }): string[] {
  const own = ('guise:' + unnumbered(token.name)).slice(0, 120);
  return token.guise ? [own] : [kindOf(token), own];
}

/** One mob of a scene in the list: the small map, «кто враги», «в каких сценах стоит мой моб». portrait is the picture of the GM. */
export type Piece = Pick<Token, 'id' | 'name' | 'x' | 'y' | 'color'> & { span: number; side: Side; hidden?: true; wave?: string; srd?: string;
  origin?: Origin; art?: string; portrait?: string; /** «3». Nobody knows it of an attack-less figure of the former screens. */ cr?: string; minor?: true;
  /** In a fight that has begun: the mob has got other numbers or actions since. */ stale?: true };
/** A scene for the page of scenes. GM only. ground: what lies under the figures, image: the place of the picture in cells. */
export type SceneBoard = { id: string; cols: number; rows: number; pieces: Piece[]; /** In their order, the empty ones too. */ waves?: Pick<Wave, 'id' | 'number'>[];
  ground: 'map' | 'drawn' | 'bare'; image?: { key: string; x: number; y: number; w: number; h: number } };

const numbered = /\s\d+$/;
/** Имя без номера: «Волк 2» — «Волк». */
export const unnumbered = (name: string) => name.replace(numbered, '');
/** Первый свободный номер: «Волк 2». */
export function freeNumber(base: string, from: number, taken: ReadonlySet<string>): string {
  for (let n = from; ; n++) {
    const suffix = ' ' + n;
    // The same cut as for a batch of mobs. A third digit still has to fit into 32.
    const name = base.slice(0, Math.min(29, 32 - suffix.length)).trimEnd() + suffix;
    if (!taken.has(name)) return name;
  }
}
/** Одинаковые имена получают номера: «Волк 1», «Волк 2». Готовый номер остаётся за своим мобом, новичок рядом с ним берёт свободный.
 * Номер видят игроки, поэтому открытых считаем отдельно: рядом со спрятанным волком стоит просто «Волк», а спрятанный — «Волк 2».
 * The draft keeps the plain names: the editor shows the numbers, the table gives them when the scene is shown or the fight begins. */
export function mobNames(open: readonly Pick<Token, 'id' | 'name'>[], secret: readonly Pick<Token, 'id' | 'name'>[]): Map<string, string> {
  const names = new Map<string, string>(), taken = new Set([...open, ...secret].map(m => m.name)), plain = new Set<string>();
  const repeated = new Set(open.map(m => m.name).filter((name, i, all) => all.indexOf(name) !== i));
  // «Волк 1» has a number already, another «Волк» next to it needs one as well.
  const counted = new Set(open.filter(m => numbered.test(m.name)).map(m => unnumbered(m.name)));
  function number({ id, name: base }: Pick<Token, 'id' | 'name'>, from: number) {
    const name = freeNumber(base, from, taken);
    taken.add(name);
    names.set(id, name);
  }
  for (const mob of open) {
    if (numbered.test(mob.name)) continue;
    plain.add(mob.name);
    if (repeated.has(mob.name) || counted.has(mob.name)) number(mob, 1);
  }
  for (const mob of secret) {
    if (numbered.test(mob.name)) continue;
    if (plain.has(mob.name) || counted.has(mob.name)) number(mob, 2);
    else plain.add(mob.name);
  }
  return names;
}
