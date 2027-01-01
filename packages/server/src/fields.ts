import { border, seesBorder } from '@garizs/dnd-core/data/borderStep';
import { recentForms } from '@garizs/dnd-core/data/forms';
import { limitSight } from '@garizs/dnd-core/engine/sources';
import { battleBook } from './battle-world.ts';
import { veiled, visionWith } from '@garizs/dnd-core/influence';
import { senseless } from '@garizs/dnd-core/data/states';
import { isEffectList, isFieldList, plainEffect, plainPlace } from '@garizs/dnd-core/legacy';
import { damageTypes } from '@garizs/dnd-core/items';
import type { ActiveEffect, Creature, OnField } from '@garizs/dnd-core/mechanic';
import { isCreature, plainCreature } from '@garizs/dnd-core/mob';
import { z } from 'zod';
import { marked, statesOf } from '@vtt/shared/table/effects.ts';
import { movementState } from '@vtt/shared/table/movement-speed.ts';
import { lighting } from '@vtt/shared/table/lighting.ts';
import { formulaLimit, rollCommand } from '@vtt/shared/table/dice.ts';
import { diceMode, habitCommand, monsterKind, moodLimit, studyPart } from '@vtt/shared/table/field.ts';
import { groupCommand } from '@vtt/shared/table/groups.ts';
import { healthLimit } from '@vtt/shared/table/health.ts';
import { lairTextLimit, maxLair } from '@vtt/shared/table/legends.ts';
import { initiativeResult } from '@vtt/shared/table/collection.ts';
import { maxWalls, strictness, wall } from '@vtt/shared/table/terrain.ts';
import { reliefSchema } from '@vtt/shared/table/relief.ts';
import { creature, figureOrigin, hand } from '@vtt/shared/table/bestiary.ts';
import { figure, span } from '@vtt/shared/table/footprint.ts';
import { maxWaves, numberWaves, waveRound, type Wave } from '@vtt/shared/table/scenes.ts';
import { dossier, reveal } from '@vtt/shared/table/reveal.ts';
import { markChange } from '@vtt/shared/table/marks.ts';
import { deathSaves, everHeroes, storedProfile, profileId, sessionResult, transferId, type HeroProfile, type SessionResult } from '@vtt/shared/table/profile.ts';
import { area, beatOrder, camera, cell, colors, grid, maxAxis, maxSceneName, maxSceneNote, nickname, type Token } from '@vtt/shared/table/protocol.ts';
import { restMark, restRecord, type RestRecord } from '@vtt/shared/table/rest.ts';
import { slotLevels, slotLimit } from '@vtt/shared/table/slots.ts';
import { youtubeTrack } from '@vtt/shared/table/youtube.ts';
import type { Undo } from './changes.ts';
import { battleState, battleUndo } from './battle-state.ts';
import type { Campaign, Scene } from './locations.ts';

/* The only description of what a campaign consists of. The archive, backup
 * points, the readiness check, the other scenes of a hero, the copy of a scene,
 * the cache of sight and the undo of any journal entry are all built from these
 * lists. A field missing here does not compile, and a test that saves one fails. */

type Common = {
  /** The strict form inside a campaign ZIP. null never leaves this table: keys, unfinished decisions. */
  zip: z.ZodType | null;
  /** The value is the hash of a picture (with its longest data URL) or of a tiled map. */
  image?: { limit: number; label: string };
  map?: { label: string };
  /** A return to a save leaves it as it is now. Without this it goes back together with everything else. */
  back?: 'now';
};
/** How the journal returns it, and what it is called when it cannot: «Гоблин: хиты изменили позже». */
type Undoable = { undo: Undo; label?: string };
/** Only raises. A late command holds the number it has seen. */
type Counter = { counter?: true };
type TokenField = Common & Counter & Undoable & {
  who: 'all' | 'hero' | 'mob';
  /** party: one value in every scene. scene: each scene has its own, a new one starts
   * from a copy. fresh: a new scene starts without it. parts: see locations.ts. */
  hero: 'party' | 'scene' | 'fresh' | 'parts';
  /** What a creature takes into the copy of a scene. */
  copy: 'keep' | 'drop';
  /** What of it decides who sees whom. */
  sight: ((token: Token) => unknown) | false;
  /** Where it returns to the personal sheet when the hero goes home. */
  result: (keyof SessionResult)[] | false;
  /** The counter a command must hold to change it. */
  revises?: 'healthRevision' | 'inspirationRevision' | 'figureRevision' | 'revealRevision' | 'slots' | 'actions';
};
type SceneField = Common & Counter & Undoable & {
  revises?: 'revision' | 'mapRevision' | 'terrainRevision' | 'lightingRevision' | 'fogRevision' | 'markRevision' | 'cameraRevision' | 'areaRevision'
    | 'fieldRevision' | 'battleRevision';
  /** Tied to the cells of one map. Never returned onto another. */
  geometry?: true;
  copy: 'keep' | 'drop' | { value: unknown } | { pick(scene: Scene): unknown };
  sight: ((scene: Scene) => unknown) | false;
};
export type Binding = NonNullable<Campaign['sheets']>[string];
type All<T, Field> = { [K in keyof Required<T>]: Field };

const id = z.uuid();
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const revision = count.lt(Number.MAX_SAFE_INTEGER);
const flag = z.boolean().optional();
const name = (limit: number) => z.string().min(1).max(limit).refine(s => s === s.trim());
const cells = maxAxis ** 2;
const mask = z.string().max(Math.ceil(cells / 4));
const music = youtubeTrack.strict().nullable();

// Check sizes before descending into entries. A Zod record alone silently
// drops "__proto__", which must not pass as a valid id in an archive.
const list = <T extends z.ZodType>(item: T, limit: number) =>
  z.custom<z.input<T>[]>(v => Array.isArray(v) && v.length <= limit).pipe(z.array(item));
function record<T extends z.ZodType>(key: z.ZodType<string, string>, item: T, limit: number) {
  const schema = z.record(key, item);
  return z.custom<z.input<typeof schema>>(v => !!v && typeof v === 'object' && !Array.isArray(v)
    && !Object.hasOwn(v, '__proto__') && Object.keys(v).length <= limit).pipe(schema);
}

const points = count.max(healthLimit);
const health = z.strictObject({ current: points, max: points, temp: points })
  // A migrated 0/0 denotes an unknown maximum.
  .refine(h => h.current <= h.max && (h.max > 0 || !h.temp));
const slot = z.strictObject({
  level: count.min(1).max(slotLevels), max: count.min(1).max(slotLimit), current: count.max(slotLimit),
}).refine(s => s.current <= s.max);
const slots = z.strictObject({
  revision, levels: list(slot, slotLevels).refine(rows => rows.every((row, i) => !i || rows[i - 1]!.level < row.level)),
});
// A profile can grant at most one additional action per ability (256 cards).
const extraLimit = 256;
const actions = z.strictObject({
  action: z.enum(['used', 'dash', 'disengage']).nullable(), dashes: count.positive().max(1 + extraLimit).optional(),
  limited: flag, disengaged: flag, dashed: count.positive().max(extraLimit).optional(),
  interaction: flag, ready: z.enum(['pending', 'released']).optional(),
  bonus: z.boolean(), reaction: z.boolean(), revision,
}).refine(a => !a.dashes || a.action === 'dash' || a.action === 'disengage')
  .refine(a => !a.ready || (!!a.action && (a.ready !== 'released' || a.reaction)));
/** SRD 5.1, Monsters: Multiattack, Recharge and Limited Usage. */
const creatureSpent = z.strictObject({
  left: list(z.strictObject({ id: profileId, n: count.max(99) }), 24).optional(),
  recharging: list(profileId, 64).optional(), perDay: record(profileId, count.max(99), 64).optional(),
  legendary: count.max(99).optional(), lair: z.strictObject({ round: count, id: profileId }).optional(),
});

const portrait = { limit: 160_000, label: 'Портрет' };
const picture = { limit: 3_500_000, label: 'Фон' };
const spent = { cost: 'value' } as const;
const walked = { cost: 'value', move: true } as const;
const own = { who: 'all', hero: 'scene', copy: 'keep', sight: false, result: false, undo: 'value' } as const;
const shared = { ...own, hero: 'party' } as const;
const place = { ...own, undo: { group: 'place' }, revises: 'actions' } as const;
export const tokenFields = {
  id: { ...own, zip: id, sight: t => t.id, undo: false },
  kind: { ...own, zip: z.enum(['hero', 'mob']), sight: t => t.kind, undo: false },
  x: { ...place, zip: cell.shape.x, sight: t => t.x },
  y: { ...place, zip: cell.shape.y, sight: t => t.y },
  away: { ...place, zip: z.literal(true).optional(), sight: t => t.away },
  exiled: { ...place, zip: z.literal(true).optional(), sight: t => t.exiled },
  name: { ...shared, zip: name(32), label: 'имя' },
  color: { ...shared, zip: z.enum(colors), label: 'цвет' },
  portrait: { ...shared, zip: hash.nullable(), image: portrait, label: 'портрет' },
  reach: { ...shared, zip: count.max(999).optional(), label: 'досягаемость' },
  health: { ...shared, zip: health.optional(), result: ['hp'], label: 'хиты', revises: 'healthRevision',
    undo: { parts: { current: 'amount', max: 'value', temp: 'amount' } } },
  healthRevision: { ...shared, zip: revision.optional(), copy: 'drop', counter: true, undo: false },
  defeated: { ...shared, zip: flag, sight: t => t.defeated, label: 'отметку поражения' },
  died: { ...shared, zip: count.optional(), sight: t => t.died, revises: 'healthRevision' },
  // A hero with a sheet keeps these in the profile.
  deathSaves: { ...shared, who: 'hero', zip: deathSaves.optional(), result: ['deathSaves'], revises: 'healthRevision' },
  deathRoll: { ...shared, who: 'hero', zip: count.min(1).max(20).optional(), revises: 'healthRevision' },
  deathTotal: { ...shared, who: 'hero', zip: z.int().optional(), revises: 'healthRevision' },
  deathWait: { ...own, who: 'hero', hero: 'fresh', zip: z.literal(true).optional(), revises: 'healthRevision' },
  chance: { ...own, who: 'hero', hero: 'fresh', zip: z.enum(['deathSaved', 'stabilized', 'fell']).optional(), revises: 'healthRevision' },
  // A creature has them only after its first spell, and starts a new fight with all of them.
  slots: { ...shared, copy: 'drop', zip: slots.optional(), result: ['slotsUsed'], label: 'ячейки', revises: 'slots', undo: {
    parts: { levels: { rows: row => row.level, parts: { max: 'value', current: spent } } }, empty: { revision: 0, levels: [] } } },
  inspiration: { ...shared, who: 'hero', zip: flag, result: ['inspiration'], label: 'Вдохновение', revises: 'inspirationRevision' },
  inspirationRevision: { ...shared, who: 'hero', zip: revision.optional(), counter: true, undo: false },
  movement: { ...own, hero: 'parts', zip: movementState, label: 'скорость', revises: 'actions', undo: { parts: {
    speed: 'value', speeds: 'value', quickRise: 'value', freeClimb: 'value', dragging: 'value', towing: 'value', mode: 'value', spent: walked, odd: walked, byMode: walked, been: 'value' } } },
  actions: { ...own, hero: 'fresh', zip: actions.optional(), label: 'действия', revises: 'actions', undo: {
    parts: { action: spent, dashes: spent, disengaged: spent, dashed: spent, bonus: spent, reaction: spent, interaction: spent, ready: spent },
    empty: { action: null, bonus: false, reaction: false, revision: 0 } } },
  spent: { ...own, who: 'mob', copy: 'drop', zip: creatureSpent.optional(), undo: spent, revises: 'actions' },
  lair: { ...own, who: 'mob', zip: list(z.strictObject({ id: profileId, text: z.string().min(1).max(lairTextLimit) }), maxLair).optional(), label: 'действия логова' },
  took: { ...own, who: 'mob', copy: 'drop', zip: list(z.enum(damageTypes), damageTypes.length).optional(), revises: 'healthRevision' },
  rageClock: { ...own, who: 'hero', hero: 'fresh', copy: 'drop', zip: z.uuid().optional() },
  rageDC: { ...shared, who: 'hero', zip: z.int().min(10).optional() },
  fought: { ...own, who: 'hero', hero: 'fresh', copy: 'drop', zip: z.literal(true).optional() },
  raging: { ...own, who: 'hero', hero: 'fresh', zip: z.union([z.boolean(), z.literal('deathless')]).optional(), label: 'ярость', revises: 'actions' },
  // A hero carries the same ones from scene to scene. Only marked unconsciousness closes the eyes here.
  effectOrder: { ...own, hero: 'fresh', copy: 'drop', label: 'порядок эффектов', zip: list(beatOrder, 6).optional() },
  effects: { ...shared, label: 'эффекты', revises: 'actions', undo: { rows: (e: ActiveEffect) => e.uid },
    sight: t => t.effects?.length && [statesOf(marked(t)).includes(senseless), visionWith(t.effects, t.id), limitSight(battleBook, t.effects), border(t)?.sight, seesBorder(t), veiled(t.effects, t.id)], result: ['conditions', 'exhaustion', 'concentration', 'effects'],
    zip: z.custom<ActiveEffect[]>(isEffectList).transform(list => list.map(plainEffect)).optional() },
  figure: { ...own, zip: figure.optional(), sight: span, label: 'размер и сторону', revises: 'figureRevision' },
  size: { ...shared, zip: figure.shape.size.optional(), sight: span, label: 'размер', revises: 'figureRevision' },
  figureRevision: { ...own, zip: revision.optional(), counter: true, undo: false },
  hidden: { ...own, who: 'mob', zip: flag, sight: t => t.hidden, label: 'видимость' },
  origin: { ...own, who: 'mob', zip: figureOrigin.optional(), label: 'заготовку' },
  // Hit points, attacks and defences of a mob of the GM's own as they were when it was put here: see mob-shelf.ts.
  record: { ...own, who: 'mob', zip: z.custom<Creature>(isCreature).transform(plainCreature).optional(), label: 'запись моба' },
  // The marks go back together with the values they are about, so neither has a word of its own for the GM.
  hand: { ...own, who: 'mob', zip: hand.optional(), undo: { record: 'value' } },
  lowered: { ...own, who: 'mob', zip: z.strictObject({ above: points, of: points }).optional() },
  // Read once and for all: an undo does not make the players forget the number.
  named: { ...own, who: 'mob', copy: 'drop', zip: z.literal(true).optional(), undo: false },
  // Says something only next to the name it has made, so an undo of the name needs no undo of this.
  dealt: { ...own, who: 'mob', zip: z.strictObject({ of: name(32), n: count.positive() }).optional(), undo: false },
  minor: { ...own, who: 'mob', zip: z.literal(true).optional(), label: 'отметку «Не считать»' },
  master: { ...own, who: 'mob', zip: z.strictObject({ id: z.uuid(), rule: profileId, intruder: id.nullish(), pursuit: z.strictObject({ target: id, saveFeet: count }).optional(), own: z.literal(true).optional(), continues: z.literal(true).optional(), fades: z.literal(true).optional(), timed: z.literal(true).optional(), gone: z.literal(true).optional(), loose: z.literal(true).optional(), last: z.literal(true).optional() }).optional(), label: 'хозяина' },
  group: { ...own, who: 'mob', zip: groupCommand.shape.name.unwrap().optional(), label: 'группу' },
  stats: { ...own, who: 'mob', label: 'параметры', undo: { parts: { ac: 'value', note: 'value', creature: 'value' } }, zip: z.strictObject({
    ac: count.max(999).nullable(), note: z.string().max(400), creature: creature.optional() }).optional() },
  reveal: { ...own, who: 'mob', zip: reveal.optional(), label: 'карточку', revises: 'revealRevision', undo: { record: 'value', optional: true } },
  revealRevision: { ...own, who: 'mob', zip: revision.optional(), counter: true, undo: false },
  dossier: { ...own, who: 'mob', zip: dossier.optional(), label: 'карточку', revises: 'revealRevision', undo: { record: 'value', optional: true } },
  // How the player of this hero likes to play. Nothing to undo.
  chase: { ...shared, who: 'hero', zip: habitCommand.shape.chase, undo: false },
  dice: { ...shared, who: 'hero', zip: diceMode.optional(), undo: false },
  forms: { ...shared, who: 'hero', zip: list(profileId, recentForms).optional(), undo: false },
  hiddenFrom: { ...own, hero: 'fresh', copy: 'drop', zip: list(id, 2 * cells).optional(), label: 'скрытность' },
  mood: { ...own, who: 'mob', copy: 'drop', zip: z.string().min(1).max(moodLimit).optional(), label: 'намерение' },
  moodTo: { ...own, who: 'mob', copy: 'drop', zip: z.strictObject({ at: count, heroes: list(id, cells) }).optional() },
  // Built for the view, never part of the saved state.
  enemy: { ...own, zip: null, undo: false },
  art: { ...own, zip: null, undo: false },
  mine: { ...own, zip: null, undo: false },
  guise: { ...own, zip: null, undo: false },
  ethereal: { ...own, zip: null, undo: false },
  aloft: { ...own, zip: null, undo: false },
  states: { ...own, zip: null, undo: false },
  exhausted: { ...own, zip: null, undo: false },
  laid: { ...own, zip: null, undo: false },
  stable: { ...own, zip: null, undo: false },
  inBright: { ...own, zip: null, undo: false },
  lit: { ...own, zip: null, undo: false },
  wards: { ...own, zip: null, undo: false },
  fearSource: { ...own, zip: null, undo: false },
  sneaking: { ...own, zip: null, undo: false },
  escapes: { ...own, zip: null, undo: false },
  grips: { ...own, zip: null, undo: false },
  orders: { ...own, zip: null, undo: false },
  noTeleport: { ...own, zip: null, undo: false },
  activeMagic: { ...own, zip: null, undo: false },
} satisfies All<Token, TokenField>;

const kept = { copy: 'keep', sight: false, undo: 'value' } as const;
const dropped = { ...kept, copy: 'drop' } as const;
const counted = { ...kept, zip: revision.optional(), counter: true, undo: false } as const;
const board = { ...kept, undo: { group: 'board' }, revises: 'mapRevision' } as const;
const fight = { undo: { group: 'fight' }, revises: 'revision' } as const;
const every = { record: 'value' } as const, some = { record: 'value', optional: true } as const;
const zone = { ...kept, zip: mask.optional(), geometry: true, undo: { mask: false } } as const;
const piece = z.strictObject(shape(tokenFields));
/** The number of a wave. */
const wave = revision.positive();
/** A mob of a wave goes back field by field, like one on the map: its own mob may have been edited since. It has no turn, so nothing
 * there has been paid for, and its cell is its own business. */
const waiting: Record<string, Undo> = Object.fromEntries(Object.entries(tokenFields as Record<string, Undoable>).flatMap(([key, { undo }]) =>
  undo ? [[key, typeof undo === 'object' && ('group' in undo || 'cost' in undo) ? 'value' : undo]] : []));
/** What the GM has drawn belongs to the map. A spell ends together with the fight it was cast in, and the
 * heroes of the copy have not met the hidden places yet. */
function drawnPlaces({ field = [] }: Scene): OnField[] | undefined {
  const own = field.filter(one => one.from === undefined).map(({ known, ...one }) => one);
  return own.length ? own : undefined;
}
export const sceneFields = {
  engine: { ...dropped, zip: battleState.optional(), label: 'бой', revises: 'battleRevision', undo: battleUndo, sight: s => s.battleRevision },
  waiting: { ...dropped, zip: null, undo: false },
  checks: { ...dropped, zip: null, undo: false },
  battleRevision: { ...counted, copy: 'drop' },
  id: { ...kept, zip: id, undo: false },
  name: { ...kept, zip: name(maxSceneName), label: 'название' },
  music: { ...kept, zip: music, label: 'музыку' },
  note: { ...kept, zip: z.string().min(1).max(maxSceneNote).optional(), label: 'заметку мастера' },
  blank: { ...kept, zip: z.boolean() },
  map: { ...board, zip: hash.nullable(), image: picture },
  asset: { ...board, zip: hash.optional(), map: { label: 'Карта' } },
  grid: { ...board, zip: grid.strict().optional() },
  mapRevision: { ...counted, sight: s => s.mapRevision },
  terrain: { ...kept, label: 'стены и местность', revises: 'terrainRevision', geometry: true, undo: { parts: {
    walls: 'list', difficult: { mask: false }, relief: { empty: { heights: {}, edges: {} }, parts: {
      heights: every, edges: every, quick: some, excluded: some, bounds: 'value', show: 'value' } } }, empty: { walls: [] } },
    zip: z.strictObject({
      walls: list(wall, maxWalls), difficult: mask.optional(), relief: reliefSchema.optional() }).optional() },
  terrainRevision: { ...counted, sight: s => s.terrainRevision },
  lighting: { ...kept, zip: lighting.optional(), label: 'освещение', revises: 'lightingRevision', geometry: true,
    undo: { parts: { ambient: 'value', sources: 'list', darkvision: every } } },
  lightingRevision: { ...counted, copy: 'drop', sight: s => s.lightingRevision },
  fog: { ...kept, zip: mask.optional(), sight: s => s.fog, label: 'туман', revises: 'fogRevision', geometry: true, undo: { mask: true } },
  fogRevision: { ...counted, sight: s => s.fogRevision },
  entry: { ...zone, label: 'зону входа' },
  cover: { ...zone, label: 'укрытия' },
  marks: { ...kept, zip: list(markChange.shape.mark.unwrap(), cells).optional(), label: 'метку', revises: 'markRevision', geometry: true,
    undo: { rows: mark => mark.x + ',' + mark.y } },
  markRevision: counted,
  camera: { ...kept, zip: camera.optional(), label: 'ракурс', revises: 'cameraRevision' },
  cameraRevision: counted,
  area: { ...kept, zip: area.strict().extend({ origin: area.shape.origin.strict(),
    by: z.strictObject({ x: cell.shape.x, y: cell.shape.y, width: z.int().min(1).max(maxAxis) }).optional() }).optional(), label: 'область', revises: 'areaRevision', geometry: true },
  areaRevision: { ...counted, copy: 'drop' },
  // Lava, clouds, spiritual weapons. A place that has appeared leaves with the undo, even if it has moved since.
  field: { ...kept, copy: { pick: drawnPlaces }, label: 'места на поле', revises: 'fieldRevision', geometry: true,
    undo: { rows: (one: OnField) => one.uid, drop: true },
    zip: z.custom<OnField[]>(isFieldList).transform(list => list.length ? list.map(plainPlace) : undefined).optional() },
  // Fog and darkness hide whoever is inside.
  fieldRevision: { ...counted, copy: 'drop', sight: s => s.fieldRevision },
  tokens: { ...kept, zip: list(piece, 2 * cells), undo: false },
  // Mobs that are not on the map yet.
  waves: { ...kept, label: 'подкрепления',
    // An archive from before the numbers gets them in the order of the waves.
    zip: list(z.strictObject({ id, number: wave.optional(), round: waveRound, tokens: list(piece, cells) }), maxWaves).transform(list => {
      numberWaves(list);
      return list as Wave[];
    }).optional(),
    undo: { rows: (w: Wave) => w.id, parts: { number: 'value', round: 'value', tokens: { rows: (t: Token) => t.id, parts: waiting, drop: true } } } },
  // Only raises: an arrival that has been undone gives its wave the former number back by itself.
  waveTop: { ...kept, zip: wave.optional(), undo: false },
  // A draft waits without heroes. A started scene remembers its draft.
  prep: { ...kept, zip: z.literal(true).optional() },
  template: { ...dropped, zip: id.optional() },
  status: { ...dropped, zip: z.enum(['live', 'done']).optional(), label: 'отметку боя' },
  // Creatures, places and concentrations.
  twins: { ...dropped, zip: record(id, z.string().min(1).max(200), 4 * cells).optional(), undo: false },
  revision: { ...counted, zip: revision, copy: { value: 0 } },
  turn: { ...kept, ...fight, zip: id.nullable(), copy: { value: null } },
  initiative: { ...kept, ...fight, copy: { value: null }, sight: s => !!s.initiative, zip: z.strictObject({
    round: count.positive(), order: list(id, cells), scores: record(id, z.int().min(-999).max(999), cells) }).nullable() },
  initiativeCall: { ...dropped, label: 'сбор инициативы', revises: 'revision',
    undo: { parts: { entries: every, muster: 'value', surprised: 'value' } },
    zip: z.strictObject({ id, startedAs: id.optional(), revision, entries: record(id, initiativeResult, cells),
      muster: z.strictObject({ from: id, stay: z.literal(true).optional() }),
      surprised: list(id, cells).optional() }).optional() },
  gap: { ...dropped, zip: null },
} satisfies All<Scene, SceneField>;
/** The player's copy of the hero, packed by saved-hero.ts. Without a nickname the hero is free. */
export const heroSourceLimit = 1024 * 1024;
const savedHero = z.strictObject({
  nickname: nickname.optional(), exportedAt: count, character: z.string().min(1).max(2 * heroSourceLimit),
  books: hash.optional(), short: z.literal(true).optional(),
});
/** How many finished rests the phone may be late for, and how many the campaign remembers. */
export const maxMarks = 8, maxRests = 16;
export const bindingFields = {
  profile: { zip: storedProfile },
  revision: { zip: revision, counter: true },
  build: { zip: z.string().regex(/^[0-9a-f]{8}$/).optional() },
  saved: { zip: savedHero.optional() },
  rested: { back: 'now', zip: list(restMark, maxMarks).optional() },
  slept: { back: 'now', zip: id.optional() },
  n: { zip: revision.optional(), counter: true },
  grow: { zip: count.min(1).max(20).optional() },
  operation: { zip: null },
} satisfies All<Binding, Common & Counter>;

/** What the table changes in a sheet. Everything else belongs to its owner and
 * is replaced only as a whole, together with a new build. */
export const sheetFields: { [K in keyof HeroProfile]?: Undoable } = {
  vessel: { label: 'сосуд', undo: 'value' },
  pact: { label: 'ячейки договора', undo: { parts: { used: spent } } },
  // Знамение тратит одновременно заряд и одну из сохранённых граней. Вернуть только
  // грань без заряда нельзя: их число перестанет сходиться и следующий выбор пропадёт.
  resources: { label: 'запасы', undo: { rows: row => row.id, parts: { used: spent, max: 'value', copy: 'value', omen: 'value', portents: spent, foretold: spent } } },

  effectLabels: { undo: 'list' },
  deathSaves: { undo: 'value' },
  companionHp: { label: 'хиты спутников', undo: { record: 'value', optional: true } },
  inventory: { label: 'вещи', undo: { rows: item => item.uid } },
  money: { label: 'деньги', undo: { record: 'balance' } },
  xp: { label: 'опыт', undo: 'balance' },

  // Хиты и ячейки участника сохраняются и в листе. При отмене они
  // возвращаются вместе с фигурой, иначе перезаход даст прежний расход.
  hp: { label: 'хиты', undo: { parts: { max: 'value', current: 'amount', temp: 'value' } } },
  slots: { label: 'ячейки', undo: { parts: { max: 'value', used: spent } } },
  speed: { label: 'скорость', undo: 'value' }, travel: { label: 'движение', undo: 'value' },
  prepared: { label: 'подготовку заклинаний', undo: 'value' },
  spells: { label: 'заклинания', undo: 'value' }, abilities: { label: 'умения', undo: 'value' }, attacks: { label: 'атаки', undo: 'value' },
  attacksPerAction: { label: 'число атак', undo: 'value' }, ac: { label: 'класс доспеха', undo: 'value' }, bare: { label: 'класс доспеха', undo: 'value' },
  mods: { label: 'характеристики', undo: 'value' }, checks: { label: 'проверки', undo: 'value' }, saves: { label: 'спасброски', undo: 'value' },
  trained: { label: 'владение навыками', undo: 'value' },
  skills: { label: 'навыки', undo: 'value' }, initiative: { label: 'инициативу', undo: 'value' }, ownMods: { label: 'преимущества', undo: 'value' },
  passivePerception: { label: 'пассивное Восприятие', undo: 'value' }, resistances: { label: 'сопротивления', undo: 'value' },
};

const meta = {
  targetId: id.optional(),
  id, authorId: id.optional(), author: name(32), at: count.max(8_640_000_000_000_000),
  visibility: rollCommand.shape.visibility,
};
const [digital, physical] = rollCommand.shape.roll.options;
const roll = z.discriminatedUnion('kind', [
  physical.extend(meta),
  z.strictObject({
    ...meta, kind: digital.shape.kind, mode: digital.shape.mode, formula: z.string().max(2 * formulaLimit),
    total: z.int(), natural: count.optional(),
    groups: list(z.strictObject({
      sign: z.int(), values: list(count, 51), dropped: count.optional(),
    }), formulaLimit),
  }),
]);

export const campaignFields = {
  edition: { undo: false, zip: z.literal('2014') },
  name: { back: 'now', undo: 'value', label: 'название', zip: name(80).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u).optional() },
  rules: { back: 'now', undo: 'value', label: 'правила', zip: z.string().max(2000).optional() },
  curtain: { undo: 'value', label: 'заставку', zip: flag },
  qr: { back: 'now', undo: false, zip: flag },
  aside: { back: 'now', undo: false, zip: list(id, everHeroes).optional() },
  latecomers: { back: 'now', undo: false, zip: null },
  hold: { back: 'now', undo: false, zip: null },
  without: { back: 'now', undo: false, zip: null },
  opportunities: { undo: 'value', label: 'настройку реакций', zip: flag },
  strictness: { undo: 'value', label: 'правила движения', zip: strictness.optional() },
  alternating: { undo: 'value', label: 'правило диагоналей', zip: flag },
  chaseBy: { undo: 'value', label: 'настройку реакций', zip: z.literal('gm').optional() },
  dice: { undo: 'value', label: 'выбор кубиков', zip: diceMode.optional() },
  known: { undo: some, label: 'знания о врагах', zip: record(monsterKind, list(studyPart, 8), 500).optional() },
  rest: { undo: false, zip: null },
  rests: { undo: { rows: (one: RestRecord) => one.id }, label: 'отдых', zip: list(restRecord, maxRests).optional() },
  activeId: { undo: 'value', label: 'показанную сцену', zip: id },
  selectedId: { undo: 'value', zip: id },
  soundtrack: { undo: false, zip: music },
  clock: { undo: 'value', label: 'время', zip: revision.optional() },
  left: { undo: 'value', zip: z.strictObject({ fight: id, effects: list(z.string().min(1).max(200), 200 * everHeroes) }).optional() },
  presentation: { undo: 'value', label: 'показ картинки', zip: z.strictObject({ image: hash, caption: z.string().max(80) }).optional() },
  sheets: { undo: false, zip: record(id, z.strictObject(shape(bindingFields)), everHeroes).optional() },
  sessionResults: { undo: false, zip: list(sessionResult, everHeroes).optional() },
  retiredTransfers: { undo: false, zip: z.array(transferId).optional() },
  rolls: { back: 'now', undo: false, zip: list(roll, 12 + 6 * (everHeroes + 1)).optional() },
  // Parse one scene at a time. The archive limits bytes, not the number of locations.
  scenes: { undo: false, zip: z.custom<unknown[]>(v => Array.isArray(v) && v.length > 0) },
  // Prints of the keys of the phones. An archive may hold an empty list, never one of them.
  owners: { back: 'now', undo: false, zip: null },
} satisfies All<Campaign, Common & Undoable>;

/** The lists in the form the journal reads. */
type Row = Undoable & Counter & { hero?: TokenField['hero']; who?: TokenField['who']; revises?: string; geometry?: true };
export const described = {
  campaign: campaignFields as Record<string, Row>, scene: sceneFields as Record<string, Row>,
  token: tokenFields as Record<string, Row>, sheet: sheetFields as Record<string, Row>,
};

type Fields = Record<string, { zip: z.ZodType | null }>;
type Shape<F extends Fields> = { [K in keyof F as F[K]['zip'] extends z.ZodType ? K : never]: Extract<F[K]['zip'], z.ZodType> };
/** The strict shape of a ZIP entry from a list of fields. */
export function shape<F extends Fields>(fields: F): Shape<F> {
  return Object.fromEntries(Object.entries(fields).flatMap(([key, { zip }]) => zip ? [[key, zip]] : [])) as Shape<F>;
}
/** The same object without what must not travel. */
export function portable<T extends object>(value: T, fields: Fields): T {
  return Object.fromEntries(Object.entries(value).filter(([key]) => fields[key]?.zip !== null)) as T;
}

type TokenKey = keyof typeof tokenFields;
type SceneKey = keyof typeof sceneFields;
const tokenRows = Object.entries(tokenFields) as [TokenKey, TokenField][];
const sceneRows = Object.entries(sceneFields) as [SceneKey, SceneField][];
const keysOf = <K, F>(rows: [K, F][], test: (field: F) => boolean) => rows.filter(([, field]) => test(field)).map(([key]) => key);
export const partyKeys = keysOf(tokenRows, f => f.hero === 'party');
export const freshKeys = keysOf(tokenRows, f => f.hero === 'fresh');
/** What a mob has used up. Its copy has not. */
export const creatureDrops = keysOf(tokenRows, f => f.copy === 'drop');

/** Fields that must stay empty on this kind of creature. */
export function foreignKeys(token: Token) {
  return tokenRows.filter(([key, { who }]) => who !== 'all' && who !== token.kind && token[key] != null && token[key] !== false)
    .map(([key]) => key);
}

/** Everybody a scene keeps: on its map and in its waves. */
export const everyone = (scene: Pick<Scene, 'tokens' | 'waves'>) => [...scene.tokens ?? [], ...(scene.waves ?? []).flatMap(w => w.tokens)];

/** A copy of a scene starts before the fight. */
export function resetCopy(scene: Scene) {
  for (const [key, { copy }] of sceneRows) {
    if (copy === 'keep') continue;
    const value = copy === 'drop' ? undefined : 'pick' in copy ? copy.pick(scene) : copy.value;
    if (value === undefined) delete (scene as Partial<Scene>)[key];
    else Object.assign(scene, { [key]: value });
  }
  // What a hero shares belongs to the group, not to one scene.
  for (const token of everyone(scene)) for (const key of creatureDrops) {
    if (token.kind === 'mob' || tokenFields[key].hero !== 'party') delete (token as Partial<Token>)[key];
  }
}

const sceneSight = sceneRows.flatMap(([, { sight }]) => sight || []);
const tokenSight = tokenRows.flatMap(([, { sight }]) => sight || []);
/** Everything in a scene that decides who sees whom, to tell whether a saved answer still holds. */
export const sightKey = (scene: Scene) =>
  [sceneSight.map(read => read(scene)), scene.tokens.map(token => tokenSight.map(read => read(token)))];
/** books: not a picture but the books of a hero, in the same table. Without them the hero still plays. */
export type Asset = { id: string; kind: 'image' | 'map'; limit: number; label: string; books?: true };
/** Everything a save refers to in the image and map tables. Also reads a save
 * that has not been upgraded, with one board instead of a list of scenes. */
export function* assetsOf(campaign: Campaign): Generator<Asset> {
  function* of(owner: object, fields: Record<string, Common>, title?: string): Generator<Asset> {
    for (const [key, { image, map }] of Object.entries(fields)) {
      const hash = (image || map) && (owner as Record<string, unknown>)[key];
      if (typeof hash !== 'string') continue;
      const { label, limit } = image ?? { ...map!, limit: 0 };
      yield { id: hash, kind: image ? 'image' : 'map', limit, label: title ? label + ' · ' + title : label };
    }
  }
  if (campaign.presentation) yield { id: campaign.presentation.image, kind: 'image', limit: picture.limit, label: 'Текущая раздатка' };
  for (const { saved, profile } of Object.values(campaign.sheets ?? {})) {
    if (saved?.books) yield { id: saved.books, kind: 'image', books: true, limit: 0, label: 'Книги героя · ' + profile.name };
  }
  for (const scene of campaign.scenes ?? [campaign as unknown as Scene]) {
    yield* of(scene, sceneFields, scene.name ?? '');
    for (const token of everyone(scene)) yield* of(token, tokenFields, token.name);
  }
}

type Has = (asset: Pick<Asset, 'id' | 'kind'>) => boolean;
/** What a state refers to and has not got, by name, each once. */
export function lostAssets(campaign: Campaign, has: Has): { id: string; label: string }[] {
  const lost = new Map<string, string>();
  for (const asset of assetsOf(campaign)) if (!lost.has(asset.id) && !has(asset)) lost.set(asset.id, asset.label);
  return [...lost].map(([id, label]) => ({ id, label }));
}
/** Takes such pictures and maps out of the state: a number without its data breaks the screen. The grid, the walls and the fog stay. */
export function dropAssets(campaign: Campaign, has: Has) {
  const lost = lostAssets(campaign, has), ids = new Set(lost.map(({ id }) => id));
  if (!ids.size) return lost;
  function clear(owner: object, fields: Record<string, Common>) {
    const values = owner as Record<string, unknown>;
    for (const [key, { image, map }] of Object.entries(fields)) {
      if (!image && !map || !ids.has(values[key] as string)) continue;
      if (map) delete values[key];
      else values[key] = null;
    }
  }
  if (campaign.presentation && ids.has(campaign.presentation.image)) delete campaign.presentation;
  for (const { saved } of Object.values(campaign.sheets ?? {})) if (saved?.books && ids.has(saved.books)) delete saved.books;
  for (const scene of campaign.scenes ?? [campaign as unknown as Scene]) {
    // Under the grid nothing is left, not the picture of the first screen.
    if ([scene.map, scene.asset].some(id => id && ids.has(id))) scene.blank = true;
    clear(scene, sceneFields);
    for (const token of everyone(scene)) clear(token, tokenFields);
  }
  return lost;
}

/** Fields that exist only in the view, or did before version 3: see migrateEffects in schema.ts. */
const viewOnly = ['enemy', 'states', 'stable', 'wards', 'fearSource', 'sneaking', 'escapes', 'orders'];
/** Names of saved fields without a description, for the tests. */
export function undescribed(campaign: Campaign): string[] {
  const extra = new Set<string>();
  function check(owner: object, fields: object, at: string) {
    for (const key of Object.keys(owner)) if (!Object.hasOwn(fields, key)) extra.add(at + '.' + key);
  }
  check(campaign, campaignFields, 'campaign');
  for (const binding of Object.values(campaign.sheets ?? {})) {
    check(binding, bindingFields, 'sheet');
    if (binding.profile.concentration) extra.add('sheet.profile.concentration');
  }
  for (const scene of campaign.scenes) {
    check(scene, sceneFields, 'scene');
    for (const token of everyone(scene)) {
      check(token, tokenFields, 'token');
      for (const key of viewOnly) if (key in token) extra.add('token.' + key);
      if (token.movement && 'conditions' in token.movement) extra.add('token.movement.conditions');
      if (token.actions && 'prone' in token.actions) extra.add('token.actions.prone');
    }
  }
  return [...extra];
}
