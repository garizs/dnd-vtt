import { damageName } from '@garizs/dnd-core/damageTypes';
import type { Ability, DamageType } from '@garizs/dnd-core/mechanic';
import { buildMob, type MobRecipe } from '@garizs/dnd-core/mob';
import { actOf, actStatuses, meanOf, mostParts, readAct, type ActEdit, type ActNumber, type ActShape, type ActStatus, type ActTerm } from '@garizs/dnd-core/mob-acts';
import type { ActChange, ActDraft, NumberView } from '@garizs/dnd-ui/table/MobBuilder';
import type { ActView, MarkView } from '@garizs/dnd-ui/table/model';
import type { SignId } from '@garizs/dnd-ui/table/Sign';
import { msg } from '../table/i18n.ts';
import { abilityNames, drawn, mechanicRow } from '../table/mechanic-row.ts';
import { abilities } from './book-card.ts';

/* An act of the GM's own mob between the record of Core and the editor on the screen. Every rule is in Core:
 * here its parts only get the limits of the steps and the words. */

const far = 9999;
/** rule goes along only with a number of the GM's own: a printed one has nowhere to return to. */
const step = ({ value, rule }: ActNumber, min: number, max: number): NumberView => ({ value, min, max, ...(rule !== undefined && { rule }) });
const feet = (value: number): NumberView => ({ value, min: 0, max: far, by: 5 });
export const nameMost = 120;

export function draftOf(recipe: MobRecipe, id: string): ActDraft | null {
  const own = actOf(recipe, id), act = own && buildMob(recipe, { id: 'draft', name: '' }).acts.find(one => one.id === id);
  if (!own || !act) return null;
  const { cost, price, limit, shape, count, reach, long, size, width, check, parts, status, rest } = readAct(recipe, own), mean = meanOf(act);
  return {
    id, name: own.act.name, art: mechanicRow(act).art, cost, limit, ...(act.spell && { circle: act.spell.level }), shape: shape ?? null, reach: feet(reach), size: feet(size), count: { value: count, min: 1, max: 99 },
    ...((price !== undefined || recipe.legendary) && { price: { value: price ?? 1, min: 1, max: 9 } }),
    long: feet(long ?? 0), ...(width !== undefined && { width: feet(width) }),
    check: { kind: check.kind, mode: check.mode, own: check.own, versus: check.versus, half: check.half, number: step(check.number, check.kind === 'attack' ? -99 : 0, far) },
    parts, mostParts, ...(parts.length && { mean: '≈ ' + mean }),
    status: status ? { id: status.id, ...(status.resist !== undefined && { resist: status.resist }), ...(status.dc && { dc: step(status.dc, 0, far) }), ...(status.own && { own: status.own }), ...(status.term && { term: status.term }) } : null,
    rest,
  };
}

/** What was pressed, as an edit of Core. */
export function editOf({ parts, status, statusNumber, check, name, long, shape, ...change }: ActChange, now: ActDraft): ActEdit {
  const laid = status ?? (statusNumber !== undefined ? now.status : undefined), dc = laid?.dc;
  return {
    ...change, ...(name !== undefined && { name: name.slice(0, nameMost) }), ...(long !== undefined && { long: long || null }), ...(shape && { shape: shape as ActShape }),
    ...(check && { check: check as ActEdit['check'] }),
    ...(parts && { parts: parts.map(part => ({ ...part, type: part.type as DamageType | '' })) }),
    ...(status === null ? { status: null } : laid && { status: {
      id: laid.id as ActStatus, ...(laid.resist !== undefined && { resist: laid.resist as Ability | null }), ...(laid.own && { own: laid.own as Ability }), ...(laid.term && { term: laid.term as ActTerm }),
      // null: the number by the rules. A typed one is the GM's own even when it is the printed one of the book.
      ...(statusNumber === undefined ? dc !== undefined && typeof dc !== 'number' && { dc: { value: dc.value, ...(dc.rule !== undefined && { rule: dc.rule }) } }
        : statusNumber !== null && { dc: { value: statusNumber, rule: statusNumber } }),
    } }),
  };
}

export const abilityList = abilities.map(id => ({ id, name: abilityNames[id] }));
export const statusList = actStatuses.map(({ id, name, art }) => ({ id, name, art }));
const terms: readonly { id: ActTerm; name: string; sign: SignId }[] = [
  { id: 'turn', name: msg('До конца хода цели'), sign: 'clock' }, { id: 'source', name: msg('До конца следующего хода моба'), sign: 'hourglass' },
  { id: 'save', name: msg('Минута, спасбросок в конце каждого хода'), sign: 'refresh' }, { id: 'minute', name: msg('Минута'), sign: 'sun' }, { id: 'stay', name: msg('Пока не снимут'), sign: 'infinity' },
];
/** Without any save there is nothing to repeat. */
export const termsFor = ({ check }: ActDraft) => terms.filter(({ id }) => id !== 'save' || check.kind !== 'auto');

/** The button of an act in the tray: the same marks as on the panel of the fight. */
export function trayOf(recipe: MobRecipe): ActView[] {
  const { acts } = buildMob(recipe, { id: 'draft', name: '' });
  return recipe.acts.map((own, i) => {
    const { cost, price, limit } = readAct(recipe, own), act = acts[i]!;
    return { id: act.id, name: act.name, art: mechanicRow(act).art, cost: cost === 'legendary' ? 'free' : cost,
      ...(cost === 'legendary' && { legendary: price ?? 1 }), ...(limit.kind === 'recharge' && { recharge: { from: limit.count, ready: true } }),
      ...(limit.kind === 'day' && { day: { left: limit.count, max: limit.count } }), ...(limit.kind === 'slot' && { mark: msg`${limit.count} кр.` }) };
  });
}

const breath = (type: DamageType, shape: string, name: string): MarkView => ({ art: `feature:trait:breath-weapon/${type}/${shape}`, name: msg`${name}: ${damageName(type)}` });
export const actArts: readonly MarkView[] = ([
  ['beastact:bite', msg('Укус')], ['beastact:claws', msg('Когти')], ['beastact:gore', msg('Рога')], ['beastact:slam', msg('Удар')], ['beastact:tail', msg('Хвост')], ['beastact:tentacles', msg('Щупальца')],
  ['beastact:sting', msg('Жало')], ['beastact:constrict', msg('Сжатие')], ['beastact:stomp', msg('Топот')], ['beastact:web', msg('Паутина')], ['item:dagger', msg('Кинжал')], ['item:shortsword', msg('Короткий меч')],
  ['item:longsword', msg('Длинный меч')], ['item:greatsword', msg('Двуручный меч')], ['item:greataxe', msg('Секира')], ['item:spear', msg('Копьё')], ['item:mace', msg('Булава')], ['item:warhammer', msg('Боевой молот')],
  ['item:halberd', msg('Алебарда')], ['item:whip', msg('Кнут')], ['item:longbow', msg('Длинный лук')], ['item:crossbow-heavy', msg('Тяжёлый арбалет')], ['item:javelin', msg('Метательное копьё')],
] as [string, string][]).map(([art, name]): MarkView => ({ art, name })).concat(
  breath('fire', 'cone', msg('Конус')), breath('cold', 'cone', msg('Конус')), breath('poison', 'cone', msg('Конус')), breath('lightning', 'line', msg('Линия')), breath('acid', 'line', msg('Линия')),
  ([['spell:fireball', msg('Взрыв')], ['spell:ray-of-frost', msg('Луч холода')], ['spell:lightning-bolt', msg('Молния')], ['spell:hold-person', msg('Оковы')], ['spell:fear', msg('Страх')],
    ['spell:inflict-wounds', msg('Тёмная рука')], ['spell:web', msg('Сеть')], ['spell:misty-step', msg('Туман')]] as [string, string][]).map(([art, name]) => ({ art, name })),
).filter(({ art }) => drawn(art) === art);

/** A real die of this window. */
export const face = (sides: number) => crypto.getRandomValues(new Uint32Array(1))[0]! % sides + 1;
