import type { MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { msg } from '../table/i18n.ts';

/* What of the book is on the shelf now. */

/** The 14 types of the book and «Стаи», which the book prints as a kind of their own. */
export const types = ([
  ['aberration', msg('Аберрация'), 'badge:great-old-one'], ['beast', msg('Зверь'), 'beast:wolf'], ['celestial', msg('Небожитель'), 'badge:light'],
  ['construct', msg('Конструкт'), 'badge:artificer'], ['dragon', msg('Дракон'), 'feature:trait:breath-weapon/fire/cone'], ['elemental', msg('Элементаль'), 'beast:water-elemental'],
  ['fey', msg('Фея'), 'badge:archfey'], ['fiend', msg('Исчадие'), 'badge:fiend'], ['giant', msg('Великан'), 'badge:barbarian'], ['humanoid', msg('Гуманоид'), 'badge:fighter'],
  ['monstrosity', msg('Чудовище'), 'spell:polymorph'], ['ooze', msg('Слизь'), 'spell:acid-splash'], ['plant', msg('Растение'), 'spell:entangle'],
  ['undead', msg('Нежить'), 'badge:necromancy'], ['swarm', msg('Стаи'), 'spell:insect-plague'],
] as const).map(([id, name, art]) => ({ id, name, art }));
/** A lost connection has only English words of the browser. */
export const explain = (error: unknown) => error instanceof Error && !(error instanceof TypeError) ? error.message : msg('Проверьте связь со столом и попробуйте ещё раз.');

export const steps = ['0', '1/8', '1/4', '1/2', '1', '2', '3', '5', '8', '12', '17', '30'];
export const byDanger = (a: MonsterSummary, b: MonsterSummary) => danger(a.cr) - danger(b.cr) || a.name.localeCompare(b.name, 'ru');
/** «≈ 1/2» of a mob whose danger is counted is compared like the printed one. */
const danger = (cr: string): number => { const plain = cr.replace('≈', '').trim(); return plain.startsWith('1/') ? 1 / Number(plain.slice(2)) : Number(plain); };
export const notAbove = (cr: string, top: number) => danger(cr) <= danger(steps[top]!);

export type Filter = { query: string; kind: string | null; size: string; /** Place in steps. */ top: number };
export const everything: Filter = { query: '', kind: null, size: '', top: steps.length - 1 };
/** In the order of the rows: whatever is found by a name comes with the nearest first, the whole book goes from the weakest. */
export const shownOf = (rows: readonly MonsterSummary[], { kind, size, top }: Omit<Filter, 'query'>): MonsterSummary[] =>
  rows.filter(row => (!kind || row.family === kind) && (!size || row.size === size) && notAbove(row.cr, top));
