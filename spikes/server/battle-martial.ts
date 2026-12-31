/** Большой бой 3, первая половина классов: варвар, монах, следопыт и бард 6 уровня. Три хода у каждого, затем короткий отдых и что он вернул. */
import assert from 'node:assert/strict';
import { live } from './hero-live.ts';
import { amid, gather, heroOf, rest, rounds, sheet, tokenOf, verdict } from './battle-table.ts';

const party = [
  [heroOf('bear', 'Бьёрн', [['barbarian', 'berserker', 6]], { base: { str: 15, dex: 14, con: 14, int: 8, wis: 12, cha: 10 }, asi: { str: 2 }, items: ['greataxe'] }), { x: 5, y: 3 }],
  [heroOf('reed', 'Юн', [['monk', 'open-hand', 6]], { base: { str: 10, dex: 15, con: 14, int: 8, wis: 15, cha: 8 }, asi: { dex: 2 }, items: ['quarterstaff'] }), { x: 5, y: 5 }],
  [heroOf('yew', 'Тис', [['ranger', 'hunter', 6]], { base: { str: 10, dex: 15, con: 14, int: 8, wis: 14, cha: 10 }, asi: { dex: 2 }, items: ['longbow', { baseId: 'arrow', qty: 20 }, 'leather-armor'],
    choices: { 'ranger-fighting-style': ['ranger-fighting-style-archery'], 'hunters-prey': ['hunters-prey-colossus-slayer'] }, spells: ['hunters-mark', 'cure-wounds', 'spike-growth'] }), { x: 2, y: 2 }],
  [heroOf('lute', 'Лада', [['bard', 'lore', 6]], { base: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 15 }, asi: { cha: 2 }, items: ['rapier', 'leather-armor'],
    spells: ['vicious-mockery', 'healing-word', 'faerie-fire', 'dissonant-whispers', 'hypnotic-pattern', 'shatter'] }), { x: 2, y: 5 }],
] as const;

await live(async stand => {
  let spent = 0;
  const f = await gather(stand, { name: 'Перевал', cols: 14, rows: 9, heroes: party, enemies: [['hill-giant', { x: 8, y: 3 }], ['ogre', { x: 9, y: 6 }], ['troll', { x: 11, y: 4 }]],
    // Ци на пятом уровне немного: один «Ошеломляющий удар», остальное на оборону.
    answer: q => /Ошеломляющий/.test(q.label) && spent++ ? 'pass' : undefined });
  await sheet(f, 'начало');
  await rounds(f, 3, {
    'Бьёрн': [[{ use: 'rage' }, { use: 'Секира', to: 'foe', from: { x: 7, y: 3 } }], [{ use: 'Секира', to: 'foe' }, { use: 'Секира', to: 'foe' }]],
    'Юн': [[{ use: 'Боевой посох', to: 'foe', from: { x: 8, y: 7 } }, { use: 'Боевой посох', to: 'foe' }, { use: 'flurry-of-blows', to: 'foe' }], [{ use: 'Боевой посох', to: 'foe' }, { use: 'patient-defense' }]],
    'Тис': [[{ use: 'hunters-mark', level: 1, to: 'foe' }, { use: 'Длинный лук', to: 'foe' }, { use: 'Длинный лук', to: 'foe' }]],
    'Лада': [[{ use: 'faerie-fire', to: { x: 9, y: 4 } }, { use: /^Вдохновение барда/, to: 'friend' }], [{ use: 'healing-word', level: 1, to: 'friend' }, { use: 'vicious-mockery', to: 'foe' }], [{ use: 'shatter', level: 2, to: amid(2) }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  const hits = () => tokenOf(f, 'Юн').health!.current, was = hits();
  await rest(f, 'short');
  // PHB RU, с. 186. Отдых хитов не отнимает: раненый бросил кость.
  assert(hits() >= was);
  await sheet(f, 'после отдыха');
  verdict(f);
}, { audit: true });
