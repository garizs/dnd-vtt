import { askedOf, formsOf, handmade, hitsOf, magicOf, offTurn, ownNumbers, playsAct, playsOff, playsTrait, saveBonus } from '@garizs/dnd-core/creature';
import { damageName } from '@garizs/dnd-core/damageTypes';
import { states } from '@garizs/dnd-core/data/states';
import { skills } from '@garizs/dnd-core/data/skills';
import { buildMob, dangerText } from '@garizs/dnd-core/mob';
import type { Creature, Form, Mechanic, Skill, Ward } from '@garizs/dnd-core/mechanic';
import type { Price } from '@garizs/dnd-ui/model';
import type { StatBlockView } from '@garizs/dnd-ui/table/StatBlock';
import { sizeNames, typeArt, type MonsterDetails } from '@vtt/shared/table/bestiary.ts';
import type { OwnMobItem } from '@vtt/shared/table/library.ts';
import { msg } from '../table/i18n.ts';
import { abilityNames, drawn, formNote, mechanicRow } from '../table/mechanic-row.ts';
import { ownWords } from '../table/own-numbers.ts';
import { types } from './book-list.ts';

/* A creature of the book as a card: everything from the record of Core that the fight itself plays by. What the table leaves
 * to the GM has the sign of the book, with the reason where the record gives one. */

type Act = StatBlockView['acts'][number];
export const abilities = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export const speedNames = { fly: msg('Полёт'), swim: msg('Плавание'), climb: msg('Лазание'), burrow: msg('Копание') } as const;
export const senseNames = { darkvision: msg('Тёмное зрение'), blindsight: msg('Слепое зрение'), truesight: msg('Истинное зрение'), tremorsense: msg('Чувство вибрации') } as const;
const guardNames = { resist: msg('Сопротивление'), immune: msg('Иммунитет'), weak: msg('Уязвимость') } as const;
export const fromNames = { nonmagical: msg('от немагических атак'), magical: msg('от магического оружия'), spells: msg('от заклинаний') } as const;
const exceptNames = { silver: msg('кроме посеребрённого оружия'), adamantine: msg('кроме адамантинового оружия') } as const;
export const byGm = msg('Решает ГМ по тексту книги');

const feet = (value: number) => msg`${value} фт`;
const keys = <K extends string>(value: Readonly<Record<K, unknown>>) => Object.keys(value) as K[];
const speedsOf = (speeds: Creature['speeds']): StatBlockView['speeds'] => [{ feet: speeds.walk ?? 0 },
  ...keys(speedNames).flatMap(mode => speeds[mode] ? [{ name: speedNames[mode], feet: speeds[mode] }] : [])];
const wardText = ({ how, damage, from, except, ask }: Ward) => [guardNames[how] + ': '
  + [damage === 'all' ? msg('любой урон') : damage.map(damageName).join(', '), fromNames[from]].join(' '), except && exceptNames[except]].filter(Boolean).join(', ') + '.' + (ask ? ' ' + byGm + '.' : '');

/** «Решает мастер по описанию» is what the sign of the book already says. */
const reasonOf = (act: Mechanic) => [act.manual?.reason.replace(/\s*Решает мастер по описанию\.$/, ''), ...askedOf(act)].filter(Boolean).join(' ');
function priceOf({ cost }: Mechanic): Price | undefined {
  const prices = cost.flatMap((one): Price[] => 'economy' in one && one.economy !== 'attack' && one.economy !== 'interaction' ? [{ kind: one.economy, text: '' }]
    : 'legendary' in one ? [{ kind: 'label', text: one.legendary === 1 ? msg('1 действие') : msg`${one.legendary} действия` }]
    : 'slot' in one ? [{ kind: 'slot', level: one.slot }] : []);
  return prices.length > 1 ? { kind: 'all', prices } : prices[0];
}
/** «Атака хвостом» is the blow of the same card: its dice stand here too. */
const usedBy = ({ acts }: Creature, { outcome }: Mechanic) => {
  const use = outcome.always?.find(effect => effect.kind === 'use');
  return use?.kind === 'use' ? acts.find(({ id }) => id === use.mechanic) : undefined;
};
function actOf(record: Creature, act: Mechanic, art?: string): Act {
  const { effects, facts, status, then, held, art: drawing } = mechanicRow(usedBy(record, act) ?? act, art, act.spell && magicOf(record)), mark = status ?? then?.status;
  const recharge = act.cost.find(one => 'recharge' in one)?.recharge, day = act.cost.find(one => 'perDay' in one)?.perDay, reason = reasonOf(act), { when, target } = act;
  const forms = formsOf(record, act.id).map(({ name }) => name);
  return {
    id: act.id, title: act.name, art: drawing, effects, price: priceOf(act), ...(!playsAct(act) && !playsOff(act, record.acts) && { book: byGm }), ...(handmade(act) && { own: true }),
    ...(act.cost.some(one => 'legendary' in one) ? { group: 'legendary' as const } : when.kind === 'event' && { group: 'reaction' as const }),
    facts: [...facts, !!forms.length && formNote(forms), then?.facts, mark && { kind: 'note', text: mark.name }, held,
      when.kind === 'minutes' && { kind: 'time', text: msg`Накладывается ${when.value} мин` },
      target.kind === 'creature' && target.count > 1 && { kind: 'target', text: msg`До ${target.count} целей` },
      !!recharge && { kind: 'time', text: recharge < 6 ? msg`Перезарядка ${recharge}–6` : msg('Перезарядка 6') },
      !!day && { kind: 'note', text: msg`${day} в день` }, !!reason && { kind: 'note', text: reason }],
  };
}
/** «Укус × 1, Коготь × 2 или Хвост × 3», every way once. Thrown or in another shape it is the same line. */
export function multiOf({ multi, acts }: Pick<Creature, 'multi'> & { acts: readonly Pick<Mechanic, 'id' | 'name'>[] }): Act[] {
  const nameOf = (id: string) => acts.find(act => act.id === id)?.name ?? id;
  const ways = new Set(multi?.map(way => way.map(({ id, n }) => n > 1 ? `${nameOf(id)} × ${n}` : nameOf(id)).join(', ')));
  return ways.size ? [{ id: 'multi', title: msg('Мультиатака'), art: drawn('feature:extra-attack', 'item:longsword'), price: { kind: 'action', text: '' },
    facts: [...ways].map((text, i) => ({ kind: 'note', text: i ? msg`или ${text}` : text })) }] : [];
}
/** The lines under the numbers. own: the numbers the GM has set, see ownNumbers. */
export const linesOf = ({ senses, passive, skills: known, languages }: Pick<Creature, 'senses' | 'passive' | 'skills' | 'languages'>, own: Readonly<Record<string, number>>) => ({
  languages, senses: [...keys(senseNames).flatMap(sense => senses[sense] ? [senseNames[sense] + ' ' + feet(senses[sense])] : []), msg`Пассивная Внимательность ${passive}` + (own.passive !== undefined ? ' ✎' : '')],
  skills: (Object.entries(known) as [Skill, number][]).map(([skill, bonus]) => ({ name: skills[skill].name, bonus, ...(own['skills.' + skill] !== undefined && { own: true }) })),
}) satisfies Partial<StatBlockView>;
/** A shape of a shapechanger. The numbers that do not change are not repeated. */
function formText({ size, ac, speeds, senses, acts: own }: Form, { acts }: Creature): string {
  return [size && sizeNames[size], ac !== undefined && msg`КД ${ac}`,
    speeds && msg`скорость ${speedsOf(speeds).filter(({ name, feet }) => feet || !name).map(({ name, feet: value }) => (name ? name.toLowerCase() + ' ' : '') + feet(value)).join(', ')}`,
    senses && keys(senseNames).flatMap(sense => senses[sense] ? [senseNames[sense].toLowerCase() + ' ' + feet(senses[sense])] : []).join(', '),
    acts.filter(act => own.includes(act.id)).map(({ name }) => name).join(', ')].filter(Boolean).join(' · ');
}

type Told = Pick<StatBlockView, 'id' | 'name' | 'color' | 'art' | 'image' | 'about' | 'note' | 'source'> & { traits: readonly { name: string; text: string }[] };
/** The record tells the numbers. The names, the words and the picture are given beside it. */
function recordCard(record: Creature, { traits, ...words }: Told): StatBlockView {
  const { art } = words, hp = hitsOf(record), own = ownNumbers(record), numbers = ownWords(own, true), { forms = [], wards = [], mods } = record;
  // A trait tells of regeneration and of the legendary resistance, a second row would only repeat it.
  const told = new Set(record.traits?.flatMap(trait => trait.acts ?? [])), acts = record.acts.filter(act => !(told.has(act.id) && offTurn(act)));
  // Of a lair there are only the words of the GM.
  const rows = [...multiOf(record), ...acts.map(act => actOf(record, act, art)), ...(record.lair ?? []).map(({ id, name, manual }): Act => ({ id: 'lair:' + id, title: manual?.reason ?? name, art: 'feature:base:use-object', group: 'lair' }))];
  const features = traits.map((trait, i) => ({ ...trait, ...(!playsTrait(record, record.traits![i]!) && { book: byGm }) }));
  // MTF RU p. 117, SRD 5.1 «Legendary Creatures».
  const legends = record.legendary ? [{ name: msg('Легендарные действия'), text: msg`${record.legendary} за раунд, по одному в конце чужого хода. Возвращаются в начале своего.` }] : [];
  const guards = [...mods.flatMap((mod): NonNullable<StatBlockView['guards']>[number][] => 'damage' in mod && mod.damage !== 'all'
    ? mod.damage.map(damage => ({ art: 'damage:' + damage, name: damageName(damage), how: mod.how }))
    : 'conditionImmune' in mod ? mod.conditionImmune.map(state => ({ art: 'condition:' + state, name: states[state].name, how: 'immune' })) : []),
    // Six levels and not a condition of Core, PHB 2014 p. 291, so the record has it apart.
    ...(record.exhaustionImmune ? [{ art: 'condition:exhaustion', name: msg('Истощение'), how: 'immune' as const }] : [])];
  return {
    ...words, ac: record.ac, health: { kind: 'exact', current: hp, max: hp },
    speeds: speedsOf(record.speeds), guards, guard: wards.map(wardText).join(' '), ...linesOf(record, own),
    scores: abilities.map(ability => ({ id: ability, name: abilityNames[ability], score: record.scores[ability], save: saveBonus(record, ability), ...(own['saves.' + ability] !== undefined && { own: true }) })),
    ...(own.hp !== undefined && { ownHealth: true }), ...(numbers.length && { numbers }),
    acts: rows, traits: [...features, ...legends, ...forms.map(form => ({ name: msg`Облик «${form.name}»`, text: formText(form, record) }))],
    manual: rows.filter(row => row.book).length + features.filter(trait => trait.book).length,
  };
}
export const bookCard = ({ summary: { id, name, art, cr, size, type, page }, record, traits, text }: MonsterDetails): StatBlockView =>
  recordCard(record, { id, name, art, traits, color: '#4b5768', about: [size, type, msg`опасность ${cr}`].join(' · '), source: { title: msg`SRD 5.1, с. ${page} · CC BY 4.0`, text } });
/** A mob of the GM: the very record it fights by. */
export function ownCard({ id, name, color, art, image, note, recipe }: OwnMobItem): StatBlockView {
  const record = buildMob(recipe, { id, name, ...(art && { art }) }), family = types.find(type => type.id === recipe.type), drawing = art ?? typeArt(recipe.type);
  return recordCard(record, { id, name, color, traits: (record.traits ?? []).map(({ name, text = '' }) => ({ name, text })),
    about: [sizeNames[recipe.size], family?.name, msg`опасность ${dangerText(recipe)}` + (recipe.danger ? ' ✎' : '')].filter(Boolean).join(' · '),
    ...(drawing && { art: drawing }), ...(image && { image }), ...(note && { note }) });
}
