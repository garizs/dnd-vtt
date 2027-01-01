/** Семь сцен кампании «Соль»: одна расстановка и для вечера подготовки, и для боя, который собирают без прошлого куска.
 * Размеры, местность и кто где стоит: run/plans/веха-5-симуляция.md, «Семь сцен» и таблицы К0, К2, К4, К6, К7, К9, К10. */
import type { Place } from './hero-live.ts';
import type { OwnMob } from './prep-hand.ts';
import { golem, pocked, saltCultist, saltHound, saltLord, saltMaid, saltTroll, swarm, talk, towerShot, veda, witch } from './sim-mobs.ts';

export type Stage = Place & { own: readonly OwnMob[]; entry: NonNullable<Place['entry']>; enemies: NonNullable<Place['enemies']> };

/** Куст у дороги: на виду у старосты не прячутся. */
export const bush = { x: 6, y: 7 };
/** Мирная: деревня, староста и её сундук. */
export const ford: Stage = { name: 'Белый Брод', cols: 20, rows: 12, own: [veda], entry: [{ x: 1, y: 4 }, { x: 4, y: 8 }], cover: [[bush, bush]],
  enemies: [['Веда', { x: 10, y: 5 }, { side: 'neutral' }]] };

/** Дорога между вышкой и кустами. С запада вход, стволы дают укрытие, на вышку лезут по крутому краю. */
export const ambush: Stage = { name: 'Засада на тракте', cols: 20, rows: 12, own: [pocked, saltHound, towerShot, talk], entry: [{ x: 1, y: 2 }, { x: 5, y: 8 }],
  heights: [[[{ x: 15, y: 1 }, { x: 16, y: 2 }], 20, 'ledge']], edges: [[[{ x: 15, y: 1 }, { x: 15, y: 3 }], 'steep']],
  rough: [[{ x: 7, y: 7 }, { x: 8, y: 8 }]], cover: [[{ x: 12, y: 9 }, { x: 12, y: 9 }], [{ x: 6, y: 3 }, { x: 6, y: 3 }]], waves: [4],
  enemies: [['Рябой', { x: 10, y: 5 }], ['Соляной пёс', { x: 10, y: 8 }], ['Соляной пёс', { x: 11, y: 10 }], ['Тальк', { x: 5, y: 8 }, { side: 'party' }],
    ['Стрелок', { x: 15, y: 1 }, { hidden: true }], ['bugbear', { x: 8, y: 7 }, { hidden: true }],
    ['Соляной пёс', { x: 18, y: 6 }, { wave: 1 }], ['Соляной пёс', { x: 18, y: 7 }, { wave: 1 }]] };

/** Ход в две клетки: слева комната с закрытой дверью, посередине коридор с потайной дверью в стене, справа зал. Темно, всё под туманом. */
export const passage: Stage = { name: 'Соляной ход', cols: 18, rows: 11, own: [], entry: [{ x: 1, y: 3 }, { x: 4, y: 7 }],
  walls: [[{ x: 6, y: 0 }, { x: 6, y: 11 }], [{ x: 6, y: 4 }, { x: 10, y: 4 }], [{ x: 6, y: 6 }, { x: 10, y: 6 }], [{ x: 10, y: 0 }, { x: 10, y: 4 }]],
  doors: [[[{ x: 6, y: 4 }, { x: 6, y: 6 }]], [[{ x: 8, y: 4 }, { x: 9, y: 4 }], 'secret']], ambient: 'dark', lamps: [{ at: { x: 3, y: 5 }, bright: 20, dim: 20 }], open: [],
  enemies: [['mimic', { x: 9, y: 5 }, { unknown: true }], ['rust-monster', { x: 12, y: 4 }], ['ochre-jelly', { x: 14, y: 6 }]] };

/** Две воды: у западного берега глубокая, через неё мост на десять футов. За мостом рассол, который бьёт за каждую клетку. */
export const flood: Stage = { name: 'Затопленный зал', cols: 22, rows: 13, own: [witch, saltTroll, saltHound], entry: [{ x: 1, y: 2 }, { x: 5, y: 10 }],
  heights: [[[{ x: 7, y: 5 }, { x: 9, y: 6 }], 10, 'ledge']], edges: [[[{ x: 7, y: 5 }, { x: 7, y: 7 }], 'stairs'], [[{ x: 10, y: 5 }, { x: 10, y: 7 }], 'stairs']],
  places: [[{ name: 'Кипящий рассол', damage: '1к6', type: 'fire' }, [{ x: 12, y: 7 }, { x: 13, y: 9 }]],
    [{ name: 'Глубокая вода', difficult: true, art: 'spell:create-or-destroy-water' }, [{ x: 7, y: 0 }, { x: 9, y: 4 }]], ['Глубокая вода', [{ x: 7, y: 7 }, { x: 9, y: 12 }]]], waves: [3],
  enemies: [['harpy', { x: 14, y: 2 }], ['harpy', { x: 17, y: 11 }], ['giant-toad', { x: 7, y: 2 }], ['giant-toad', { x: 8, y: 9 }], ['Соляная ведьма', { x: 18, y: 5 }, { hidden: true }], ['Тролль-солевар', { x: 13, y: 4 }],
    ['Соляной пёс', { x: 20, y: 3 }, { wave: 1 }], ['Соляной пёс', { x: 20, y: 8 }, { wave: 1 }]] };

/** Карты нет, одна сетка: мастер импровизирует. Размер поля без карты у стола свой, 16×9. Костёр и камень, из-за которого выходит привидение. */
export const halt: Stage = { name: 'Ночь у костра', cols: 16, rows: 9, bare: true, own: [golem], entry: [{ x: 2, y: 3 }, { x: 6, y: 7 }],
  walls: [[{ x: 8, y: 0 }, { x: 8, y: 4 }]], places: [['campfire', [{ x: 4, y: 5 }, { x: 4, y: 5 }]]], ambient: 'dim',
  enemies: [['ghost', { x: 9, y: 2 }], ['Соляной голем', { x: 10, y: 6 }]] };

/** Склеп из файла: окна, под витражом пятно солнца, комната с гробом за дверью. Граф приходит по кнопке. */
export const crypt: Stage = { name: 'Склеп Графа', cols: 20, rows: 13, own: [saltMaid, saltCultist], entry: [{ x: 1, y: 4 }, { x: 6, y: 8 }],
  walls: [[{ x: 16, y: 0 }, { x: 16, y: 13 }]], doors: [[[{ x: 16, y: 6 }, { x: 16, y: 7 }]]], windows: [[{ x: 11, y: 0 }, { x: 13, y: 0 }], [{ x: 4, y: 0 }, { x: 6, y: 0 }]], lamps: [{ at: { x: 12, y: 1 }, bright: 5, dim: 5, sun: true }], waves: [null],
  enemies: [['Соляная дева', { x: 13, y: 7 }], ...[[9, 3], [10, 3], [11, 3], [9, 4], [10, 4], [11, 4]].map(([x, y]) => ['Солепоклонник', { x: x!, y: y! }] as const),
    ['vampire', { x: 14, y: 6 }, { wave: 1, name: 'Граф' }]] };

/** Озеро с островами и нижний ярус за стеной и лестницей на той же карте. Граф придёт, когда решит мастер. */
export const heart: Stage = { name: 'Сердце горы', cols: 30, rows: 20, own: [saltLord, swarm], entry: [{ x: 1, y: 6 }, { x: 7, y: 12 }],
  walls: [[{ x: 0, y: 15 }, { x: 12, y: 15 }], [{ x: 14, y: 15 }, { x: 30, y: 15 }]],
  heights: [[[{ x: 16, y: 3 }, { x: 19, y: 5 }], 5, 'gentle'], [[{ x: 21, y: 10 }, { x: 23, y: 12 }], 5, 'gentle'], [[{ x: 0, y: 15 }, { x: 29, y: 19 }], -10, 'ledge']],
  edges: [[[{ x: 12, y: 15 }, { x: 14, y: 15 }], 'stairs']], places: [[{ name: 'Соляное озеро', difficult: true, art: 'spell:create-or-destroy-water' }, [{ x: 12, y: 1 }, { x: 27, y: 2 }]]], waves: [null],
  enemies: [['Хозяин Соли', { x: 17, y: 8 }], ['Веда', { x: 3, y: 13 }, { side: 'neutral' }], ['Тальк', { x: 4, y: 12 }, { side: 'party' }],
    ...[[11, 12], [12, 12], [11, 13], [12, 13]].map(([x, y]) => ['Кристальный рой', { x: x!, y: y! }] as const), ['vampire', { x: 26, y: 13 }, { wave: 1, name: 'Граф' }]] };

export const stages: readonly Stage[] = [ford, ambush, passage, flood, halt, crypt, heart];
/** Кто стоит открыто, кто скрыт, кто придёт волной: в подготовке это три разных шага. */
export const openly = ({ enemies }: Stage) => enemies.filter(([, , how]) => !how?.hidden && !how?.wave);
export const lurking = ({ enemies }: Stage) => enemies.filter(([, , how]) => how?.hidden);
export const coming = ({ enemies }: Stage) => enemies.filter(([, , how]) => how?.wave);
