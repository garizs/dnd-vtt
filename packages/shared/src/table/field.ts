import { counterflow, type Flow, type Ground } from '@garizs/dnd-core/geometry/path';
import type { Sign } from '@garizs/dnd-core/influence';
import { conditions } from '@garizs/dnd-core/data/states';
import { damageTypes, type DamageType } from '@garizs/dnd-core/items';
import type { Carry, Ability, Condition, Creature, Mechanic, Mod, Placed } from '@garizs/dnd-core/mechanic';
import type { Wound } from '@garizs/dnd-core/study';
import type { DiceMode, StudyPart, StudyView } from '@garizs/dnd-ui/play';
import { z } from 'zod';
import type { RollMode } from './dice.ts';
import { flies, throughObjects } from './movement-speed.ts';
import { drawing, everHeroes, profileId, skill, stat } from './profile.ts';
import type { Cell, Grid, Token } from './protocol.ts';
export type { DiceMode, StudyPart };

/* Honest fight: places on the field, what a creature does with them, own dice,
 * the study of an enemy and the end of a fight. The schemas are the sender's
 * side only. Who may do it, and when, is decided by the server. */

/** What an order throws: the attack of whoever gives it or the save of the target, and the dice. */
export type OrderHit = { bonus?: number; save?: { ability: Ability; dc: number; half?: true }; parts: { formula: string; type: DamageType }[] };
/** What an order does for its price, for its tile. strike: feet from the thing to its target. */
export type OrderTold = { art?: string; strike?: number; hit?: OrderHit; /** A contest: what is added to the die of the thing. */ versus?: number; /** Feet. */ push?: number };
/** A place as this screen may know it: lava, a cloud of gas, a spiritual weapon. */
type CommandBlow = { melee: boolean; weapon: boolean; edges?: readonly import('@garizs/dnd-core/mechanic').CheckEdge[] };
export type FieldMagic = { dispellable?: true; creation?: { material: 'force'; invisible?: true; noDispel?: true } };
export type PlaceView = FieldMagic & {
  /** Связь видимой части с местом, только для прицела владельца. */
  section?: { area: string; order: string; layer?: string };
  uid: string; kind: 'thing' | 'zone' | 'wall'; name: string; art: string; at: Cell;
  /** Cells on a side of a thing. */
  width?: number;
  cells: Cell[];
  /** Видимые участки, по которым можно ударить оружием. */
  strike?: Cell[];
  /** A step, an entry, the start or the end of a turn here threatens with something. */
  hurts?: true;
  /** Удар только на границе хода. За проход через область его не будет. */
  turnOnly?: true;
  /** Удар при входе. По умолчанию только первый вход за ход. */
  once?: true;
  /** Повторный вход за тот же ход тоже считается. */
  everyEntry?: true;
  /** The cells around where it strikes too: «Страж веры». */
  near?: Cell[];
  difficult?: true;
  flow?: Placed['flow'];
  /** difficult, but dearer: a foot of the way costs so many. */ price?: number;
  /** closed, but not to these: the undead at «Преграда жизни», whoever is inside already. */ free?: string[];
  /** Снаряды, бывшие под куполом. На телефоне только свои. */ shots?: Record<string, string[]>;
  /** Whom it does not let out: «Магический круг» the other way round. */ keeps?: string[];
  /** У вещи есть объём, сквозь неё можно пройти бестелесным. */ material?: true;
  /** PHB RU, с. 236. Активная сторона входа в градусах. */ facing?: number;
  /** Nobody passes. */
  closed?: true;
  /** Кому закрыты вход и атака. Только уже видимые фигуры. */ repels?: string[];
  /** PHB RU, с. 276. Стена на обоих планах. */ ethereal?: true;
  /** Для прицела владельца и мастера, без Сл и названий наложений. */
  ward?: Pick<Placed, 'cells' | 'inside' | 'anchors'>;
  /** Heavily obscured. */
  heavy?: true;
  /** It is darkness that hides, not fog or smoke. */ dark?: true;
  /** Neither a blow nor a spell goes through: «Силовая стена». */ solid?: true; /** The walls inside are open: «Создание прохода». */ opens?: true;
  /** What whoever stands behind it gets against a blow through it: «Стена клинков», «Водяная стена». */ behind?: Mod[];
  /** Arrows do not fly through it: «Стена ветров». */ deflects?: true;
  /** Feet. */
  height?: number;
  follows?: true;
  /** Whom it leaves alone: the friends of «Духовные стражи». Only those this screen can see. */
  spares?: string[];
  /** The owner, if this screen can see it. */
  from?: string;
  /** Rounds to the end. */
  left?: number;
  /** For the owner and the GM: he may end it, for this price. */ dismiss?: 'action' | 'bonus';
  /** For the owner and the GM. */
  order?: OrderTold & { feet: number; cost: 'action' | 'bonus'; spent?: true;
    /** The spell that has left it. */
    spell?: string;
    /** Другие приказы той же ценой: рука Бигби бьёт, толкает, хватает или заслоняет. */
    also?: (OrderTold & { id: string; name: string })[] };
  /** What the place does at the word of its owner, for him and the GM. The rest of the act is in the record of the spell. */
  acts?: { spell: string; power: number; chosen?: Record<string, string>; list: { id: string; /** Its price is spent, or it has been done in this turn. */ spent?: true; bonus?: number; dc?: number; parts?: OrderHit['parts'] }[] };
  /** Горящие клетки известной области в открытой части карты. */
  burning?: Cell[];
  /** Что может изменить мастер в выбранной клетке. */
  support?: 'flat' | 'anchored' | 'loose'; flammable?: true;
  /** GM only. */
  secret?: true; dc?: number; note?: string; trigger?: true;
  /** What can be broken, for the GM alone. pieces: every stretch of a wall has hit points of its own. */
  body?: { ac?: number; hp?: number; pieces?: { cells: Cell[]; hp: number }[]; weak?: DamageType[] };
  /** GM only: who has already found the secret place out. */
  known?: string[];
};

/** The table keeps no height of flight, so everybody flies at this one: above the lava, inside the cloud. */
export const flightFeet = 5;

/** What the known places mean for the way of this figure, the same as in groundOf of Core. A cell is y * cols + x.
 * danger: where a step ends under a blow. */
export function groundOf(field: readonly PlaceView[] | undefined, actor: Token, { cols, rows }: Pick<Grid, 'cols' | 'rows'>, inAir = flies(actor)): {
  against?: Ground['against']; difficult: Set<number>; dear: Map<number, number>; closed: Set<number>; danger: Map<number, PlaceView[]>;
} {
  const flows: Flow[] = [];
  const difficult = new Set<number>(), dear = new Map<number, number>(), closed = new Set<number>(), danger = new Map<number, PlaceView[]>();
  const key = ({ x, y }: Cell) => y * cols + x;
  for (const one of field ?? []) {
    const { height = Infinity, cells, near = [] } = one, under = inAir && height <= flightFeet;
    if (one.repels?.includes(actor.id) || one.closed && !under && !one.free?.includes(actor.id)) {
      const terrain = one.material && throughObjects(actor) ? difficult : closed;
      for (const cell of cells) terrain.add(key(cell));
    }
    if (one.keeps?.includes(actor.id)) { const inner = new Set(cells.map(key)); for (let i = 0; i < cols * rows; i++) if (!inner.has(i)) closed.add(i); }
    // One's own aura goes along, and there is no walking into it.
    if (one.spares?.includes(actor.id) || (one.follows && one.from === actor.id)) continue;
    if (one.flow && !under) flows.push({ ...one.flow, cells });
    if (one.difficult && !under) for (const cell of cells) {
      difficult.add(key(cell));
      if (one.price) dear.set(key(cell), Math.max(dear.get(key(cell)) ?? 0, one.price - 1));
    }
    // The strip around reaches at least five feet higher than the place itself.
    const reached = one.hurts && !one.turnOnly ? [...under ? [] : cells, ...inAir && !height ? [] : near] : [];
    for (const cell of new Set(reached.map(key))) danger.set(cell, [...danger.get(cell) ?? [], one]);
  }
  return { difficult, dear, closed, danger, against: counterflow(flows, cols) };
}

const id = z.uuid();
const party = z.array(id).max(everHeroes);
const at = z.strictObject({ x: z.int().min(0), y: z.int().min(0) });
const revision = z.int().nonnegative();
// Without initiative there is no queue and nothing to compare, as for the first aid.
const turn = { revision, initiativeRevision: revision.nullable() };
const difficulty = z.int().min(1).max(60);
/** The number of a place or of an effect. */
const uid = z.string().min(1).max(120);
/** Editor limit for one place. */
export const maxPlaceCells = 2000;
const cells = z.array(at).max(maxPlaceCells);

/** What the GM makes up. The damage is a formula, the server reads it. */
export const customPlace = z.strictObject({
  name: z.string().trim().min(1).max(80), art: drawing,
  damage: z.strictObject({ dice: z.string().trim().min(1).max(64), type: z.enum(damageTypes) }).optional(),
  save: z.strictObject({ ability: stat, dc: difficulty, half: z.literal(true).optional() }).optional(),
  /** While inside. */
  condition: z.enum(conditions).optional(),
  difficult: z.literal(true).optional(), heavy: z.literal(true).optional(), closed: z.literal(true).optional(),
  height: z.int().min(0).max(999).optional(),
  /** Strikes on a step only, and the tool hides it by itself. */
  trap: z.literal(true).optional(),
});
export type CustomPlace = z.infer<typeof customPlace>;
const placeChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('put'), what: z.union([z.strictObject({ preset: profileId }), z.strictObject({ custom: customPlace })]),
    cells: cells.min(1), dc: difficulty.optional(), secret: z.literal(true).optional() }),
  // The whole new list. An empty one removes the place.
  z.strictObject({ kind: z.literal('cells'), uid, cells }),
  z.strictObject({ kind: z.literal('ignite'), uid, at }),
  z.strictObject({ kind: z.literal('trigger'), uid, who: id }),
  z.strictObject({ kind: z.literal('support'), uid, by: z.enum(['flat', 'anchored', 'loose']) }),
  // Somebody has struck the wall or the thing: the piece under the cell takes it.
  z.strictObject({ kind: z.literal('hit'), uid, at, amount: z.int().min(1).max(999), type: z.enum(damageTypes).optional() }),
  z.strictObject({ kind: z.literal('move'), uid, at }),
  z.strictObject({ kind: z.literal('remove'), uid }),
  z.strictObject({ kind: z.literal('secret'), uid, on: z.boolean() }),
]);
export type PlaceChange = z.infer<typeof placeChange>;
/** revision is view.fieldRevision. */
export const placeCommand = z.object({ type: z.literal('place'), revision, change: placeChange });
/** The GM drives a figure away in a straight line. */
export const pushCommand = z.object({ type: z.literal('push'), id, at });
/** What an effect lets its bearer or its caster do now. id goes into thing of the order. attack, save and parts are of whoever orders: his own numbers. */
export interface EffectOrderView {
  id: string; /** The effect it belongs to. */ effect: string; name: string; art: string;
  /** Its companion does it, called by this rule: see Mechanic.by. */ by?: string;
  cost: 'action' | 'bonus' | 'attack' | 'free' | 'reaction'; /** Not in this turn any more. */ spent?: true; /** Одна из атак уже начатого действия: действие второй раз не тратится. */ open?: true; /** How many are left: pebbles, meteors. */ left?: number;
  aim: { kind: 'burst'; reach: number; beside: { reach: number; feet: number } } | { kind: 'jump'; reach: number; sight: boolean; flown?: true; wall?: Cell[]; mover?: string; beside?: (Cell & { width: number })[] } | { kind: 'none'; /** Whom it goes for by itself. */ on?: string } | { kind: 'creature'; reach: number; count?: number; split?: true; others?: true; sight?: true; /** Дальше этого помеха. */ normal?: number; who: 'enemy' | 'ally' | 'any'; /** Каждую цель ставят в клетку: не дальше стольких футов от хозяина и от неё самой. */ spots?: Carry }
    | { kind: 'area'; shape: 'sphere' | 'cone' | 'line' | 'cube' | 'cylinder'; size: number; width?: number; reach: number; self: boolean };
  /** Бьёт всех врагов вокруг того, кого коснулся: радиус в футах. */ around?: number;
  /** Черта того, кто бьёт, для прицела при укрытии цели. */
  throughCover?: string;
  blow?: CommandBlow;
  attack?: number; ability?: Ability; /** Удар вблизи, а не выстрел. */ melee?: true; save?: { ability: Ability; dc: number; half?: true }; parts?: { dice: string; type?: string }[];
  /** Какие состояния приносит. */ states?: Condition[]; /** Что даёт самому себе, знаками наложения. */ gives?: Sign[]; /** Возвращает в руку то, чем бьют: место ему среди ударов. */ returns?: true;
}

/** Who throws: the table, the player with the faces named, or only with the total. */
export const diceMode = z.enum(['table', 'hand', 'self'] as const satisfies readonly DiceMode[]);
export const habitCommand = z.object({ type: z.literal('habit'), id, chase: z.enum(['auto', 'ask']).optional(), dice: diceMode.optional() });
export const mobDiceCommand = z.object({ type: z.literal('mobDice'), dice: diceMode });

/** The GM asks heroes for a check or for a save, exactly one of the two. A mob only saves, and alone. dc null: the GM judges
 * the total. secret: the player does not see it. */
export const askCheckCommand = z.object({
  type: z.literal('askCheck'), ids: party.min(1), skill: skill.optional(), save: stat.optional(), dc: difficulty.nullable(), secret: z.boolean(),
});
export const checkCommand = z.object({ type: z.literal('check'), id, skill });

const way = z.enum(['lore', 'perception', 'insight']);
export type StudyWay = z.infer<typeof way>;
export const studyPart = z.enum(['ac', 'hp', 'wound', 'defence', 'stats', 'acts', 'traits', 'mood'] as const satisfies readonly StudyPart[]);
export const studyCommand = z.object({ type: z.literal('study'), id, target: id, way, ...turn });
/** kind comes from kindOf in scenes.ts. parts is the whole list, an empty one forgets the kind. */
export const monsterKind = z.string().min(1).max(120);
export const knownCommand = z.object({ type: z.literal('known'), kind: monsterKind, parts: z.array(studyPart).max(8) });
export const moodLimit = 120;
/** What this figure is about to do, in the GM's words. */
export const moodCommand = z.object({ type: z.literal('mood'), id, text: z.string().trim().min(1).max(moodLimit).nullable() });

/** The share of outcomes, by creature. Nobody is listed whose defence the table does not know. */
export interface StrikeHint { delayedDamage?: Mechanic['delayedDamage']; bonus: number; dice?: string; damage: { formula: string; type?: string }[]; crit?: number }
export type Odds = Record<string, { percent: number; mode: RollMode; strike?: StrikeHint }>;

/** Why own dice are refused: the limits of the total, or the faces one of which has to be named. */
export type Bad = { min?: number; max?: number; faces?: number[] };

/** What a creature can do, without what is left of it. */
export type StudyAct = Pick<Mechanic, 'id' | 'name' | 'art' | 'target' | 'check' | 'outcome' | 'spell' | 'lasts'>;
/** What this seat knows about a creature, and how to learn more. A closed part is absent. The words are the screen's business. */
/** What the table does not count by itself and the GM needs in the middle of a fight, straight from the record of the creature. */
export type StudyBody = Pick<Creature, 'senses' | 'passive' | 'skills' | 'languages' | 'multi'>;
export type Study = Omit<StudyView, 'name' | 'art' | 'color' | 'conditions' | 'wound' | 'acts'> & {
  wound?: Wound; acts?: StudyAct[];
  /** What the badges of defence cannot say: a condition, states, the GM's own text. */
  guard?: string;
  /** For the GM alone: the numbers of the mob that do not follow the rules because the GM has set them, by the names of Creature.own. */
  own?: Record<string, number>;
  /** For the GM alone. */
  body?: StudyBody;
  /** What the table itself does not know about this figure. Such a part is not drawn at all, not even locked. */
  none?: StudyPart[];
  /** defence, guard, stats, acts, traits and body are the same as those of this creature. */
  like?: string;
  ways: { key: StudyWay; skill: z.infer<typeof skill>; bonus: number }[];
};
