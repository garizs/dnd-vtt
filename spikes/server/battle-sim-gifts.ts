/** Симуляция вехи 5, К13, вне кампании. Последние четыре класса: варвар зверя, монах милосердия, колдун гения, чародей дикой магии.
 * 11 уровень. Медуза стреляет из лука, монах ловит стрелы; великан бьёт варвара до нуля. Бой тяжёлый для четверых. */
import { live } from './hero-live.ts';
import { gather, rounds, sheet, verdict } from './battle-table.ts';
import { mei, ragnar, sefir, surge } from './sim-heroes.ts';

const party = [
  [ragnar(11), { x: 6, y: 6 }], [surge(11), { x: 2, y: 5 }], [mei(11), { x: 5, y: 4 }], [sefir(11), { x: 3, y: 8 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Дары и облики', cols: 20, rows: 12, heroes: party, enemies: [['fire-giant', { x: 11, y: 6 }], ['medusa', { x: 15, y: 4 }]] });
  await sheet(f, 'начало');
  await rounds(f, 4, {
    'Рагнар': [[{ use: 'rage' }]],
    // Единица на к20 будит Волну дикой магии: дальше стол бросает к100 по таблице.
    'Вихрь': [[{ use: 'chaos-bolt', level: 1, to: 'foe', d20: [15, 1] }], [{ use: 'fire-bolt', to: 'foe' }], [{ use: 'banishment', level: 4, to: 'foe' }]],
    'Мэй': [[{ use: 'Короткий меч', to: 'foe' }, { use: 'flurry-of-blows', to: 'foe' }]],
    'Сефир': [[{ use: 'hex', to: 'foe' }, { use: 'eldritch-blast', to: 'foe' }], [{ use: 'eldritch-blast', to: 'foe' }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  verdict(f);
}, { audit: true });
