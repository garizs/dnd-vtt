/** Места на поле: шесть столбов сразу, врата с двумя концами и паутина, которую поджигают. */
import { live } from './hero-live.ts';
import { gather, heroOf, rounds, sheet, verdict } from './battle-table.ts';

const party = [
  [heroOf('gate', 'Кассия', [['wizard', 'evocation', 11]], { base: { str: 8, dex: 14, con: 15, int: 15, wis: 12, cha: 8 }, asi: { int: 2 }, items: ['quarterstaff'],
    spells: ['fire-bolt', 'shield', 'web', 'fireball', 'arcane-gate'] }), { x: 2, y: 3 }],
  [heroOf('bones', 'Горица', [['druid', 'moon', 11]], { base: { str: 10, dex: 14, con: 14, int: 8, wis: 15, cha: 10 }, asi: { wis: 2 }, items: ['quarterstaff'],
    spells: ['produce-flame', 'spike-growth', 'bones-of-the-earth', 'wall-of-fire'] }), { x: 2, y: 5 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Овраг', cols: 16, rows: 9, heroes: party, enemies: [['ogre', { x: 9, y: 3 }], ['ogre', { x: 10, y: 6 }], ['bandit', { x: 12, y: 2 }]] });
  await rounds(f, 3, {
    'Кассия': [[{ use: 'web', to: { x: 9, y: 4 }, shot: 'паутина, прицел' }], [{ use: 'fire-bolt', to: { x: 9, y: 4 }, shot: 'поджечь паутину' }], [{ use: 'arcane-gate', to: { x: 3, y: 2 }, shot: 'врата, прицел' }]],
    'Горица': [[{ use: 'bones-of-the-earth', to: [{ x: 7, y: 2 }, { x: 7, y: 4 }, { x: 7, y: 6 }, { x: 6, y: 1 }, { x: 6, y: 7 }, { x: 12, y: 4 }], shot: 'столбы, прицел' }], [{ use: 'produce-flame' }], [{ use: 'wall-of-fire', to: 'foe', shot: 'стена огня, прицел' }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  verdict(f);
}, { audit: true });
