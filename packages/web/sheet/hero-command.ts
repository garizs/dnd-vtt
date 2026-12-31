import { thingCounters } from '@garizs/dnd-core/skills/itemLabels';
import { changeLines, heroFields, heroProfile as deriveProfile, settleEdit, sheetCopy, textsOf, withTexts, type Character } from '@garizs/sheet-host';
import { heroProfile } from '../../shared/src/table/profile.ts';
import type { Command, Token, View } from '../../shared/src/table/protocol.ts';
import { msg } from '../src/table/i18n.ts';
import { ru } from '../src/table/ru.ts';

/* An edit of the sheet in the words of the table. What the table counts by itself in a fight has a short command of its
 * own, everything else goes as the whole sheet. */

/** command: is sent as it is. whole: the sheet after the edit, see wholeCommand. here: only this page needs it.
 * refused: why the table does not take such an edit. */
export type Step = { command: Command } | { whole: Character; pay?: Pay; hold?: Hold } | { here: Partial<Character> } | { refused: string };

type Pay = NonNullable<Extract<Command, { type: 'hero' }>['pay']>;
type Hold = NonNullable<Extract<Command, { type: 'hero' }>['hold']>;
/** What the edit has spent of the turn. Out of a fight nobody counts it. */
function priceOf({ turn: was = {} }: Character, { turn: now = {} }: Character, view: View, token: Token): Pay | undefined {
  if (!view.initiative) return;
  const costs = (['action', 'bonus', 'reaction'] as const).filter(cost => now[cost] && now[cost] !== was[cost]);
  if (costs.length) return { costs, revision: token.actions?.revision ?? 0, initiativeRevision: view.initiative.revision };
}
/** The attack or the spell begun on this phone. */
export const begun = Object.entries(heroFields).filter(([name, rule]) => rule.goes === 'place' && !['transferId', 'tableRest', 'turn'].includes(name))
  .map(([name]) => name as 'pendingAttack' | 'pendingSpell' | 'ready');
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** A concentration the edit has begun that is not a spell of the table, see featureConcentration in the sheet. The
 * same one begun again has a new number of casting. */
function begunHold({ vitals: was }: Character, { concentration, vitals }: Character) {
  if (!concentration?.startsWith('feature:')) return;
  return vitals?.effects?.find(e => e.id === concentration && !was?.effects?.some(old => old.id === e.id && old.cast === e.cast));
}
/** Only taken away, nothing added. */
const fewer = (now: unknown[] = [], was: unknown[] = []) => now.every(row => was.some(old => same(row, old)));
const ownToken = (view: View): Token => view.tokens.find(t => t.id === view.self)!;
const refused = (words: string): Step => ({ refused: words });
/** The texts go past the commands, see hero-records.ts. */
const words = new Set(Object.entries(heroFields).filter(([, rule]) => rule.at === 'texts').map(([name]) => name));
/** The hero without them. The table keeps each apart, and here they would look like an edit of the sheet. */
export const wordless = (hero: Character) => withTexts(hero, Object.fromEntries(Object.keys(textsOf(hero)).map(key => [key, ''])));

/** What the edit has changed. before and after differ in nothing: undefined. */
export function stepOf(old: Character, edited: Character, view: View, label?: string): Step | undefined {
  const before = wordless(old), after = wordless(edited), token = ownToken(view), { id } = token, { revision } = view.sheet!;
  const diff = (Object.keys({ ...before, ...after }) as (keyof Character)[]).filter(k => k !== 'updatedAt' && !words.has(k) && !same(before[k], after[k]));
  if (!diff.length) return;
  const only = (...keys: string[]) => diff.every(k => keys.includes(k));
  if (only(...begun, 'turn')) return { here: Object.fromEntries(begun.map(key => [key, after[key]])) };
  const held = begunHold(before, after);
  // PHB 2014 p. 203. With the former concentration goes what it has done, and the table ends it by itself.
  const ended = !!held && fewer(after.conditions, before.conditions) && fewer(after.vitals?.active, before.vitals?.active)
    && fewer(after.vitals?.effects?.filter(e => e !== held), before.vitals?.effects);
  if (!ended && (diff.includes('conditions') || !same(before.vitals?.active, after.vitals?.active))) {
    return refused(msg('За столом состояния и наложения ведёт мастер. Для положения лёжа используйте кнопки хода.'));
  }
  if (only('inspiration')) return after.inspiration || !token.inspiration ? refused(ru.inspirationGM)
    : { command: { type: 'inspiration', id, active: false, revision: token.inspirationRevision ?? 0 } };
  if (diff.includes('xp')) return refused(msg('Опыт за столом даёт мастер.'));
  // With the whole sheet goes the count of a thing that an earlier build has left at the table, see itemLabels in Core.
  const counted = view.sheet!.resources.some(row => thingCounters.has(row.id));
  if (only('inventory', 'money') && view.sheet!.inventory && token.slots && !counted) {
    const { data } = heroProfile.safeParse(deriveProfile(after, undefined, true));
    if (!data?.inventory || !data.money) return refused(msg('Проверьте снаряжение и количество монет.'));
    const lines = changeLines(before, after);
    return { command: { type: 'inventory', id, revision, healthRevision: token.healthRevision ?? 0, slotRevision: token.slots.revision,
      inventory: data.inventory, money: data.money, profile: data, ...(lines.length && { lines }) } };
  }
  const calm = { ...after.toggles, rage: false }, down = after.hp.current === 0, saves = diff.includes('deathSaves');
  if ((diff.includes('hp') || saves) && same(after.hp.maxOverride, before.hp.maxOverride)
      && (down ? only('hp', 'deathSaves', 'concentration', 'concentrationSlot', 'toggles') && same({ ...before.toggles, rage: false }, calm)
        : only('hp', 'deathSaves') && (!saves || !before.hp.current))) {
    return { command: { type: 'health', id, revision: token.healthRevision ?? 0, deathSaves: down ? after.deathSaves : undefined,
      change: { kind: 'set', max: token.health!.max, current: after.hp.current, temp: after.hp.temp } } };
  }
  const adjust = (change: Extract<Command, { type: 'adjust' }>['change']): Step => ({ command: { type: 'adjust', id, revision, change } });
  const step = (delta: number): delta is 1 | -1 => delta === 1 || delta === -1;
  if (only('concentration', 'concentrationSlot') && before.concentration && !after.concentration) return adjust({ kind: 'endConcentration' });
  if (only('slotsUsed')) {
    const levels = after.slotsUsed.flatMap((used, i) => used !== before.slotsUsed[i] ? [{ level: i + 1, delta: used - (before.slotsUsed[i] ?? 0) }] : []);
    if (levels.length === 1 && step(levels[0]!.delta)) return { command: { type: 'slots', id, revision: token.slots!.revision,
      change: { kind: levels[0]!.delta > 0 ? 'spend' : 'restore', level: levels[0]!.level } } };
  }
  const pact = after.pactUsed - before.pactUsed;
  if (only('pactUsed') && step(pact)) return adjust({ kind: 'pact', delta: pact });
  if (only('used')) {
    const [resource = '', ...more] = Object.keys({ ...before.used, ...after.used }).filter(k => before.used[k] !== after.used[k]);
    const delta = (after.used[resource] ?? 0) - (before.used[resource] ?? 0);
    // A charge of a thing or a mark of the sheet itself is not a counter of the table.
    if (!more.length && step(delta) && view.sheet!.resources.some(row => row.id === resource)) return adjust({ kind: 'counter', resource, delta });
  }
  // PHB 2014 p. 48.
  if (held && after.toggles.rage) return refused(msg('В ярости нельзя сосредоточиться.'));
  // The rest of what acts on the hero goes with the fight, and a sheet does not change it by the way. A concentration
  // of its own goes to the table together with the sheet.
  if (!same(!!before.toggles.rage, !!after.toggles.rage)
      || (!ended && (!same(before.concentration, after.concentration) || !same(before.vitals?.effects, after.vitals?.effects)))) {
    return refused(msg('Концентрацию, ярость и наложенные заклинания за столом ведёт бой. Лист их не меняет.'));
  }
  if (!same(before.inspiration, after.inspiration) || saves || (down && before.hp.current)) {
    return refused(msg('Здесь меняются сразу хиты или вдохновение и сам лист. Сделайте это двумя действиями.'));
  }
  const whole = structuredClone(after);
  settleEdit(before, whole, label);
  const pay = priceOf(before, after, view, token);
  const hold: Hold | undefined = ended ? { rule: held.id, name: (held.featureName ?? held.id).slice(0, 120),
    ...(held.remaining && { minutes: Math.min(14_400, Math.max(0.1, held.remaining / 60)) }) } : undefined;
  return { whole, ...(pay && { pay }), ...(hold && { hold }) };
}

/** The picture the table can show. */
const picture = /^data:image\/jpeg;base64,\/9j\//;
export const showable = (portrait: string): boolean => picture.test(portrait) && portrait.length <= 160_000;
/** The whole sheet as the table keeps it. books: the answer of the table to the new ones, null: none any more.
 * Throws words for the player. */
export function wholeCommand(before: Character | undefined, hero: Character, view: View, books?: string | null, { pay, hold }: { pay?: Pay; hold?: Hold } = {}): Extract<Command, { type: 'hero' }> {
  const token = ownToken(view), { portrait } = hero, { character, short } = sheetCopy(hero);
  const { data: profile, error } = heroProfile.safeParse(deriveProfile(hero, undefined, true));
  if (!profile) throw Error(msg('Стол не примет такого героя. Проверьте характеристики и ресурсы.'), { cause: error });
  const repainted = before && before.portrait !== portrait;
  if (repainted && portrait && !showable(portrait)) throw Error(msg('Портрет слишком большой для стола. Выберите другой.'));
  // The GM reads what has changed. Nobody has seen a hero who only comes here, and there is nothing to compare him with.
  const lines = before ? changeLines(before, hero) : [];
  return {
    type: 'hero', id: token.id, profile, character, ...(short && { short }), ...(books !== undefined && { books }),
    base: { sheet: view.sheet!.revision, health: token.healthRevision ?? 0, slots: token.slots?.revision ?? 0 },
    ...(repainted && { portrait: portrait ?? null }), ...(before && before.hp.temp !== hero.hp.temp && { temp: hero.hp.temp }), ...(lines.length && { lines }), ...(pay && { pay }), ...(hold && { hold }),
  };
}

/** The hero of a file, whole. books: the number of his books at the table, null: he has none. */
export function fileCommand(way: 'replace' | 'copy', { tableRest: _rest, ...file }: Character, saved: number, view: View,
  { books, portrait, nights }: { books: string | null; portrait: string | null; nights?: string[] }): Extract<Command, { type: 'heroFile' }> {
  // What the group has rested before is in his numbers already, or is not meant to be.
  const last = way === 'replace' ? view.sheet!.rests?.at(-1) : undefined;
  const hero: Character = { ...file, ...(last && { tableRest: { id: last.id, before: '{}', ...(last.undone && { undone: true as const }) } }) };
  const { character, short } = sheetCopy(hero), { data: profile, error } = heroProfile.safeParse(deriveProfile(hero, undefined, true));
  if (!profile) throw Error(msg('Стол не примет такого героя. Проверьте характеристики и ресурсы.'), { cause: error });
  return { type: 'heroFile', id: view.self!, way, profile, character, books, ...(short && { short }), portrait, texts: textsOf(hero), saved, ...(way === 'copy' && nights?.length && { rests: nights.slice(-8) }) };
}
