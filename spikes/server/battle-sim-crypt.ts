/** Симуляция вехи 5, кусок К9 «Склеп Графа». Та же группа, 11 уровня, против вампира.
 * Культисты стоят за солепоклонников. Соляной девы здесь нет: по сценарию вампир приходит волной после неё, а волн эта сцена не умеет; вместе они для четверых смертельны.
 * Вампир в нуле не умирает, а уходит туманом. */
import { live } from './hero-live.ts';
import { amid, gather, rest, rounds, sheet, verdict, viewOf } from './battle-table.ts';
import { grownMara, grownSeverin, grownTorvald, grownWhisper } from './sim-heroes.ts';

const party = [
  [grownTorvald(11), { x: 6, y: 6 }], [grownMara(11), { x: 3, y: 6 }], [grownWhisper(11), { x: 5, y: 4 }], [grownSeverin(11, 'counterspell'), { x: 4, y: 7 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Склеп Графа', cols: 20, rows: 13, heroes: party,
    enemies: [['vampire', { x: 15, y: 6 }], ['cultist', { x: 9, y: 3 }], ['cultist', { x: 10, y: 3 }], ['cultist', { x: 11, y: 3 }], ['cultist', { x: 9, y: 4 }], ['cultist', { x: 10, y: 4 }], ['cultist', { x: 11, y: 4 }]] });
  await sheet(f, 'начало');
  await rounds(f, 4, {
    'Торвальд': [[{ use: 'Мощь великана' }]],
    'Мара': [[{ use: 'death-ward', level: 4, to: v => v.tokens.find(t => t.name === 'Шёпот') }], [{ use: 'banishment', level: 4, to: v => v.tokens.find(t => t.name === 'Вампир') }], [{ use: 'mass-cure-wounds', level: 5, to: 'friend' }], [{ use: 'heal', to: 'friend' }]],
    'Северин': [[{ use: 'fireball', level: 3, to: amid(4) }], [{ use: 'magic-missile', level: 3, to: 'foe' }], [{ use: 'fire-bolt', to: 'foe' }]],
    'Вампир': [[{ use: /чары|очаров/i, to: 'foe', d20: [3] }]],
  }, async (f, who, round) => { if (f.phones.has(who.name) || who.name === 'Вампир') await sheet(f, `круг ${round}, ${who.name}`); });
  if (!viewOf(f).tokens.some(t => t.name === 'Вампир')) f.gaps.push('Вампир пропал: он должен был уйти туманом, а не исчезнуть');
  await rest(f, 'long');
  await sheet(f, 'после отдыха');
  verdict(f);
}, { audit: true });
