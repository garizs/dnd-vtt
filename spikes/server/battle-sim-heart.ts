/** Симуляция вехи 5, кусок К10 «Сердце горы». Последний бой: аболет за Хозяина Соли, стаи летучих мышей за кристальный рой, группа та же, 11 уровня.
 * Легендарные действия, логово, порабощение, большая карта. Вампир-волна, измена старосты и проводник-союзник: run/plans/веха-5-симуляция.md. */
import { live } from './hero-live.ts';
import { gather, lairOf, ownDice, rounds, sheet, verdict, viewOf } from './battle-table.ts';
import { grownMara, grownSeverin, grownTorvald, grownWhisper } from './sim-heroes.ts';

const party = [
  [grownTorvald(11), { x: 7, y: 9 }], [grownMara(11, 'bless'), { x: 4, y: 9 }], [grownWhisper(11), { x: 6, y: 7 }], [grownSeverin(11), { x: 4, y: 11 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Сердце горы', cols: 30, rows: 20, heroes: party,
    enemies: [['aboleth', { x: 17, y: 8 }], ['swarm-of-bats', { x: 11, y: 12 }], ['swarm-of-bats', { x: 12, y: 13 }], ['swarm-of-bats', { x: 13, y: 12 }], ['swarm-of-bats', { x: 11, y: 14 }]] });
  await ownDice(f, 'Торвальд', 'hand');
  await lairOf(f, 'Аболет', ['Рассол поднимается на шаг', 'С потолка сыплется соль']);
  await sheet(f, 'начало');
  await rounds(f, 4, {
    'Аболет': [[{ use: 'Порабощение', to: 'foe', d20: [2] }]],
    'Торвальд': [[{ use: 'Мощь великана' }]],
    'Мара': [[{ use: 'bless', level: 1, to: 'friend', count: 3 }], [{ use: 'spirit-guardians', level: 5 }], [{ use: 'heal', to: 'friend' }], [{ use: 'mass-cure-wounds', level: 5, to: 'friend' }]],
    'Северин': [[{ use: 'fly', level: 5, to: 'friend' }], [{ use: 'magic-missile', level: 3, to: 'foe' }], [{ use: 'fireball', level: 4, to: 'foe' }]],
  }, async (f, who, round) => { if (f.phones.has(who.name) || who.name === 'Аболет') await sheet(f, `круг ${round}, ${who.name}`); });
  if (!viewOf(f).log?.some(e => JSON.stringify(e).includes('Логово: '))) f.gaps.push('Логово ни разу не сработало');
  verdict(f);
}, { audit: true });
