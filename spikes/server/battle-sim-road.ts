/** Симуляция вехи 5, кусок К2 «Засада на тракте». Четверо 4 уровня против засады, для них бой тяжёлый.
 * Стенд ставит врагов только из бестиария, поэтому вместо своих мобов мастера здесь их основы:
 * капитан разбойников за Рябого, разведчик за стрелка на вышке, волки за соляных псов. Волны, скрытые и союзник: run/plans/веха-5-симуляция.md. */
import { live } from './hero-live.ts';
import { gather, ownDice, rounds, sheet, verdict } from './battle-table.ts';
import { torvald, mara, whisper, raven } from './sim-heroes.ts';

const party = [
  [torvald(4), { x: 5, y: 4 }], [mara(4), { x: 3, y: 5 }], [whisper(4), { x: 4, y: 7 }], [raven(4), { x: 3, y: 3 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Засада на тракте', cols: 20, rows: 12, heroes: party,
    enemies: [['bandit-captain', { x: 11, y: 5 }], ['scout', { x: 16, y: 2 }], ['wolf', { x: 10, y: 8 }], ['wolf', { x: 11, y: 9 }], ['bugbear', { x: 13, y: 7 }]] });
  await ownDice(f, 'Торвальд', 'hand');
  await ownDice(f, 'Мара', 'self');
  await sheet(f, 'начало');
  await rounds(f, 3, {
    'Торвальд': [[{ use: 'Мощь великана' }]],
    'Мара': [[{ use: 'bless', level: 1, to: 'friend', count: 3 }], [{ use: 'spiritual-weapon', level: 2, to: 'foe' }], [{ use: 'healing-word', level: 1, to: 'friend' }]],
    'Шёпот': [[{ use: 'sleep', level: 1, to: { x: 11, y: 8 } }]],
    'Ворон': [[{ use: 'faerie-fire', to: { x: 12, y: 6 } }], [{ use: 'dissonant-whispers', level: 1, to: 'foe' }], [{ use: 'vicious-mockery', to: 'foe' }]],
    'Разведчик': [[{ use: /лук/i, to: v => v.tokens.find(t => t.name === 'Ворон') }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  verdict(f);
}, { audit: true });
