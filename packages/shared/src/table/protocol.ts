import { z } from 'zod';
import { actionChange, type Actions } from './actions.ts';
import type { MovementState } from './movement-speed.ts';
import { mode, rollCommand, type Roll } from './dice.ts';
import { creature } from './bestiary.ts';
import { classEmblem, figure, type Figure } from './footprint.ts';
import { reveal, dossier, type Reveal, type Dossier, type Enemy } from './reveal.ts';
import { healthChange, healthLimit, type Health } from './health.ts';
import { slotChange, type SpellSlots } from './slots.ts';
import { balance, deathSaves, heroProfile, inventory, money, profileId, type HeroProfile, type SessionResult } from './profile.ts';
export type { SessionResult };
import type { CombatEvent } from './combat-result.ts';
import { actRequest, type TurnActs } from './abilities.ts';
import { castRequest, spellRange, type SpellRange } from './casting.ts';
import { markChange, type MapMark, type PublicMark } from './marks.ts';
import { groupCommand } from './groups.ts';
import { initiativeInput, type CollectionView } from './collection.ts';
import { maxZoom } from './camera.ts';
import { feetPerCell, maxSignalPoints } from './distance.ts';
import { maxWaypoints, terrainChange, type Terrain, type Ground, type Strictness, type WallInk } from './terrain.ts';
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
export const inBounds = ({ x, y }: Cell, grid: Pick<Grid, 'cols' | 'rows'>) =>
  Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < grid.cols && y < grid.rows;
// A template starts on a grid crossing, including the far edges. Lengths are
// feet. The angle runs clockwise from east in screen coordinates.
const length = z.int().min(1).max(999);
export const area = z.object({
  kind: z.enum(['cone', 'cube', 'sphere', 'cylinder', 'line']),
  origin: z.object({ x: z.int().min(0).max(maxAxis), y: z.int().min(0).max(maxAxis) }),
  size: length, width: length, angle: z.number().min(0).lt(360),
});
export type Area = z.infer<typeof area>;
export type ReachExit = { id: string; from: Cell; to: Cell };
export type PendingMove = { request: string; id: string; at: Cell; cost: number; exits?: ReachExit[]; waypoints?: Cell[] };
// PHB 2014 p. 195 / SRD 5.1 p. 95. Individual reach may differ.
export const defaultReach = 5;
const reach = z.int().min(0).max(999).optional();
export function coord({ x, y }: Cell) {
  let column = '';
  for (let n = x + 1; n > 0; n = Math.floor((n - 1) / 26)) column = String.fromCharCode(65 + (n - 1) % 26) + column;
  return column + (y + 1);
}
export const sameCell = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y;

const jpeg = z.string().regex(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/);
const imageHash = z.string().regex(/^[0-9a-f]{64}$/);
// Editor convenience for demo tokens and older saves, not a monster stat.
// Example speed from docs/spec.md §6, PHB 2014 ch. 9, pp. 190–192.
export const exampleSpeed = 30;
export const maxGroup = 12;
export const maxHeroes = 8;
export const recoveryLifetime = 120_000;
export const nickname = z.string().trim().min(1).max(32).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);
const sheetSource = z.strictObject({
  nickname, exportedAt: z.int().nonnegative(), character: z.string().min(1).max(1024 * 1024),
});
const proof = z.strictObject({ hero: z.uuid(), characterId: profileId, key: z.string().regex(/^[a-f0-9]{48}$/) });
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
const resolution = z.strictObject({ mode, private: z.boolean().optional() });
export type Resolution = z.infer<typeof resolution>;
export type WeaponAim = Resolution & { target: string };
// A class or racial feature can have a target even when its effect
// requires a ruling. The label and displayed range never define the cost.
const abilityAim = z.strictObject({
  label: z.string().trim().min(1).max(120), range: spellRange.optional(),
  targets: z.array(id).max(128), area: area.optional(),
});
export type AbilityAim = z.infer<typeof abilityAim>;
const revision = z.int().nonnegative();
const fraction = z.number().min(0).max(1);
export const camera = z.strictObject({
  x: fraction, y: fraction, zoom: z.number().min(1).max(maxZoom), follow: z.literal(true).optional(),
}).refine(c => !c.follow || (c.x === 0.5 && c.y === 0.5 && c.zoom > 1));
export type Camera = z.infer<typeof camera>;
const location = z.object({ name: z.string().trim().min(1).max(48), music: youtubeTrack.nullable() });
export type LocationInfo = z.infer<typeof location> & { id: string };
const calibration = z.object({ asset: imageHash, grid, revision });
const sceneForm = location.extend({ map: jpeg.max(3_500_000).optional(), calibration: calibration.optional() });
const singleMap = (form: z.infer<typeof sceneForm>) => !(form.map && form.calibration);
export const command = z.discriminatedUnion('type', [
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
  z.object({ type: z.literal('collectInitiative'), revision }),
  z.object({ type: z.literal('finishInitiative'), call: id, revision, start: z.boolean() }),
  z.object({ type: z.literal('initiativeRoll'), call: id, id, previous: id.nullable(), roll: initiativeInput }),
  z.object({ type: z.literal('delay'), id, after: id, revision }),
  groupCommand,
  z.object({ type: z.literal('mark'), change: markChange, revision, mapRevision: revision }),
  rollCommand,
  sceneForm.extend({ type: z.literal('createScene') }).refine(singleMap),
  sceneForm.extend({ type: z.literal('updateScene'), id }).refine(singleMap),
  z.object({ type: z.literal('selectScene'), id }),
  z.object({ type: z.literal('showScene'), id }),
  z.object({ type: z.literal('deleteScene'), id }),
  z.object({ type: z.literal('undo'), id }),
  z.object({ type: z.literal('copyScene'), id }),
  z.object({ type: z.literal('reorderScene'), before: id, after: id }),
  z.object({ type: z.literal('login'), key: z.string().length(48) }),
  z.object({ type: z.literal('recover'), profile: heroProfile.optional() }),
  z.object({ type: z.literal('cancelRecovery') }),
  z.object({ type: z.literal('transfer'), id, pin: z.string().regex(/^\d{6}$/) }),
  z.object({ type: z.literal('updateProfile'), id, revision, healthRevision: revision, slotRevision: revision,
    profile: heroProfile, character: sheetSource.shape.character.optional() }),
  z.object({ type: z.literal('reward'), id, revision, xp: balance, gp: balance }),
  z.object({
    type: z.literal('inventory'), id, revision, inventory, money, profile: heroProfile.optional(),
    healthRevision: revision.optional(), slotRevision: revision.optional(),
  }),
  z.object({ type: z.literal('curtain'), closed: z.boolean() }),
  look.extend({ type: z.literal('join'), code: z.string().regex(/^\d{4}$/), profile: heroProfile.optional(),
    source: sheetSource.optional(), emblem: classEmblem.optional() }),
  z.object({ type: z.literal('returnHero'), code: z.string().regex(/^\d{4}$/), nickname,
    borrow: z.boolean().optional(), proof: proof.optional() }),
  look.extend({ type: z.literal('addHero'), at: cell, reach }),
  look.extend({
    type: z.literal('add'), ...stats.shape, reach, hp: z.int().min(1).max(healthLimit).nullable(), at: cell,
    hidden: z.boolean(), count: z.int().min(1).max(maxGroup).optional(), start: z.boolean().optional(),
    reveal: reveal.optional(), dossier: dossier.optional(), figure: figure.optional(),
  }),
  look.extend({ type: z.literal('edit'), id, stats: stats.optional(), reach, figureRevision: revision.optional() }),
  z.object({ type: z.literal('health'), id, revision, change: healthChange, deathSaves: deathSaves.optional(),
    showDamage: z.literal(true).optional() }),
  z.object({ type: z.literal('inspiration'), id, revision, active: z.boolean() }),
  z.object({ type: z.literal('slots'), id, revision, change: slotChange }),
  z.object({
    ...resolution.shape,
    type: z.literal('creatureAttack'), id, revision, initiativeRevision: revision,
    attack: z.int().min(0).max(23), target: id, healthRevision: revision,
  }),
  z.object({
    type: z.literal('act'), id, operation: id, revision, initiativeRevision: revision.nullable(),
    actionRevision: revision, slotRevision: revision, request: actRequest,
    aim: resolution.extend({ target: id }).optional(),
    abilityAim: abilityAim.optional(),
  }),
  z.object({
    type: z.literal('adjust'), id, revision,
    change: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('counter'), resource: profileId, delta: z.union([z.literal(1), z.literal(-1)]) }),
      z.strictObject({ kind: z.literal('pact'), delta: z.union([z.literal(1), z.literal(-1)]) }),
      z.strictObject({ kind: z.literal('endConcentration') }),
      z.strictObject({ kind: z.literal('endRage') }),
    ]),
  }),
  z.object({
    type: z.literal('cast'), id, operation: id, revision, initiativeRevision: revision.nullable(),
    actionRevision: revision, slotRevision: revision, request: castRequest, range: spellRange.optional(),
    targets: z.array(id).max(128), area: area.optional(), label: z.string().trim().min(1).max(120),
    resolve: resolution.optional(),
  }),
  z.object({ type: z.literal('resolveCast'), operation: id, show: z.boolean(), revision }),
  z.object({ type: z.literal('defeat'), id, defeated: z.boolean() }),
  z.object({ type: z.literal('action'), id, revision, initiativeRevision: revision, change: actionChange }),
  z.object({
    type: z.literal('move'), id, at: cell, from: cell, turn: id.nullable(), override: z.boolean().optional(),
    waypoints: z.array(cell).max(maxWaypoints).optional(), confirmRange: z.boolean().optional(),
    revision: revision.optional(), initiativeRevision: revision.optional(), relocate: z.boolean().optional(),
    preview: z.object({ path: z.array(cell).max(maxAxis ** 2), cost: z.int().nonnegative(), risk: z.boolean() }).optional(),
  }),
  z.object({ type: z.literal('opportunities'), enabled: z.boolean() }),
  z.object({ type: z.literal('area'), area: area.nullable(), revision }),
  z.object({
    type: z.literal('fog'), mask: z.string().min(1).max(Math.ceil(maxAxis ** 2 / 4)).nullable(),
    revision, mapRevision: revision,
  }),
  z.object({ type: z.literal('cancelMove'), id, request: id }),
  z.object({ type: z.literal('resolveMove'), request: id, reactions: z.array(id).max(maxAxis ** 2) }),
  z.object({ type: z.literal('hide'), id, hidden: z.boolean() }),
  z.object({ type: z.literal('figure'), id, revision, figure }),
  z.object({ type: z.literal('reveal'), id, revision, reveal, dossier: dossier.optional() }),
  z.object({ type: z.literal('remove'), id }),
  z.object({
    type: z.literal('turn'), id: id.nullable(), revision: revision.nullable().optional(),
    remove: z.array(id).max(maxAxis ** 2).optional(),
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
  z.object({ type: z.literal('invite'), open: z.boolean() }),
  z.object({ type: z.literal('selectAddress'), origin: z.string().min(1).max(256) }),
  z.object({ type: z.literal('startSession') }),
  z.object({ type: z.literal('finishSession') }),
  z.object({ type: z.literal('withdraw') }),
  z.object({ type: z.literal('chooseHero'), hero: id.nullable() }),
  z.object({ type: z.literal('decide'), request: id, accept: z.boolean(), hero: id.optional() }),
  z.object({ type: z.literal('revoke'), id }),
  z.object({ type: z.literal('reseat'), id, hero: id }),
  z.object({ type: z.literal('map'), image: jpeg.max(3_500_000).nullable() }),
  calibration.extend({ type: z.literal('calibrate') }),
]).and(z.object({ context: id.optional() }));
export type Command = z.infer<typeof command>;
export type Look = z.infer<typeof look>;
export type Stats = z.infer<typeof stats>;
export type Token = Cell & Omit<Look, 'portrait' | 'speed'> & {
  movement?: MovementState;
  fearSource?: string;
  actions?: Actions;
  turnActs?: TurnActs;
  raging?: boolean;
  turnSpells?: { economy: HeroProfile['spells'][number]['economy']; level: number }[];
  reach?: number;
  health?: Health;
  // Only the GM and the owner receive death saves. Bound heroes persist them in their profile.
  deathSaves?: HeroProfile['deathSaves'];
  deathRoll?: number;
  slots?: SpellSlots;
  healthRevision?: number;
  inspiration?: boolean;
  inspirationRevision?: number;
  defeated?: boolean;
  id: string;
  kind: 'hero' | 'mob';
  group?: string;
  portrait: string | null;
  hidden?: boolean;
  stats?: Stats;
  reveal?: Reveal;
  figure?: Figure;
  figureRevision?: number;
  revealRevision?: number;
  dossier?: Dossier;
  /** Filtered by the server for players and the table display only. */
  enemy?: Enemy;
};
/** Private historical positions, without live stats, portraits or sheet data. */
export type CastPosition = Pick<Token, 'id' | 'name' | 'x' | 'y' | 'figure' | 'hidden'> & { fogged?: boolean };
export type CastSnapshot = {
  caster: CastPosition & Pick<Token, 'kind' | 'color'>;
  alternating: boolean;
  targets: CastPosition[];
};
export type CastNotice = {
  ability?: true;
  partial?: boolean; outcomeId?: string;
  id: string; operation: string; label: string; targets: string[]; area?: Area; level: number;
  range?: SpellRange; attack?: number; save?: NonNullable<HeroProfile['spells'][number]['save']>;
  /** Absent for targeted spells and area notices from older journals. */
  snapshot?: CastSnapshot;
};
/** A short-lived change on the public screen. Never include remaining HP or the GM's undo ticket. */
export type DisplayImpact = { id: string; token: string; expiresAt: number } & (
  { lost: number; absorbed: number } | { corrected: true }
);
export interface View {
  campaign?: { id: string; name: string; rules: string; version: number; backups?: boolean };
  campaigns?: { id: string; name: string }[];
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
  /** GM only. Never include in the TV preview or public projection. */
  casts?: CastNotice[];
  /** Single result for the authenticated owner, even when the map is hidden. */
  sessionResult?: SessionResult;
  sessionFinished?: true;
  /** GM only. The last confirmed result per hero, and number still playing. */
  sessionResults?: SessionResult[];
  activeTransfers?: number;
  sheet?: Pick<HeroProfile, 'characterId' | 'transferId' | 'inventory' | 'money' | 'xp'
    | 'pact' | 'resources' | 'concentration' | 'deathSaves'> & {
    exhaustion?: number;
    build: string;
    level: number;
    revision: number;
    operation?: string;
    turnSpells?: Token['turnSpells'];
    turnActs?: TurnActs;
    raging?: boolean;
  };
  art?: { id: string };
  mapRevision?: number;
  grid?: Grid;
  undo?: { id: string; label: string; healthTarget?: string };
  /** GM only. An independent edit can coexist with a reversible combat result. */
  combatUndo?: string;
  /** Current creature's own printed attack data. GM projection only. */
  activeWeapons?: ({ range?: { normal: number; long?: number }; rider?: string } | null)[];
  rolls?: Roll[];
  area?: Area;
  areaRevision?: number;
  locationId?: string;
  locationName?: string;
  blank?: boolean;
  /** GM catalogue only. The preload URL is distinct from both live projections. */
  locations?: (LocationInfo & {
    preload?: { id: string; art: string; tiles: { level: number; col: number; row: number }[] };
  })[];
  activeId?: string;
  soundtrack?: YouTubeTrack | null;
  tokens: Token[];
  map: string | null;
  turn: string | null;
  opportunities?: boolean;
  riskyCells?: string[];
  pendingMove?: PendingMove;
  awaitingLocation?: string;
  initiativeRevision?: number;
  initiativeCall?: CollectionView;
  initiative?: { order: string[]; round: number; scores?: Record<string, number>; revision: number; canDelay?: boolean };
  presentation?: { image: string; caption: string };
  curtain?: boolean;
  // GM only. preview is the selected scene after opening. live is the TV
  // projection when the GM is preparing another location behind the scenes.
  preview?: View;
  live?: View;
  paused?: boolean;
  self?: string;
  invite?: string;
  playUrl?: string;
  addresses?: { origin: string; label: string }[];
  displayKey?: string;
  displays?: number;
  online?: string[];
  gmHeroes?: string[];
  /** Private reference for the GM, keyed by the token ID on this scene. */
  heroCards?: Record<string, Pick<HeroProfile, 'level' | 'ac' | 'initiative' | 'size' | 'passivePerception'
    | 'darkvision' | 'money' | 'xp'> & { revision?: number }>;
  lobby?: { moderated: boolean; requests: Applicant[]; sheetHeroes: string[];
    nicknames?: Record<string, string>; reserved?: string[] };
}
export interface Applicant {
  request: string;
  nickname?: string;
  verification?: string;
  candidates?: { id: string; characterId: string }[];
  borrow?: boolean;
  name: string;
  color: string;
  portrait?: string | null;
  sheet: boolean;
  nextSession?: boolean;
  hero?: string;
  recovery?: boolean;
}
export interface WaitingRoom {
  verification?: string;
  choices: { id: string; name: string; color: string }[];
  hero?: string;
  recovery?: boolean;
}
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
  | { type: 'ack'; drag?: true; key?: string; id?: string; pin?: string; waiting?: WaitingRoom; admission?: Admission }
  | { type: 'reject'; reason: 'invalid' | 'fit' | 'paused' | 'dragging' | 'pending' | 'range' | 'blocked' | 'stale' | 'access' | 'occupied' | 'full' | 'login' | 'code' | 'pin' | 'save' | 'duplicateHero' | 'duplicateScene' | 'sceneChanged' | 'party' | 'differentBuild' | 'spendingConflict' }
  | { type: 'image'; hash: string; data: string }
  | { type: 'view'; view: View };
