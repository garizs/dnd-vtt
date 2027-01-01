/** Симуляция вехи 5, кусок К4 «Соляной ход». Та же группа, уже 5 уровня, в узком ходу: мимик, ржавник, охристое желе.
 * Герой умирает насовсем, доспех портится, желе делится. Перед ним идёт короткий отдых. */
import { live } from './hero-live.ts';
import { gather, refused, rest, rounds, sheet, strikeAll, verdict, viewOf } from './battle-table.ts';
import { torvald, mara, whisper, raven } from './sim-heroes.ts';

const party = [
  [torvald(5), { x: 5, y: 5 }], [mara(5, { spells: ['toll-the-dead', 'guiding-bolt', 'healing-word', 'cure-wounds', 'spiritual-weapon', 'spirit-guardians', 'revivify'] }), { x: 3, y: 5 }],
  [whisper(5), { x: 4, y: 4 }], [raven(5), { x: 4, y: 6 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Соляной ход', cols: 18, rows: 11, heroes: party,
    // Ход шириной в две клетки, за ним зал: выросшему Торвальду тесно. Желе первым: оно ползёт по десять футов и иначе до боя не доходит.
    walls: [[{ x: 6, y: 0 }, { x: 6, y: 4 }], [{ x: 6, y: 6 }, { x: 6, y: 11 }], [{ x: 6, y: 4 }, { x: 9, y: 4 }], [{ x: 6, y: 6 }, { x: 9, y: 6 }]],
    enemies: [['ochre-jelly', { x: 7, y: 4 }], ['mimic', { x: 9, y: 5 }], ['rust-monster', { x: 11, y: 4 }]] });
  await sheet(f, 'начало');
  await rounds(f, 4, {
    'Торвальд': [strikeAll, [{ use: 'Мощь великана' }]],
    // Алмаза у Мары нет: шаг 4.20 сценария, отказ с причиной, ячейка цела.
    'Мара': [[{ use: 'spirit-guardians', level: 3 }], [{ use: 'healing-word', level: 1, to: 'friend' }], [{ use: 'toll-the-dead', to: 'foe' }], f => refused(f, { use: 'revivify' }, 'Нет компонента за 300 зм')],
    'Шёпот': [strikeAll],
    'Ворон': [[{ use: 'heat-metal', to: 'foe' }], [{ use: 'dissonant-whispers', level: 1, to: 'foe' }], [{ use: 'healing-word', level: 1, to: 'friend' }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  if (viewOf(f).tokens.filter(t => t.name.startsWith('Охристое желе')).length < 2) f.gaps.push('Желе ни разу не разделилось');
  await rest(f, 'short');
  await sheet(f, 'после отдыха');
  verdict(f);
}, { audit: true });
