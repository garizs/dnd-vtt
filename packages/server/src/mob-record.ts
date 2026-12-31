import { bookCreatures } from '@garizs/dnd-core/book';
import { hitsOf, initiativeOf, sharesCell } from '@garizs/dnd-core/creature';
import { creatureCards, creatureTypeNames } from '@garizs/dnd-core/data/creatureCards';
import { creature as printed } from '@garizs/dnd-core/data/creatures';
import type { Amount, Creature, DamageType, Mechanic, Mod, Ward } from '@garizs/dnd-core/mechanic';
import { amountsOf, blankMob, buildMob, creatureTypes, recipeOf, recipeOfOld, strikeOf, typeChoice, typeKey, type MobAct, type MobRecipe } from '@garizs/dnd-core/mob';
import { attackDamage, typeArt, type Creature as Plain, type MobTemplate } from '@vtt/shared/table/bestiary.ts';
import { healthLimit } from '@vtt/shared/table/health.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import type { Dossier } from '@vtt/shared/table/reveal.ts';
import { same } from './changes.ts';
import { creatureArt } from './srd/art.ts';
import { traitsOf } from './srd/catalog.ts';
import { conditionWords, damageWords, mundaneWords } from './srd/dossier.ts';

/* A mob of the GM's own and the figures made of it. The recipe and the record are of Core. Here is what the table keeps
 * beside them: the plain fields older screens read, the words of the card, and how an entry of an earlier build becomes a recipe. */

const limits = { number: 99, distance: 999, attacks: 24 };
const within = (n: number, max: number) => Math.max(-max, Math.min(max, n));
/** The longest melee reach. A creature without one stands with the usual five feet, like the printed ones. */
export function reachOf({ acts }: Creature): number {
  const all = acts.flatMap(({ check, target }) => check?.kind === 'attack' && check.mode === 'melee' && target.kind === 'creature' ? [target.reach] : []);
  return all.length ? within(Math.max(...all), limits.distance) : 5;
}
/** In the letters of a formula, the way an attack of a figure is written down. */
const written = (dice: Amount): string => 'fixed' in dice ? String(dice.fixed) : 'n' in dice ? !dice.n ? String(dice.plus ?? 0) : `${dice.n}d${dice.d}${dice.plus ? (dice.plus > 0 ? '+' : '') + dice.plus : ''}` : '';
type Strike = Plain['attacks'][number];
type Parts = Extract<NonNullable<Mechanic['outcome']['hit']>[number], { kind: 'damage' }>['parts'];
/** The parts one line of an attack holds: the first and those of the same type after it, «2d6+1d4». Others are not seen in the line. */
function inLine(parts: Parts): Parts {
  const other = parts.findIndex(p => !same(p.type, parts[0]!.type) || !written(p.dice));
  return other < 0 ? parts : parts.slice(0, other);
}
/** The attacks of a record as the lines of older screens, each with the act it tells of. */
const strikesOf = (acts: readonly Mechanic[]): { id: string; line: Strike }[] => acts.flatMap(({ id, name, check, target, outcome, spell, blow }) => {
  if (check?.kind !== 'attack' || spell || blow || target.kind !== 'creature' || !('fixed' in check.bonus)) return [];
  const parts = outcome.hit?.find(e => e.kind === 'damage')?.parts ?? [], [first] = parts, sum = inLine(parts).map(p => written(p.dice)).join('+').replaceAll('+-', '-');
  // The line only retells the act. What it has no letters for stays in the act: a line the table refuses would keep the whole mob from being saved.
  const damage = attackDamage.safeParse(sum).success ? sum : '';
  return [{ id, line: { name: name.slice(0, 80), hit: within(check.bonus.fixed, limits.number), damage, ...(check.mode === 'melee' && { reach: within(target.reach, limits.distance) }),
    ...(typeof first?.type === 'string' && { type: first.type }) } }];
}).slice(0, limits.attacks);

/** The fields of a figure for the queue, the sight, the movement and the screens that know nothing of records. */
export function plainOf(record: Creature): Plain {
  const { walk, ...speeds } = record.speeds, shares = sharesCell(record);
  return { size: record.size, type: creatureTypeNames[shares ? 'swarm' : record.type]!, initiative: within(initiativeOf(record), limits.number),
    darkvision: within(record.senses.darkvision ?? 0, limits.distance), speeds, attacks: strikesOf(record.acts).map(s => s.line), ...(shares && { shares }) };
}
/** The danger of a figure for the difficulty of a fight: of its own record or of the book. */
export const crOfFigure = ({ record, stats }: Pick<Token, 'record' | 'stats'>): string | undefined =>
  record?.cr ?? (stats?.creature?.srd ? printed(stats.creature.srd)?.cr : undefined);
/** The hit points of a figure made of this record. */
export const healthOf = (record: Creature): number => Math.min(healthLimit, hitsOf(record));

/** The defences in the words of the card. The rules never read them: they are for the GM and for the players the GM shows them to. */
const guardWords = { weak: 'Уязвимость', resist: 'Сопротивление', immune: 'Иммунитет к урону' } as const;
const exceptWords = { adamantine: ' без адамантина', silver: ' без серебрения' } as const;
const listed = (words: string[]) => words.length < 2 ? words.join('') : words.slice(0, -1).join(', ') + ' и ' + words.at(-1);
function wardWords({ damage, from, except, ask }: Ward): string {
  if (from === 'spells') return damage === 'all' ? 'урон от заклинаний' : listed(damage.map(damageWords)) + ' от заклинаний';
  return (damage === 'all' ? 'любой урон' : listed(damage.map(damageWords))) + (from === 'magical' ? ' от магического оружия' : ` ${mundaneWords}${except ? exceptWords[except] : ''}`) + (ask ? ' (решает мастер)' : '');
}
const flat = (mod: Mod, how: keyof typeof guardWords): readonly DamageType[] => 'damage' in mod && 'how' in mod && mod.how === how && Array.isArray(mod.damage) ? mod.damage : [];
export function dossierOf({ mods, wards = [], exhaustionImmune, traits = [] }: Creature): Dossier {
  const lines = (Object.keys(guardWords) as (keyof typeof guardWords)[]).flatMap(how => {
    const plain = mods.flatMap(mod => flat(mod, how)).map(damageWords).join(', '), some = wards.filter(w => w.how === how).map(wardWords);
    return plain || some.length ? [guardWords[how] + ' — ' + [plain, ...some].filter(Boolean).join(' / ')] : [];
  });
  const states = [...mods.flatMap(mod => 'conditionImmune' in mod ? mod.conditionImmune : []), ...(exhaustionImmune ? ['exhaustion'] : [])].sort().map(conditionWords);
  if (states.length) lines.push('Иммунитет к состояниям — ' + states.join(', '));
  const defenses = lines.join(' · ').slice(0, 400), features = traits.map(t => t.name).join(' · ').slice(0, 800);
  return { ...(defenses && { defenses }), ...(features && { features }) };
}

const rows = new Map(bookCreatures.map(m => [m.id, m]));
/** What a mob of the GM's own starts from: its recipe, the drawing, and the name of whom it is made from. */
export type Start = { recipe: MobRecipe; name: string; from?: string; art?: string };
/** An untouched copy of a creature of the book. It takes the words of the traits with it and needs the book no more. */
export function copyOfBook(id: string): Start | undefined {
  const record = printed(id), row = rows.get(id);
  if (!record || !row) return;
  const words = traitsOf(creatureCards[id]!.text), name = printed(id)!.name;
  const traits = record.traits?.map((trait, i) => ({ ...trait, name: words[i]?.name ?? trait.name, ...(words[i] && { text: words[i].text }) }));
  return { recipe: recipeOf({ ...record, ...(traits && { traits }) }), name, from: name, art: creatureArt(id, row.type) };
}
export const fromNothing = (): Start => ({ recipe: blankMob(), name: 'Новое существо', art: typeArt('humanoid') });

const typeId = (words: string | undefined): Creature['type'] | undefined => {
  const word = words?.trim().toLowerCase(), key = word && Object.keys(creatureTypeNames).find(k => k === word || creatureTypeNames[k]!.toLowerCase() === word);
  return key === 'swarm' ? 'beast' : creatureTypes.find(type => type === key);
};
/** What the plain fields of an entry say, laid over a recipe: only what differs from it. */
function overlaid(recipe: MobRecipe, { ac, hp, speed, creature }: Pick<MobTemplate, 'ac' | 'hp' | 'speed' | 'creature'>): MobRecipe {
  const type = creature && typeId(creature.type), r: MobRecipe = { ...recipe, ac: ac ?? recipe.ac, speeds: { ...creature?.speeds ?? recipe.speeds, walk: speed },
    ...(creature && { size: creature.size, senses: { ...recipe.senses, darkvision: creature.darkvision || undefined } }), ...(type && { type }) };
  if (creature?.darkvision === 0 && !recipe.senses.darkvision) r.senses = recipe.senses;
  const record = buildMob(r, { id: 'mob', name: '' });
  if (hp !== null && hp !== hitsOf(record)) r.hp = { fixed: hp, own: true };
  if (creature && creature.initiative !== initiativeOf(record)) r.initiative = { fixed: creature.initiative, own: true };
  return r;
}
/** The same attack. A line without a type leaves the type as it is: older screens do not show it. */
const alike = (a: Strike, b: Strike) => a.name === b.name && a.hit === b.hit && a.reach === b.reach && (!a.type || a.type === b.type) && same(amountsOf(a.damage), amountsOf(b.damage));
/** An attack made of a line, with the number of the GM in it. */
function struck(line: Strike, id: string): Mechanic {
  return { ...strikeOf(line, id), check: { kind: 'attack', mode: line.reach === undefined ? 'ranged' : 'melee', bonus: { fixed: line.hit, own: true } } };
}
/** One attack with another line. act: its numbers as they are now. What the line does not hold stays: the poison after a hit, the second type of damage. */
function restruck({ by, dc, plus }: MobAct, act: Mechanic, was: Strike, line: Strike): MobAct {
  const { check, target, choose = [], outcome, ...rest } = act, fresh = struck(line, act.id);
  if (check?.kind !== 'attack' || target.kind !== 'creature' || fresh.check?.kind !== 'attack' || fresh.target.kind !== 'creature') return { act };
  const hit = line.hit !== was.hit, reach = line.reach !== was.reach, damage = !same(amountsOf(line.damage), amountsOf(was.damage)) || !!line.type && line.type !== was.type;
  const { long, ...near } = target, hits = outcome.hit ?? [], blow = hits.find(e => e.kind === 'damage'), old = blow?.parts ?? [], type = line.type ?? old[0]?.type ?? { choose: typeKey };
  const parts = damage ? [...amountsOf(line.damage).map(dice => ({ dice, type })), ...old.slice(inLine(old).length)] : old;
  const asks = [...choose.filter(c => c.key !== typeKey), ...(parts.some(p => typeof p.type !== 'string' && p.type.choose === typeKey) ? [typeChoice] : [])];
  return {
    act: { ...rest, ...(line.name !== was.name && { name: line.name }), ...(asks.length && { choose: asks }),
      check: { ...check, ...(hit && { bonus: fresh.check.bonus }), ...(reach && { mode: fresh.check.mode }) },
      target: reach ? { ...near, reach: fresh.target.reach } : target,
      outcome: damage ? { ...outcome, hit: [...(parts.length ? [{ ...blow, kind: 'damage' as const, parts }] : []), ...hits.filter(e => e !== blow)] } : outcome },
    // A number of the GM's own does not follow the ability any more.
    ...(by && !hit && { by }), ...(dc && { dc }), ...(plus && !damage && { plus }),
  };
}
/** A recipe after an edit on an older screen, which knows only the plain numbers and the lines of attacks. */
export function editedPlain(recipe: MobRecipe, mob: Pick<MobTemplate, 'ac' | 'hp' | 'speed' | 'creature'>): MobRecipe {
  const next = overlaid(recipe, mob), lines = mob.creature?.attacks;
  if (!lines) return next;
  const { acts: built } = buildMob(recipe, { id: 'mob', name: '' }), all = strikesOf(built);
  // Старая карточка книги передаёт одну строку и для удара, и для
  // его вариантов. У полной записи мастера каждая строка самостоятельна.
  const variants = new Map<string, string>();
  if (mob.creature?.srd) for (const { id } of all) {
    const first = id.split(':')[0]!;
    if (first !== id && all.some(s=>s.id === first)) variants.set(id, first);
  }
  const strikes = all.filter(s => !variants.has(s.id)), left = new Set(strikes), found = new Map<string, Strike>(), added = new Set(lines);
  // The very same line first, then the same name, then the same place: a renamed attack is still that attack.
  const ways: ((line: Strike, was: Strike, here: boolean) => boolean)[] = [alike, (line, was) => line.name === was.name, (_line, _was, here) => here];
  for (const fits of ways) lines.forEach((line, i) => {
    const one = added.has(line) && [...left].find(s => fits(line, s.line, s === strikes[i]));
    if (!one) return;
    left.delete(one);
    added.delete(line);
    found.set(one.id, line);
  });
  const gone = new Set([...left].map(s => s.id)), was = new Map(strikes.map(s => [s.id, s.line]));
  const acts = recipe.acts.flatMap((own, i) => {
    const { id, blow } = own.act, variant = variants.get(id), key = blow ?? variant ?? id, line = found.get(key);
    if (gone.has(key)) { gone.add(id); return []; }
    if (!line || alike(line, was.get(key)!)) return [own];
    if (variant) {
      const first = was.get(key)!, old = all.find(s => s.id === id)!.line;
      // Досягаемость руки не влияет на дистанцию броска. Запасной
      // способ удара сохраняет свои кости, пока их не изменили явно.
      return [restruck(own, built[i]!, old, { ...old,
        ...(line.hit !== first.hit && { hit:line.hit }), ...(line.name !== first.name && { name:line.name }),
        ...(line.damage !== first.damage && { damage:line.damage }), ...(line.type && { type:line.type }),
      })];
    }
    return [restruck(own, built[i]!, was.get(key)!, blow ? { ...line, name: was.get(key)!.name } : line)];
  });
  const ids = new Set(recipe.acts.map(a => a.act.id));
  for (const line of added) {
    let n = 1;
    while (ids.has('strike-' + n)) n++;
    ids.add('strike-' + n);
    acts.push({ act: struck(line, 'strike-' + n) });
  }
  return { ...next, acts, ...(next.multi && { multi: without(next.multi, id => !gone.has(id)) }) };
}
/** The sets of attacks in one action, less those the creature has no more. */
function without(multi: NonNullable<Creature['multi']>, has: (id: string) => boolean): Creature['multi'] {
  const sets = multi.map(set => set.filter(v => has(v.id))).filter(set => set.length);
  return sets.length ? sets : undefined;
}
/** Сохраняем все действия книги, меняя лишь строки и числа, которые правил мастер. */
export function recipeOfEntry(mob: MobTemplate): Start {
  const { name, creature: plain, ac, hp, speed } = mob, book = plain?.srd ? copyOfBook(plain.srd) : undefined;
  if (book) return { ...book, name, recipe: editedPlain(book.recipe, mob) };
  const { size = 'medium', initiative = 0, darkvision = 0, speeds = {}, attacks = [] } = plain ?? {}, type = typeId(plain?.type) ?? 'monstrosity';
  const recipe = recipeOfOld({ type, size, ac, hp, speed, initiative, darkvision, speeds, attacks });
  // An entry without attacks had only its reach. It gives nothing to strike with and stays a number of the entry, see library.ts.
  return { name, art: typeArt(type), recipe: plain?.shares ? { ...recipe, traits: [{ id: 'swarm', name: 'Рой', shares: true }] } : recipe };
}
