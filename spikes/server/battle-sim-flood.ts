/** Симуляция вехи 5, кусок К6 «Затопленный зал». Та же группа, 8 уровня. Вместо погибшего барда волшебник, с ним поднятый скелет.
 * Вместо соляной ведьмы стоит морская карга, вместо тролля-солевара книжный тролль. Вода, рассол и мост: run/plans/веха-5-симуляция.md. */
import { live } from './hero-live.ts';
import { amid, gather, rest, rounds, sheet, verdict } from './battle-table.ts';
import { grownMara, grownSeverin, grownTorvald, grownWhisper } from './sim-heroes.ts';

const party = [
  [grownTorvald(8), { x: 5, y: 5 }], [grownMara(8), { x: 3, y: 4 }], [grownWhisper(8), { x: 3, y: 7 }], [grownSeverin(8, 'wall-of-fire', 'polymorph'), { x: 2, y: 5 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Затопленный зал', cols: 22, rows: 13, heroes: party,
    enemies: [['harpy', { x: 14, y: 2 }], ['harpy', { x: 17, y: 10 }], ['giant-toad', { x: 9, y: 6 }], ['giant-toad', { x: 11, y: 9 }], ['sea-hag', { x: 18, y: 5 }], ['troll', { x: 13, y: 5 }]] });
  await sheet(f, 'начало');
  await rounds(f, 4, {
    'Торвальд': [[{ use: 'Мощь великана' }]],
    'Мара': [[{ use: 'spirit-guardians', level: 3 }], [{ use: 'toll-the-dead', to: 'foe' }], [{ use: 'healing-word', level: 1, to: 'friend' }]],
    'Северин': [[{ use: 'fireball', level: 3, to: amid(5) }], [{ use: 'wall-of-fire', level: 4, to: [{ x: 13, y: 4 }, { x: 13, y: 8 }] }], [{ use: 'magic-missile', level: 2, to: 'foe' }], [{ use: 'polymorph', level: 4, to: 'foe' }]],
    'Гарпия 1': [[{ use: /песн/i }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  await rest(f, 'short');
  await sheet(f, 'после отдыха');
  verdict(f);
}, { audit: true });
