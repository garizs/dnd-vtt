import type { Protection } from '@garizs/dnd-core/combat';
import type { CreatureSpent } from '@garizs/dnd-core/creatureTurn';
import { conditions } from '@garizs/dnd-core/data/states';
import type { Ability, ActiveEffect, Condition, Creature as Card, CreatureType, DamageType } from '@garizs/dnd-core/mechanic';
import { z } from 'zod';
import { actionChange, type Actions } from './actions.ts';
import type { MovementState } from './movement-speed.ts';
import { mode, rollCommand, type Roll } from './dice.ts';
import {
  askCheckCommand, checkCommand, habitCommand, knownCommand, mobDiceCommand, moodCommand, placeCommand,
  pushCommand, studyCommand, type Bad, type DiceMode, type PlaceView, type Study, type StudyPart,
  type EffectOrderView,
} from './field.ts';
import { creature, origin, type FigureOrigin, type Hand } from './bestiary.ts';
import { classEmblem, figure, type Figure } from './footprint.ts';
import { reveal, dossier, type Reveal, type Dossier, type Enemy } from './reveal.ts';
import { healthChange, healthLimit, type Health } from './health.ts';
import { changeLines, heroCommand, heroFileCommand, jpeg, levelCommand } from './hero.ts';
import { slotChange, type SpellSlots } from './slots.ts';
import type { StuckMob } from './library.ts';
import { lairActCommand, lairCommand, type GapView, type LairAct } from './legends.ts';
import { balance, deathSaves, everHeroes, heroProfile, inventory, money, profileId, type HeroProfile, type SessionResult } from './profile.ts';
import { restCommand, type RestMark, type RestView } from './rest.ts';
export type { SessionResult };
export { coord, inBounds, samePoint as sameCell } from '@garizs/dnd-core/geometry/grid';
import type { CombatEvent } from './combat-result.ts';
import type { LogEntry } from './game-log.ts';
import { markChange, type MapMark, type PublicMark } from './marks.ts';
import { groupCommand } from './groups.ts';
import {
  assignWave, callWave, cloneMob, minorMobs, placeHero, renewMob, startScene, surpriseCommand, waveCommand, zoneCommand, type Muster, type Wave,
} from './scenes.ts';
import { battlePlay, battlePreview, type BattleForecast, type BattleTurn } from './battle.ts';
export type { BattleAim, BattleCard, BattleForecast, BattlePick, BattlePlay, BattlePoint, BattlePreview, BattlePrice, BattleTarget, BattleTurn } from './battle.ts';
import { answerPreview, answerPrompt, type OwnAnswer, type Prompt } from './prompts.ts';
import { initiativeInput, type CollectionView } from './collection.ts';
import { maxZoom } from './camera.ts';
import { feetPerCell, maxSignalPoints } from './distance.ts';
import { eraseCommand, maxWaypoints, terrainChange, type Terrain, type Ground, type Strictness, type WallInk } from './terrain.ts';
import { youtubeTrack, type YouTubeTrack } from './youtube.ts';
import { lighting, type Lighting } from './lighting.ts';

export const cols = 16;
export const rows = 9;
export const maxAxis = 200;
export const maxCellPx = 32768;
const axis = z.int().min(1).max(maxAxis);
export const grid = z.object({
  // PHB 2014 p. 192. cellPx is always the 5 ft game step. Older scenes
  // already use that step, with no distinct scale for the printed artwork.
  cols: axis, rows: axis, cellPx: z.number().min(1).max(maxCellPx),
  printedFeet: z.number().positive().optional(),
  offsetX: z.number().min(0).max(32768), offsetY: z.number().min(0).max(32768),
  color: z.string().regex(/^#[0-9a-f]{6}$/i), opacity: z.number().min(0).max(1),
  thickness: z.number().min(0.5).max(5),
}).refine(({ cellPx, printedFeet }) => {
  if (printedFeet === undefined) return true;
  const pitch = cellPx * (printedFeet / feetPerCell);
  // Allow a rounding error at the two limits of the pixel editor.
  return pitch >= 1 - Number.EPSILON && pitch <= maxCellPx * (1 + Number.EPSILON);
});
export type Grid = z.infer<typeof grid>;
export const defaultGrid: Grid = {
  cols, rows, cellPx: 100, offsetX: 0, offsetY: 0, color: '#ffffff', opacity: 0.2, thickness: 1,
};
export const colors = ['#68dcca', '#84b7ff', '#c69aff', '#f694bc', '#ff8869', '#f4c565', '#b7d876', '#e0d5c0'] as const;
export const cell = z.object({
  x: z.int().min(0).lt(maxAxis),
  y: z.int().min(0).lt(maxAxis),
});
export type Cell = z.infer<typeof cell>;
// A template starts on a grid crossing, including the far edges. Lengths are
// feet. The angle runs clockwise from east in screen coordinates.
const length = z.int().min(1).max(999);
export const area = z.object({
  kind: z.enum(['cone', 'cube', 'sphere', 'cylinder', 'line']),
  origin: z.object({ x: z.int().min(0).max(maxAxis), y: z.int().min(0).max(maxAxis) }),
  size: length, width: length, angle: z.number().min(0).lt(360),
  // Set by aimArea only: spreads around corners, and the cell on the caster's side of an obstacle at the origin.
  aroundCorners: z.literal(true).optional(),
  // Set by aimArea only: walls do not stop it, PHB 2014 p. 278.
  through: z.literal(true).optional(),
  // Only the rim of the circle, a cell thick: a wall in a ring, PHB 2014 p. 246.
  hollow: z.literal(true).optional(),
  near: z.object({ x: z.int().min(0).max(maxAxis), y: z.int().min(0).max(maxAxis) }).optional(),
  // Set by aimArea only: where on its side a cube or a line begins, when a wall makes that matter.
  from: z.object({ x: z.number().min(-1).max(maxAxis + 1), y: z.number().min(-1).max(maxAxis + 1) }).optional(),
});
export type Area = z.infer<typeof area>;
/** The area on the screens of the players and on the TV: the bare figure and its cells, row by row as [y, first x, last x]. */
export type SharedArea = Area & { rows?: [number, number, number][] };
export type ReachExit = { id: string; from: Cell; to: Cell };
export type PendingMove = { request: string; id: string; at: Cell; cost: number; exits?: ReachExit[]; waypoints?: Cell[] };
// PHB 2014 p. 195 / SRD 5.1 p. 95. Individual reach may differ.
export const defaultReach = 5;
const reach = z.int().min(0).max(999).optional();

const imageHash = z.string().regex(/^[0-9a-f]{64}$/);
// Editor convenience for demo tokens and older saves, not a monster stat.
// Example speed, PHB 2014 ch. 9, pp. 190–192.
export const exampleSpeed = 30;
export const maxGroup = 12;
/** Мест в группе. Считаются те, кто играет сейчас: погибшие и те, кто не с нами, места не занимают. */
export const maxHeroes = 8;
export const groupOf = <T extends Pick<Token, 'id' | 'kind' | 'defeated'>>(tokens: readonly T[], aside: readonly string[] = []): T[] =>
  tokens.filter(t => t.kind === 'hero' && !t.defeated && !aside.includes(t.id));
export const nickname = z.string().trim().min(1).max(32).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);
const sheetSource = z.strictObject({
  nickname, exportedAt: z.int().nonnegative(), character: z.string().min(1).max(1024 * 1024),
  // short of heroCommand. The books are inside character.
  short: z.literal(true).optional(),
  // The form has filled the nickname in and the player has left it so: it signs a hero without one, and renames nobody.
  suggested: z.literal(true).optional(),
});
const look = z.object({
  speed: z.int().min(0).max(999),
  name: z.string().trim().min(1).max(32),
  color: z.enum(colors),
  // Absent on edit = keep the existing portrait, null = remove it.
  portrait: jpeg.max(160_000).nullable().optional(),
});
const stats = z.object({
  creature: creature.optional(),
  ac: z.int().min(0).max(999).nullable(),
  note: z.string().trim().max(400),
});
const id = z.uuid();
// A phone makes up the key of its seat and keeps it before sending: a lost answer finds it at the table.
const seatKey = z.string().regex(/^[0-9a-f]{48}$/);
const resolution = z.strictObject({ mode, private: z.boolean().optional() });
export type Resolution = z.infer<typeof resolution>;
/** at: a cell where the hero sees nobody, PHB RU p. 194. Whether somebody is there only the server knows. */
const swing = resolution.extend({ extend: profileId.optional(), /** With −5 to hit and +10 to the damage, see powerBlow in Core. */ power: z.literal(true).optional(),
  /** Приберечь переброс кости оружия на следующий удар. */ saveDice: z.literal(true).optional() });
const weaponAim = z.union([swing.extend({ target: z.uuid(), at: z.undefined().optional(), place: z.undefined().optional() }),
  swing.extend({ at: cell, place: id.optional(), target: z.undefined().optional() })]);
export type WeaponAim = z.infer<typeof weaponAim>;
const revision = z.int().nonnegative();
// When an effect imposed by the GM ends, PHB 2014 pp. 203, 290: at a turn boundary of
// the target or of the source, after a time (a round is 0.1), after a rest, by hand.
const boundary = z.enum(['turnStart', 'turnEnd']);
const term = z.union([
  z.strictObject({ edge: z.strictObject({ of: z.enum(['target', 'source']), at: boundary }), skip: z.literal([0, 1]) }),
  z.strictObject({ minutes: z.number().min(0.1).max(14_400) }),
  z.strictObject({ rest: z.enum(['short', 'long']) }), z.strictObject({ manual: z.literal(true) }),
]);
const effectId = z.string().min(1).max(120);
export const beatOrder = z.strictObject({
  at: z.enum(['turnStart', 'turnEnd']), act: z.enum(['tick', 'retry', 'end']),
  uids: z.array(effectId).min(2).max(256).refine(ids => new Set(ids).size === ids.length),
});
const effectChange = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('add'), targets: z.array(id).min(1).max(64),
    what: z.union([
      z.strictObject({ condition: z.enum(conditions) }),
      z.strictObject({ exhaustion: z.int().min(0).max(6) }), // PHB 2014 p. 291
      z.strictObject({ known: profileId, slot: z.int().min(0).max(9).optional(), chosen: z.record(profileId, profileId).optional() }),
    ]),
    from: id.optional(), until: z.array(term).min(1).max(3).optional(), concentration: z.literal(true).optional(),
    save: z.strictObject({ ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']), dc: z.int().min(1).max(60), at: boundary }).optional(),
    hidden: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal('end'), uids: z.array(effectId).min(1).max(64) }),
  z.strictObject({ kind: z.literal('shake'), uid: effectId }),
  z.strictObject({ kind: z.literal('hide'), uid: effectId, hidden: z.boolean() }),
]);
export type EffectChange = z.infer<typeof effectChange>;
const fraction = z.number().min(0).max(1);
export const camera = z.strictObject({
  x: fraction, y: fraction, zoom: z.number().min(1).max(maxZoom), follow: z.literal(true).optional(),
}).refine(c => !c.follow || (c.x === 0.5 && c.y === 0.5 && c.zoom > 1));
export type Camera = z.infer<typeof camera>;
/** The editor takes no more letters than the table keeps. */
export const maxSceneName = 48;
const location = z.object({ name: z.string().trim().min(1).max(maxSceneName), music: youtubeTrack.nullable() });
/** What the GM writes down about a scene for himself. */
export const maxSceneNote = 2000;
const sceneNote = z.string().trim().max(maxSceneNote);
export type LocationInfo = z.infer<typeof location> & { id: string; /** Never leaves the GM. */ note?: string };
const calibration = z.object({ asset: imageHash, grid, revision });
// A smaller board of a scene nobody sees takes the figures in by itself. trim: cut the walls and the ground beyond the new edge off,
// without it the table refuses with 'edge' and the GM is asked.
const trim = z.literal(true).optional();
const sceneForm = location.extend({ map: jpeg.max(3_500_000).optional(), calibration: calibration.optional() });
const singleMap = (form: z.infer<typeof sceneForm>) => !(form.map && form.calibration);
export const command = z.discriminatedUnion('type', [
  battlePlay, battlePreview, answerPreview,
  z.object({
    type: z.literal('checkRoute'), id, at: cell, waypoints: z.array(cell).max(maxWaypoints),
    revision, initiativeRevision: revision,
    preview: z.object({ path: z.array(cell).max(maxAxis ** 2), cost: z.int().nonnegative() }),
  }),
  z.object({ type: z.literal('terrain'), change: terrainChange, revision, mapRevision: revision }),
  z.object({ type: z.literal('lighting'), revision, lighting }),
  z.object({ type: z.literal('camera'), camera: camera.nullable(), revision }),
  z.object({ type: z.literal('drag'), id: id.nullable() }),
  z.object({ type: z.literal('signal'), points: z.array(cell).min(1).max(maxSignalPoints) }),
  z.object({ type: z.literal('finishInitiative'), call: id, revision, start: z.boolean(),
    // Start without those who are not ready. The table places them and rolls for them.
    force: z.literal(true).optional() }),
  z.object({ type: z.literal('initiativeRoll'), call: id, id, previous: id.nullable(), roll: initiativeInput }),
  groupCommand,
  answerPrompt,
  z.object({ type: z.literal('mark'), change: markChange, revision, mapRevision: revision }),
  rollCommand,
  // prep: born as a draft, the heroes are not on its map.
  // from: with the map of another scene, see takeMap.
  sceneForm.extend({ type: z.literal('createScene'), prep: z.literal(true).optional(), from: id.optional() })
    .refine(form => singleMap(form) && !(form.from && (form.map || form.calibration))),
  // note: an empty one takes it away, without the field it stays.
  sceneForm.extend({ type: z.literal('updateScene'), id, note: sceneNote.optional() }).refine(singleMap),
  // prep opens the scene as a draft, with the heroes still off the map.
  z.object({ type: z.literal('selectScene'), id, prep: z.literal(true).optional() }),
  z.object({ type: z.literal('showScene'), id }),
  z.object({ type: z.literal('deleteScene'), id }),
  z.object({ type: z.literal('undo'), id }),
  // prep: any draft of the list. The copy is a draft too, and what the GM has open does not change.
  z.object({ type: z.literal('copyScene'), id, prep: z.literal(true).optional() }),
  z.object({ type: z.literal('reorderScene'), before: id, after: id }),
  cloneMob, minorMobs, renewMob, zoneCommand, waveCommand, assignWave, callWave, startScene, placeHero, surpriseCommand,
  placeCommand, pushCommand, habitCommand, mobDiceCommand, askCheckCommand, checkCommand,
  studyCommand, knownCommand, moodCommand, restCommand, lairCommand, lairActCommand,
  heroCommand, levelCommand, heroFileCommand,
  // take: play here, whatever other phone holds the hero now.
  z.object({ type: z.literal('login'), key: z.string().length(48), take: z.literal(true).optional() }),
  z.object({ type: z.literal('reward'), id, revision, xp: balance, gp: balance }),
  z.object({
    type: z.literal('inventory'), id, revision, inventory, money, profile: heroProfile.optional(),
    healthRevision: revision.optional(), slotRevision: revision.optional(),
    // For the GM's journal, as in the whole sheet.
    lines: changeLines.optional(),
  }),
  z.object({ type: z.literal('curtain'), closed: z.boolean() }),
  look.extend({ type: z.literal('join'), code: z.string().regex(/^\d{4}$/), profile: heroProfile.optional(),
    source: sheetSource.optional(), emblem: classEmblem.optional(), key: seatKey.optional() }),
  // nickname is the nickname of the player or the name of the hero, hero the one picked out of several.
  // free asks for the heroes nobody plays.
  z.object({ type: z.literal('returnHero'), code: z.string().regex(/^\d{4}$/), nickname: nickname.optional(),
    hero: id.optional(), free: z.literal(true).optional(), key: seatKey.optional() }),
  // Without a cell the hero comes the way a player does: to a free place, and into a fight that goes on.
  look.extend({ type: z.literal('addHero'), at: cell.optional(), reach }),
  look.extend({
    type: z.literal('add'), ...stats.shape, reach, hp: z.int().min(1).max(healthLimit).nullable(), at: cell,
    hidden: z.boolean(), count: z.int().min(1).max(maxGroup).optional(), start: z.boolean().optional(),
    reveal: reveal.optional(), dossier: dossier.optional(), figure: figure.optional(),
    // roll joins the fight by an initiative roll of the table.
    wave: id.optional(), origin: origin.optional(), roll: z.literal(true).optional(),
  }),
  look.extend({ type: z.literal('edit'), id, stats: stats.optional(), reach, figureRevision: revision.optional() }),
  z.object({ type: z.literal('fall'), id, revision, feet: z.int().min(1).max(999),
    others: z.array(z.object({ id, revision })).max(99) }),
  z.object({ type: z.literal('health'), id, revision, change: healthChange, deathSaves: deathSaves.optional(),
    showDamage: z.literal(true).optional() }),
  z.object({ type: z.literal('inspiration'), id, revision, active: z.boolean() }),
  z.object({ type: z.literal('slots'), id, revision, change: slotChange }),
  z.object({
    type: z.literal('adjust'), id, revision,
    change: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('counter'), resource: profileId, delta: z.union([z.literal(1), z.literal(-1)]) }),
      z.strictObject({ kind: z.literal('pact'), delta: z.union([z.literal(1), z.literal(-1)]) }),
      z.strictObject({ kind: z.literal('endConcentration') }),
    ]),
  }),
  z.object({ type: z.literal('defeat'), id, defeated: z.boolean() }),
  z.object({ type: z.literal('effect'), change: effectChange }),
  z.object({ type: z.literal('effectOrder'), id, before: beatOrder, earlier: effectId }),
  z.object({ type: z.literal('releaseFocus'), id, uid: effectId }),
  z.object({ type: z.literal('time'), minutes: z.int().min(1).max(1440) }),
  z.object({ type: z.literal('action'), id, revision, initiativeRevision: revision, change: actionChange }),
  z.object({
    type: z.literal('move'), id, at: cell, from: cell, turn: id.nullable(), override: z.boolean().optional(),
    waypoints: z.array(cell).max(maxWaypoints).optional(), confirmRange: z.boolean().optional(),
    revision: revision.optional(), initiativeRevision: revision.optional(), relocate: z.boolean().optional(),
    preview: z.object({ path: z.array(cell).max(maxAxis ** 2), cost: z.int().nonnegative(), risk: z.boolean() }).optional(),
  }),
  // by: who strikes when somebody leaves the reach of an enemy. The table does it by itself unless the GM decides.
  z.object({ type: z.literal('opportunities'), enabled: z.boolean(), by: z.enum(['table', 'gm']).optional() }),
  z.object({ type: z.literal('area'), area: area.nullable(), revision }),
  z.object({
    type: z.literal('fog'), mask: z.string().min(1).max(Math.ceil(maxAxis ** 2 / 4)).nullable(),
    revision, mapRevision: revision,
  }),
  z.object({ type: z.literal('hide'), id, hidden: z.boolean() }),
  z.object({ type: z.literal('figure'), id, revision, figure }),
  z.object({ type: z.literal('reveal'), id, revision, reveal, dossier: dossier.optional() }),
  z.object({ type: z.literal('remove'), id }),
  z.object({
    type: z.literal('turn'), id: id.nullable(), revision: revision.nullable().optional(),
    remove: z.array(id).max(maxAxis ** 2).optional(),
    /** The word over the end of the fight. Only the GM decides that there is one. */
    verdict: z.enum(['victory', 'defeat']).optional(),
  }),
  z.object({ type: z.literal('advance'), id, revision }),
  z.object({
    type: z.literal('initiative'), revision, order: z.array(id).min(1).max(maxAxis ** 2),
    scores: z.record(id, z.int().min(-999).max(999)),
  }),
  z.object({
    type: z.literal('present'), caption: z.string().trim().max(80),
    // Only explicit file and library choices carry bytes. Recheck all other
    // selections against the current figure or handout when the GM confirms.
    image: z.union([
      jpeg.max(3_500_000), z.strictObject({ id, portrait: imageHash }), z.strictObject({ current: imageHash }),
    ]).nullable(),
  }),
  // The QR on the TV. One may enter without it.
  z.object({ type: z.literal('qr'), show: z.boolean() }),
  // The fight stops waiting for these players: the GM acts for them until their phones return.
  z.object({ type: z.literal('without'), ids: z.array(id).min(1).max(everHeroes) }),
  // on: the hero leaves the map and the queue, but stays in the campaign.
  z.object({ type: z.literal('aside'), id, on: z.boolean() }),
  z.object({ type: z.literal('selectAddress'), origin: z.string().min(1).max(256) }),
  z.object({ type: z.literal('revoke'), id }),
  z.object({ type: z.literal('reseat'), id, hero: id }),
  z.object({ type: z.literal('map'), image: jpeg.max(3_500_000).nullable(), trim }),
  // The picture of another scene with its grid and everything drawn on it: walls, ground, heights, light.
  z.object({ type: z.literal('takeMap'), from: id, revision, trim }),
  eraseCommand,
  calibration.extend({ type: z.literal('calibrate'), trim }),
]).and(z.object({ context: id.optional() }));
export type Command = z.infer<typeof command>;
export type Look = z.infer<typeof look>;
export type Verdict = NonNullable<Extract<Command, { type: 'turn' }>['verdict']>;
export type Stats = z.infer<typeof stats>;
export type Token = Cell & Omit<Look, 'portrait' | 'speed'> & {
  /** Видимый полёт. Без скорости, источника и свойств существа. */
  aloft?: true;
  movement?: MovementState;
  /** Only in the view, for the sheet and the screens of an earlier build. Never stored. */
  fearSource?: string;
  actions?: Actions;
  /** Everything imposed on this creature, each with its own number and term. In the view
   * complete for the GM. The owner receives a list without the GM's secrets, even an empty one. */
  effects?: ActiveEffect[];
  /** Preferred order at the boundaries of this creature's turn. The owner only sees the
   * visible groups, in their current order, without the save or the source's identity. */
  effectOrder?: z.infer<typeof beatOrder>[];
  /** What everybody else sees: the states without their causes. Built by the server for the view. */
  states?: Condition[];
  /** What the heroes have laid on somebody else, the whole table has seen it: «Сглаз», «Огонь фей». Without dice and difficulties of its own.
   * Built by the server for the players and the shared screen, never stored. */
  laid?: ActiveEffect[];
  /** For everybody but the GM and the owner: a hero lying at zero hit points throws no more death saves, PHB RU p. 197.
   * The count of the saves is not told. Built by the server for the view, never stored. */
  stable?: true;
  /** For everybody but the GM and the owner: exhaustion without its level. Built by the server for the view, never stored. */
  exhausted?: true;
  /** Облики, которые герой уже принимал, последний первым. */
  forms?: string[];
  /** 'deathless' keeps a zealot on their feet at zero hit points, XGE RU p. 16. */
  raging?: boolean | 'deathless';
  /** PHB RU, с. 48. Срок ведёт наложение, до конца хода помним атаку или полученный урон. */
  rageClock?: string;
  fought?: true;
  /** PHB RU, с. 49. Сл следующей попытки, до отдыха. */
  rageDC?: number;
  reach?: number;
  health?: Health;
  // Only the GM and the owner receive death saves. Bound heroes persist them in their profile.
  deathSaves?: HeroProfile['deathSaves'];
  /** The face of the last death save. */
  deathRoll?: number;
  /** The same save with everything added to it, when that is another number. */
  deathTotal?: number;
  // The save of this turn is spent, or the hero fell after the turn began.
  deathWait?: true;
  /** What has just happened to a hero who has an ability for it, see OwnAct.chance in Core. Only the GM and the owner know. */
  chance?: 'deathSaved' | 'stabilized' | 'fell';
  /** Of a hero from the sheet. Of a creature only once it has cast something: without a row it has all the slots of its record. */
  slots?: SpellSlots;
  /** What a creature of the GM has used: the rest of its multiattack, abilities that recharge, uses per day. */
  spent?: CreatureSpent;
  /** What its lair does on count 20, in the GM's words. Without the field it is as in the record of the GM's own mob. GM only. */
  lair?: LairAct[];
  /** By what it has been hurt since its last turn began: fire keeps a troll from healing. Kept only for whom it matters. */
  took?: DamageType[];
  healthRevision?: number;
  inspiration?: boolean;
  inspirationRevision?: number;
  defeated?: boolean;
  /** The round of the campaign clock this one has died in. */ died?: number;
  id: string;
  kind: 'hero' | 'mob';
  /** This hero is not on the map of this scene yet. The cell means nothing. */
  away?: true;
  /** Off the map by an effect, and so away: the cell is the one to come back to, the place in the queue stays. */
  exiled?: true;
  /** Увидел героя в Пограничном эфире. Не цель для удара с этого плана. */ ethereal?: true;
  /** The entry of the personal library this mob was made from. */
  origin?: FigureOrigin;
  /** The creature a mob of the GM's own plays by, ready to use. Kept by the server and never sent: a screen learns of it by mine. */
  record?: Card;
  /** What the GM has changed on this figure of an own mob. Kept by the server and never sent. */
  hand?: Hand;
  /** A wounded one whose mob has got a lower maximum: the hit points it has above that maximum, and the maximum it was wounded with.
   * They return together with the maximum. Kept by the server and never sent. */
  lowered?: { above: number; of: number };
  /** The players have read the name of this mob, with its number. Kept by the server and never sent, see mob-names.ts. */
  named?: true;
  /** The number the table has given this mob before anybody has read it, and the name it had without the number: «Волк», 3. While the name still ends with it,
   * the number is not the GM's own and means nothing without a fight. Kept by the server and never sent, see mob-names.ts. */
  dealt?: { of: string; n: number };
  /** GM only. Too weak to change the outcome: left out of the difficulty of the fight. DMG RU, с. 82. */
  minor?: true;
  /** For the GM: this mob is one of the GM's own, with a record. Built by the server for the view, never stored. */
  mine?: true;
  /** For the GM: the players are not told what kind of creature it is, see guise.ts of the server. Never stored. */
  guise?: true;
  /** A companion called by an ability of this hero: it acts in his turn and has no place of its own in the queue. rule: the ability, see Mechanic.by in Core. */
  master?: { id: string; rule: string; /** Нарушитель до поражения. Только у самостоятельной враждебной группы. PHB RU 252. */ intruder?: string | null; /** Личная цель преследования. Только для мастера. */ pursuit?: { target: string; saveFeet: number }; /** Has a turn of its own, the GM leads it. */ own?: true; /** Зверь продолжает ход, начатый при хозяине. */ continues?: true; /** Leaves nothing behind at zero hit points. */ fades?: true; /** Its hour has a term, see mates.ts. */ timed?: true; /** Has done what destroys it. */ gone?: true; /** Obeys nobody: an enemy of the master as well. */ loose?: true; /** Its last rounds after the concentration. */ last?: true };
  group?: string;
  portrait: string | null;
  hidden?: boolean;
  stats?: Stats;
  reveal?: Reveal;
  figure?: Figure;
  /** Размер сейчас, пока его меняет эффект или облик. Считает Core по действующим наложениям, см. sizes.ts сервера. */
  size?: Figure['size'];
  figureRevision?: number;
  revealRevision?: number;
  dossier?: Dossier;
  /** Filtered by the server for players and the table display only. */
  enemy?: Enemy;
  /** How the creature takes each type of damage, and the states its card keeps away. For the edits of the GM
   * alone: built by the server for that view, never stored. */
  /** Только ГМ и владельцу умения в тени. */
  inBright?: true;
  /** Ему же: ярко освещённые клетки среди видимых, для прыжка из тени в тень. */
  lit?: string;
  wards?: { damage?: Partial<Record<string, Protection>>; states?: Condition[] };
  /** Key of a drawing for a mob made from the SRD. Built by the server for the view, never stored. */
  art?: string;
  /** Of a hero: strike whoever leaves by itself or ask first, and who throws the dice. */
  chase?: 'auto' | 'ask';
  dice?: DiceMode;
  /** GM only. Creatures this one is hidden from. */
  hiddenFrom?: string[];
  /** For the owner: hidden, as far as the hero can tell. Built by the server for the view, never stored. */
  sneaking?: true;
  /** For the owner: own effects one can break free from, and the abilities the check may be made with. How hard it is
   * would tell about the enemy, so it is not here. Built for the view, never stored. */
  escapes?: { uid: string; target?: string; label?: string; bonus?: true; abilities?: Ability[]; /** Добавочная кость героя, без сведений о противнике. */ die?: number; /** Спасброском, а не проверкой. */ save?: true }[];
  /** For whoever plays this creature: what its effects let it do, see effect-orders.ts of the server. Built for the view, never stored. */
  orders?: EffectOrderView[];
  /** Для прицела ГМа и самой фигуры. Без причины и источника запрета. */
  noTeleport?: true;
  /** Только для ГМа и владельца. Выбор действующей магии по номеру карточки. */
  activeMagic?: Record<string, { key: 'active'; from: string[]; names: Record<string, string> }>;
  /** Захваты владельца. Идентификатор цели есть только у видимой фигуры. */
  grips?: { uid: string; target?: string }[];
  /** What this mob is about to do, in the GM's words. Players read it in view.studies. */
  mood?: string;
  /** Which heroes have asked about it, and when the GM has answered. Players read it in view.moods. */
  moodTo?: { at: number; heroes: string[] };
};
/** Private historical positions, without live stats, portraits or sheet data. */
/** A short-lived change on the public screen. The damage dealt, never what temporary HP
 * absorbed, what was left or the GM's undo ticket. */
export type DisplayImpact = { id: string; token: string; expiresAt: number } & (
  { amount: number } | { corrected: true }
);
/** What a caster adds to a spell: the bonus of its attacks, the DC of its saves, the modifier of its ability. */
export type SpellNumbers = { dc?: number; attack?: number; mod: number };
export interface View {
  /** Только мастеру после переноса незаконченного хода. */
  battle?: BattleTurn[];
  campaign?: { id: string; name: string; rules: string; version: number; backups?: boolean };
  campaigns?: { id: string; name: string }[];
  /** What the mark «Сохранено 21:43» shows, only to the GM. n grows with every change of the list, at: the end of the last copy.
   * bad: nothing is being saved, and what to do about it. note: saved, but not everything. offer: there is a second disk
   * and nobody has been asked about it. fresh: an empty new program. */
  saved?: { n: number; at?: number; busy?: true; returning?: true; bad?: string; note?: string; offer?: true; fresh?: true };
  /** Only to the GM: the program has fallen and started again. skipped: «Мира · Заклинание», the act that brings it down. */
  restarted?: { at: number; skipped?: string };
  marks?: (MapMark | PublicMark)[];
  markRevision?: number;
  fog?: string;
  fogged?: boolean;
  camera?: Camera;
  cameraRevision?: number;
  signal?: { id: string; points: Cell[]; from?: string };
  /** One display frame after a committed move. The path includes both endpoints. */
  trail?: { id: string; token: string; path: Cell[]; expiresAt: number };
  impacts?: DisplayImpact[];
  /** One live event, filtered by the server for this recipient. Never replay on reconnect. */
  outcome?: CombatEvent;
  alternating?: boolean;
  strictness?: Strictness;
  terrain?: Terrain;
  ink?: WallInk;
  ground?: Ground;
  terrainRevision?: number;
  /** Explored terrain is still governed by fog. These masks describe the
   * current line of sight and illumination, without identifying a creature. */
  sightMask?: string;
  brightMask?: string;
  /** Lighting configuration and per-hero route preview are GM-only. */
  lighting?: Lighting;
  lightingRevision?: number;
  heroSight?: Record<string, string[]>;
  heroMasks?: Record<string, { sightMask?: string; brightMask?: string }>;
  terrainSource?: boolean;
  fogRevision?: number;
  /** GM only. The results of the games that an earlier version has closed, the last one per hero. */
  sessionResults?: SessionResult[];
  sheet?: Pick<HeroProfile, 'characterId' | 'transferId' | 'inventory' | 'money' | 'xp'
    | 'pact' | 'resources' | 'concentration' | 'deathSaves' | 'companionHp'> & {
    /** Concentration on a feature of the sheet, null once the table has seen it end. */
    focus?: string | null;
    exhaustion?: number;
    vessel?: HeroProfile['vessel'];
    build: string;
    level: number;
    revision: number;
    operation?: string;
    /** Кто под меткой героя уже ранил другого. Только из видимых. */ provoked?: string[];
    /** Кого из видимых держат наложения героя, по key: только те, о которых спрашивают его карточки, см. marked в Core. */ marks?: Record<string, string[]>;
    raging?: boolean;
    /** Rests this hero has finished at the table, oldest first. */
    rests?: RestMark[];
    /** The number of this version of the sheet. An earlier table does not send it. */
    n: number;
    /** The level the GM has allowed. */
    grow?: number;
    /** The hero is in a fight. Said without the map too, so that a phone opened behind the curtain keeps quiet about the level. */
    fights?: true;
    /** Whose numbers these are: '<campaign>/<hero>' and the number of the database. A copy of it counts from the same ones. */
    root?: string;
    epoch?: string;
  };
  /** GM only, by hero with a sheet. short: this program has no class or subclass of the hero, and neither has the sheet. */
  heroDesk?: Record<string, { level: number; grow?: number; choosing?: true; short?: true }>;
  art?: { id: string };
  /** GM only. A mark of the picture the scene lies on: it stays the same whatever happens to its grid. */
  picture?: string;
  /** GM only. How many heroes the next fight will wait for. */
  partySize?: number;
  /** GM only. The same heroes for the difficulty of a fight. One without a sheet has no level. */
  party?: { name: string; level?: number }[];
  /** GM only. The danger of the mobs of this scene and of its waves. A figure without a record of the book or its own has none. */
  dangers?: Record<string, string>;
  mapRevision?: number;
  grid?: Grid;
  /** GM only. The last entries of the journal, oldest first. Older ones come from /api/table/log. */
  log?: LogEntry[];
  /** GM only. What the quick undo takes: the GM's last edit or the last result of a fight. */
  undo?: { id: string; label: string; healthTarget?: string };
  /** GM only. The last edit of the scene the GM has open and of the list of scenes, whatever goes on in a fight elsewhere.
   * redo: the undo itself, taken back while nothing has been changed after it. */
  sceneUndo?: { id: string; label: string };
  sceneRedo?: { id: string; label: string };
  listUndo?: { id: string; label: string; cause: string };
  /** GM only. The last result of a fight that has not been undone. */
  combatUndo?: string;
  /** GM only: what can be done at the end of the last turn and on count 20. */
  gap?: GapView;
  /** GM only: the row of the lairs in the queue stands before this place. now: the count has just passed. */
  lairRow?: { place: number; ids: string[]; now?: true };
  rolls?: Roll[];
  area?: SharedArea;
  areaRevision?: number;
  locationId?: string;
  locationName?: string;
  blank?: boolean;
  /** GM catalogue only. The preload URL is distinct from both live projections. */
  locations?: (LocationInfo & {
    preload?: { id: string; art: string; tiles: { level: number; col: number; row: number }[] };
    /** fight: somebody's turn goes on there now. */
    template?: string; status?: 'live' | 'done'; fight?: true;
  })[];
  activeId?: string;
  soundtrack?: YouTubeTrack | null;
  tokens: Token[];
  map: string | null;
  turn: string | null;
  /** Not for the GM: a mob this recipient cannot see is acting. */
  masterTurn?: true;
  opportunities?: boolean;
  riskyCells?: string[];
  /** The same for every companion of the hero whose turn it is, by its id: he leads them from the phone. */
  led?: Record<string, string[]>;
  pendingMove?: PendingMove;
  /** Questions this recipient may answer: a player's own, all of them for the GM. */
  prompts?: Prompt[];
  /** Без имени, повода, числа вопросов или решения. */
  waitingForGM?: true;
  /** Чьего ответа ждёт бой, кроме самого получателя. О чём спросили, не говорится. */
  waitingFor?: { id: string; name: string }[];
  /** Another location where the table waits for a decision. */
  awaitingLocation?: string;
  initiativeRevision?: number;
  initiativeCall?: CollectionView;
  initiative?: { order: string[]; round: number; scores?: Record<string, number>; revision: number;
    /** GM only. Dexterity settles equal totals. */
    dex?: Record<string, number> };
  /** Rounds counted through all fights and the time between them. The rest of a term is measured from it. */
  clock?: number;
  muster?: Muster;
  /** A wave that has just come, for the display. Never replay on reconnect. */
  arrival?: { id: string; tokens: string[]; expiresAt: number };
  /** Heroes who have just been given a level, for the display. Never replay on reconnect. */
  leveled?: { id: string; expiresAt: number;
    heroes: { id: string; name: string; color: string; portrait: string | null; art?: string; from: number; to: number }[] };
  /** The word with which the GM has just ended the fight, for the display and the players. Never replay on reconnect. */
  ending?: { id: string; verdict: Verdict; expiresAt: number };
  /** GM only, down to sceneStatus. Masks of the cells where heroes enter and where one can hide. */
  entry?: string;
  cover?: string;
  waves?: Wave[];
  /** The scene is a draft: heroes are off the map until it is shown. */
  prep?: true;
  /** The draft this scene was started from. */
  template?: string;
  sceneStatus?: 'live' | 'done';
  presentation?: { image: string; caption: string };
  curtain?: boolean;
  // GM only. preview is the selected scene after opening. live is the TV
  // projection when the GM is preparing another location behind the scenes.
  preview?: View;
  live?: View;
  /** GM only, while a picture covers the screens: a scene of the preparation as the TV would show it. */
  uncovered?: View;
  paused?: boolean;
  self?: string;
  invite?: string;
  playUrl?: string;
  addresses?: { origin: string; label: string }[];
  displayKey?: string;
  displays?: number;
  online?: string[];
  /** Who is on the line, for the shared screen that has the QR under the curtain: nothing of the scene is known there. */
  faces?: Pick<Token, 'id' | 'name' | 'color' | 'portrait' | 'figure'>[];
  /** Heroes with a phone. on: false means silence longer than 10 seconds, a shorter break changes nothing here.
   * After a start of the program a phone that has not come yet is left out for these 10 seconds.
   * Everybody but a closed map, and only about the heroes this screen sees on the map or names in muster. */
  links?: { id: string; name: string; on: boolean }[];
  /** Whom the fight waits for. why is for the GM only. Everybody but a closed map. */
  hold?: { id: string; name: string; why?: 'turn' | 'question' }[];
  /** GM only. For whom the GM acts until the phone returns. */
  without?: string[];
  /** Heroes whom somebody else rules, so the player has no turn and no moves. The GM is told of those he has to lead himself,
   * the owner only of the own one and never by whom. */
  ruled?: string[];
  /** GM only. The TV shows the QR. */
  qr?: true;
  /** Heroes away from the game today. All of them for the GM, the owner sees only the own one. */
  aside?: string[];
  gmHeroes?: string[];
  /** Private reference for the GM, keyed by the token ID on this scene. */
  heroCards?: Record<string, Pick<HeroProfile, 'level' | 'ac' | 'initiative' | 'size' | 'passivePerception'
    | 'darkvision' | 'money' | 'xp' | 'effectLabels'> & { revision?: number; /** Ячейки договора: обычные лежат на фигуре. */ pact?: HeroProfile['pact'];
      /** The table can give this hero away as a file. */
      home?: true }>;
  /** GM only. Who has come with a sheet, and who keeps a hero by a nickname. */
  lobby?: { sheetHeroes: string[]; nicknames?: Record<string, string> };
  /** Lava, clouds, spiritual weapons. A place this recipient must not know about is absent. */
  field?: PlaceView[];
  /** GM only. */
  fieldRevision?: number;
  /** GM only: the GM settles opportunity attacks by hand. */
  chaseBy?: 'gm';
  /** GM only. Who has Flyby: while they fly, nobody strikes after them. */
  flyby?: string[];
  /** В чьё место входит идущая фигура своим умением: stop — и остаётся, pass — только проходит. */
  enters?: Record<string, { stop?: string[]; pass?: string[] }>;
  /** GM only. Who throws for the mobs. */
  mobDice?: DiceMode;
  /** Whose own dice the table is waiting for. */
  rolling?: { id: string; label: string }[];
  /** What this player knows, by creature. */
  studies?: Record<string, Study>;
  /** For whoever has asked: when the GM has named what this creature is about to do. The words are in studies. */
  moods?: Record<string, number>;
  /** For the owner: the hero stands where one can hide, PHB RU p. 177 and what the GM has painted. */
  canHide?: true;
  /** For the owner: where else one can. A mask of cells, like the cover of the GM. */
  hideouts?: string;
  /** For the owner of a sheet: friends within reach of a hand whom the hero does not see. A touch finds them. */
  atHand?: { id: string; name: string; x: number; y: number; /** Only of one that takes up more than a cell. */ figure?: Pick<Figure, 'size' | 'space'> }[];
  /** For the owner: who a sense of his has found, and of what kind each is. id only of those he sees: of the others he knows the place. */
  sensed?: { /** Absent when the sense tells only the place. */ kind?: CreatureType; /** What has found it. */ name: string; art?: string; x: number; y: number; id?: string; figure?: Pick<Figure, 'size' | 'space'> }[];
  /** GM only. What the group knows, by the kind of a mob: see kindOf in scenes.ts. */
  known?: Record<string, StudyPart[]>;
  /** The rest of the group: who is awaited, who chooses, what it has given. */
  rest?: RestView;
  /** For the owner: minutes until a new long rest. Absent: one may rest. */
  restWait?: number;
}
export type HeroChoice = { id: string; name: string; color: string; level?: number };
/** Sent once to the newly authorized player. Never attached to a board or a public token. */
export interface Admission {
  campaignId: string;
  nickname: string;
  characterId: string;
  transferId?: string;
  name: string;
  campaign: string;
  character?: string;
  exportedAt: number;
  portrait?: string;
}
export type Response =
  /** kept: what an undo had to leave because it changed later. */
  | { type: 'ack'; forecast?: BattleForecast; /** Figures that could not follow their mob, see renewMob. */ stuck?: Pick<StuckMob, 'name' | 'why'>[]; kept?: string[]; drag?: true; key?: string; id?: string; admission?: Admission;
      /** To answerPrompt from a phone without the map, where no combat event comes. */
      rolled?: OwnAnswer;
      /** Several heroes fit the name, or the free ones: the same command goes again with hero. */
      choices?: HeroChoice[] }
  /** roll: own dice cannot give this, bad says why. Nothing is spent and the question stays.
   * campaign: another one is open. taken: the hero is played on another phone. waiting: the fight waits for
   * a player. nick: nobody has such a name. skipped: this very command has brought the table down twice.
   * picture: what an undo would return needs a picture that is gone. level: the GM has not allowed it.
   * others: the book gives it to another creature only.
   * fight: only when the fight is over. texts: the diary and the notes are longer than the table keeps.
   * edge: walls or painted ground would stay beyond the new edge, see trim. who: the figures that find no room. */
  | { type: 'reject'; kept?: string[]; who?: string[]; bad?: Bad; reason: 'invalid' | 'fit' | 'paused' | 'dragging' | 'pending' | 'range' | 'blocked' | 'stale' | 'access' | 'occupied' | 'full' | 'login' | 'code' | 'save' | 'duplicateHero' | 'duplicateScene' | 'sceneChanged' | 'party' | 'spendingConflict' | 'down' | 'dead' | 'alive' | 'tooLate' | 'deathSave' | 'answer' | 'place' | 'unready' | 'surprised' | 'roll' | 'rested' | 'prepared'
      | 'campaign' | 'taken' | 'waiting' | 'nick' | 'skipped' | 'picture' | 'level' | 'fight' | 'texts' | 'others' | 'unseen' | 'edge' | 'followed' | 'bright' | 'unprovoked' | 'unmarked' | 'helpless' | 'unvisited' | 'spared' }
  | { type: 'image'; hash: string; data: string }
  | { type: 'view'; view: View };
