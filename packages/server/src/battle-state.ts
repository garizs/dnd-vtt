import { z } from 'zod';
import type { Active, Actor, Clock, Companion, Economy, Effect, Expiry, Item, Mark, Place, Resource, Shapechange, State, Stored } from '@garizs/dnd-core/engine/world';

/** Только устойчивое состояние. Внешняя книга и функции карты при открытии собираются заново.
 * Ключи вложенного выбора не обязаны быть UUID, номера фигур на столе обязаны. */
const id = z.uuid(), word = z.string().max(512), key = word.min(1).refine(s => !['__proto__', 'prototype', 'constructor'].includes(s));
const flag = z.boolean().optional(), count = z.int().nonnegative(), n = z.number(), names = z.array(word).max(4096);
const points = z.strictObject({ x: z.int(), y: z.int(), z: n.optional() });
const at = z.array(points).max(40_000);
const ids = z.array(id).max(40_000);
const dictionary = <T extends z.ZodType>(value: T) => z.custom<Record<string, unknown>>(x => !!x && typeof x === 'object'
  && !Array.isArray(x) && !Object.hasOwn(x, '__proto__') && Object.keys(x).length <= 40_000).pipe(z.record(key, value));
const scores = dictionary(n), picks = dictionary(names);
const build = z.strictObject({
  classes: scores.optional(), classFloor: scores.optional(), subclasses: names.optional(), race: word.optional(), ancestry: names.optional(), feats: names.optional(),
  selected: names.optional(), excluded: names.optional(), learned: names.optional(), spellbook: names.optional(), prepared: names.optional(), choices: picks.optional(),
});
const weapon = z.strictObject({
  id: key, name: word, mode: z.enum(['melee', 'ranged']), tags: names, props: names, range: n, long: n.optional(),
  thrown: z.strictObject({ normal: n, long: n.nullable() }).optional(),
  extra: z.array(z.strictObject({ dice: z.tuple([count, count]), type: word, flat: n.optional() })).optional(),
  ability: word, dice: z.tuple([count, count]), damage: word, proficient: z.boolean(), hit: n.optional(), plus: n.optional(), flat: n.optional(),
});
const item = z.strictObject({
  id: key, kind: word, name: word, count, ref: word.optional(), weapon: weapon.optional(), worn: flag, held: flag,
  enchantments: names.optional(), attuned: flag, magic: flag, tags: names.optional(), skill: word.optional(), spell: word.optional(), baseId: word.optional(), magicId: word.optional(), active: flag,
  materials: names.optional(), gold: n.optional(), weight: n.optional(), handed: n.optional(), owner: word.optional(), maker: word.optional(),
  stats: z.strictObject({ acBonus: n.optional(), abilityBonuses: scores.optional() }).optional(),
  armor: z.strictObject({ cat: word, base: n, dex: z.boolean(), max: n.nullable(), stealth: z.boolean(), str: n }).optional(),
}) satisfies z.ZodType<Item>;
const resource = z.strictObject({
  used: count, max: count, renew: z.enum(['attack','action','day','effect','turn','ownTurn','round','short','long','dawn','initiative','week','never']),
  die: count.optional(), recharge: count.optional(),
});
const spells = z.array(z.strictObject({ ref: key, bonus: z.boolean(), level: count }));
const turn = z.strictObject({
  deathSave: z.literal(true).optional(), interaction: flag, action: count, bonus: count, reaction: count, attacks: count, moved: n.nonnegative(), legendary: count, odd: z.literal(true).optional(), trail: at, attacked: names,
  hurt: n.nonnegative(), spells, ordered: flag, dodging: flag, disengaged: flag, surprised: flag,
  series: z.strictObject({ key, part: count, left: z.array(count) }).optional(),
});
const source = z.strictObject({
  id: key, cls: word.optional(), ability: word, mod:n.optional(), dc: n.optional(), hit: n.optional(), via: word.optional(), free: flag, prepared: flag, ritual: flag, stock: key.optional(), fixedSlot: count.optional(),
});
const body = {
  magic: dictionary(z.array(source)).optional(), name: word, species: word.optional(), type: word, kinds: names, size: word,
  alignment: word.optional(), cr: n.optional(), level: count, prof: n.optional(), scores, saves: scores, skills: scores,
  reachOverride:n.nonnegative().optional(), initiativeBonus: n.optional(), trained: names, expertise: names, casting: word.optional(), spellAttack: n.optional(), spellDc: n.optional(), ac: n.optional(),
  speed: z.partialRecord(z.enum(['walk','fly','swim','climb','burrow','hover']), n), senses: scores, hitDie: count.optional(),
  maxHp: count, hpOverride: count.optional(), known: names, restChoices: picks.optional(), build: build.optional(), hp: count, temp: count, dead: flag, stable: flag, stableUntil: n.optional(), success: count, failed: count, diedAt: count.optional(),
};
const actor = z.strictObject({
  ...body, manualSaves: z.literal(true).optional(), detached: z.literal(true).optional(), noHp: z.literal(true).optional(), id, side: key, player: id.optional(), position: points, initiative: n, npc: flag, object: flag, plane: word.optional(),
  pact: z.strictObject({ level: count, left: count, max: count }).optional(), items: z.array(item), slots: scores, slotMax: scores, createdSlots:scores.optional(),
  stock: dictionary(resource), diceLeft: count, turn, focus: word.optional(), summonedBy: id.optional(), controller: id.optional(), hiddenFrom: ids.optional(),
  exhaustion: count.optional(), weight: n.optional(), mount: id.optional(), languages: names.optional(), racialSenses: scores.optional(),
  tempSource: word.optional(), traits: scores.optional(), inventoryKnown: flag, flags: names.optional(), orders: names.optional(),
  lastSpells: spells.optional(), secretType: flag,
}).refine(a => (!a.detached || a.object && a.noHp && !a.player) && (!a.pact || a.pact.left <= a.pact.max)
  && Object.values(a.slots).every(left => Number.isSafeInteger(left) && left >= 0)) satisfies z.ZodType<Actor>;
const expiry = z.strictObject({
  condition: n.optional(), rounds: n.optional(), long:z.literal(true).optional(), owner: word.optional(), edge: z.enum(['start','end']).optional(), fromTurn: count.optional(),
  rest: z.enum(['short','long','dawn']).optional(), moving: word.optional(), site: word.optional(), action: word.optional(), timer: count.optional(),
});
const binding = {
  stored: z.strictObject({ spell: key, part: count, slot: count, dc: n, hit: n, ability: key, choices: picks.optional(), form: key.optional() }).optional(),
  hidden: flag, retry: z.strictObject({ ability: key, dc: count, edge: z.enum(['start','end']) }).optional(),
  key, ref: key, origin: key, source: word, provenance: word.optional(), importedFrom: word.nullable().optional(), bearer: word, slot: count, cast: word, choices: picks, expiry: z.array(expiry), created: count,
  retype:z.strictObject({from:key,to:key}).optional(),maxDamage:z.literal(true).optional(),saveDis:z.literal(true).optional(),
  dc:n.optional(), focus: word.optional(), power: n.optional(), stacks: count, rolls: scores.optional(), spent: n.optional(), total: n.optional(),
  cramped: z.literal(true).optional(), path: z.array(z.union([n, word])).optional(), parent: word.optional(), group: word.optional(), item: word.optional(), summoned: word.optional(), activeWhile: z.array(n).optional(),
};
const area = z.strictObject({
  s: z.enum(['sphere','cube','cone','line','cylinder','square','wall','hemisphere','cells']), size: n,
  height: n.optional(), depth: n.optional(), width: n.optional(), thick: n.optional(), ring: n.optional(), bottomRadius: n.optional(),
  cells: at.optional(), direction: points.optional(), angle:n.optional(), crossing:z.literal(true).optional(),
  side:z.enum(['left','right','inside','outside']).optional(), maxRing:n.optional(), count:count.optional(), least: n.optional(), reach: z.literal(true).optional(),
});
/** Отложено только использование записи книги. Исправление мастера из архива
 * выдать за заготовленное действие нельзя. Цель выбирается при срабатывании. */
const prepared = z.strictObject({
  command: z.strictObject({
    type: z.literal('use'), actor: id, skill: key, part: count.optional(), active: key.optional(), by: id.optional(),
    slot: count.optional(), pact: flag, magic: key.optional(), weapon: key.optional(), item: key.optional(),
    form: key.optional(), prepare:key.optional(), way: count.optional(), picks: picks.optional(),
    place: key.optional(), mode: z.enum(['advantage', 'disadvantage', 'normal']).optional(),
  }),
  when: z.enum(['seen', 'nearer', 'step', 'attack', 'cast', 'manual']),
  watch: id.optional(), seen: ids.optional(), slowed: z.literal(true).optional(),
});
const active = z.discriminatedUnion('kind', [
  z.strictObject({ ...binding, kind: z.enum(['effect','spell']), ready: prepared.optional() }),
  z.strictObject({ ...binding, kind: z.literal('zone'), known: ids.optional(), unseen: z.literal(true).optional(), at: points, near: points.optional(), area, spare: names, follows: word.optional(), body: count.optional(), gaps: at.optional(), pieces: z.array(z.strictObject({ cells: at, hp: n })).max(40_000).optional(), hp: n.optional(), burns: word.optional(), flow: n.optional(), wind: n.optional() }),
  z.strictObject({ ...binding, kind: z.literal('form'), before: z.strictObject(body), into: key }),
  z.strictObject({ ...binding, kind: z.literal('being'), quarry: id.optional(), was: id.optional(), idle: z.enum(['dodge','defend','nothing','attackNearest','retaliate']).optional(),
    order: z.enum(['own','afterMe','myTurn','none']), under: z.enum(['me','gm','itself']), step: n.optional() }),
]) satisfies z.ZodType<Active>;
const clock = z.strictObject({
  order: ids, current: word, round: count, turn: count, elapsed: n, sequence: count,
  resume: id.optional(), extra: ids.optional(), night: flag,
  marks: z.array(z.strictObject({ kind: key, by: word, to: word.optional(), ref: word.optional(), weapon: word.optional(), part: count.optional(), action: z.literal(true).optional(), n: n.optional(), turn: count, round: count })),
});
export const battleState = z.strictObject({
  ground: z.array(z.strictObject({ at: points, item })).optional(), actors: dictionary(actor), active: z.array(active), clock,
}).refine(s => Object.entries(s.actors).every(([key, unit]) => key === unit.id)
  && new Set(s.active.map(a => a.key)).size === s.active.length
  && new Set(s.clock.order).size === s.clock.order.length
  && s.clock.order.every(id => Object.hasOwn(s.actors, id) && !s.actors[id]?.detached)
  && (!s.clock.current || Object.hasOwn(s.actors, s.clock.current))) satisfies z.ZodType<State>;

/** Каждое поле боя описано в схеме, иначе стол откажется сохранять ход. Забытое поле называет сборка. */
type Forgotten<T, S extends z.ZodType> = Exclude<keyof T, keyof NonNullable<z.infer<S>>>;
type Row<K extends Active['kind']> = Extract<z.infer<typeof active>, { kind: K }>;
const complete: Record<Forgotten<Omit<Actor, 'unknown' | 'looks' | 'external'>, typeof actor> | Forgotten<Item, typeof item> | Forgotten<Economy, typeof turn> | Forgotten<Resource, typeof resource> |
  Forgotten<Expiry, typeof expiry> | Forgotten<Clock, typeof clock> | Forgotten<State, typeof battleState> | Forgotten<Stored, typeof binding.stored> |
  Exclude<keyof Place, keyof Row<'zone'>> | Exclude<keyof Effect, keyof Row<'effect'>> | Exclude<keyof Shapechange, keyof Row<'form'>> | Exclude<keyof Companion, keyof Row<'being'>> |
  Exclude<keyof Mark, keyof z.infer<typeof clock>['marks'][number]> | Exclude<keyof Place['area'], keyof z.infer<typeof area>>, true> = {};
void complete;

/** Полный снимок не должен затереть позднейшие правки другой фигуры при выборочной отмене.
 * Раскладку по полям берём из тех же схем, которыми читаем архив. */
export const battleUndo = {
  parts: {
    actors: { record: { parts: {
      ...Object.fromEntries(Object.keys(actor.shape).map(k => [k, 'value' as const])),
      hp: 'amount', temp: 'amount', slots: { record: 'amount' }, stock: { record: 'value' },
      turn: { record: 'value' }, items: { rows: (i: Item) => i.id },
    } } },
    active: { rows: (a: Active) => a.key, drop: true, ordered: true },
    ground: { rows: (drop: NonNullable<State['ground']>[number]) => drop.item.id, optional: true },
    clock: { record: 'value' },
  },
} as const;
