/** Симуляция вехи 5, К12, вне кампании. Четыре класса, которых нет в группе, и у каждого спутник: скакун, дух огня, зверь, стальной защитник.
 * 9 уровень: с него у кузнеца есть «Магическая встряска». Бой тяжёлый для четверых.
 * Скакуна и зверя призывают до боя, защитника собирают на отдыхе: их бой играет battle-sim-pets. Здесь на поле встаёт дух огня. */
import { live } from './hero-live.ts';
import { amid, beside, gather, rounds, sheet, verdict, viewOf } from './battle-table.ts';
import { ash, aurelia, bolt, les } from './sim-heroes.ts';

const party = [
  [aurelia(9), { x: 5, y: 5 }], [ash(9), { x: 2, y: 4 }], [les(9), { x: 3, y: 7 }], [bolt(9), { x: 4, y: 3 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Герои со спутниками', cols: 20, rows: 12, heroes: party,
    enemies: [['wyvern', { x: 13, y: 5 }], ['ettin', { x: 12, y: 9 }], ['ogre', { x: 10, y: 3 }]] });
  await sheet(f, 'начало');
  let most = 0;
  await rounds(f, 4, {
    'Аврелия': [[{ use: 'bless', level: 1, to: 'friend', count: 3 }]],
    'Зольник': [[{ use: /дикого огня/i, to: beside }], [{ use: 'call-lightning', level: 3, to: amid(1) }], [{ use: 'healing-word', level: 1, to: 'friend' }]],
    'Лесь': [[{ use: 'hunters-mark', level: 1, to: 'foe' }]],
    'Болт': [[{ use: 'faerie-fire', level: 1, to: { x: 12, y: 6 } }], [{ use: 'heat-metal', level: 2, to: 'foe' }]],
  }, async (f, who, round) => { most = Math.max(most, viewOf(f).tokens.filter(t => t.figure?.side === 'party' || t.kind === 'hero').length); if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  // К концу боя дух мог и погибнуть: важно, что он вставал.
  if (most < party.length + 1) f.gaps.push('Дух дикого огня на поле не появился');
  verdict(f);
}, { audit: true });
