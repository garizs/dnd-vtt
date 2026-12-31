/** Гость без листа рядом с героем: ходит, делает общие действия, получает удар и не видит чужих чисел. */
import { live } from './hero-live.ts';
import { gather, heroOf, rounds, sheet, verdict, viewOf } from './battle-table.ts';

const party = [
  [heroOf('oak', 'Дуб', [['fighter', 'champion', 5]], { base: { str: 15, dex: 13, con: 14, int: 8, wis: 8, cha: 10 }, asi: { str: 2 }, items: ['longsword', 'chain-mail', 'shield'] }), { x: 3, y: 3 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Дорога', cols: 14, rows: 9, heroes: party, guests: [['Рем', { x: 3, y: 5 }]], enemies: [['bandit-captain', { x: 8, y: 3 }], ['priest', { x: 9, y: 5 }]] });
  await sheet(f, 'начало');
  await rounds(f, 2, {
    'Рем': [[{ use: 'Уклонение' }], [{ use: 'Рывок' }]],
    'Священник': [[{ use: 'sacred-flame', to: v => v.tokens.find(t => t.name === 'Рем') }]],
  }, async (f, who, round) => { await sheet(f, `круг ${round}, ${who.name}`); });
  if (!viewOf(f).tokens.some(t => t.name === 'Рем')) f.gaps.push('Гость пропал со стола');
  verdict(f);
}, { audit: true });
