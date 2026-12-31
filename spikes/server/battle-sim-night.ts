/** Симуляция вехи 5, кусок К7 «Ночь у костра». Отдых прервали: привидение вселяется в героя, а голем держит вход.
 * Страж-щит стоит за соляного голема: вдвоём с привидением для четверых это тяжёлый бой. Поражение и «Вернуться сюда» после него: run/plans/веха-5-симуляция.md. */
import assert from 'node:assert/strict';
import { live, restart, shot } from './hero-live.ts';
import { gather, rounds, say, sheet, tokenOf, verdict, viewOf } from './battle-table.ts';
import { grownMara, grownSeverin, grownTorvald, grownWhisper } from './sim-heroes.ts';

const party = [
  [grownTorvald(8), { x: 5, y: 4 }], [grownMara(8), { x: 3, y: 4 }], [grownWhisper(8), { x: 4, y: 6 }], [grownSeverin(8, 'thunderwave'), { x: 6, y: 6 }],
] as const;

await live(async stand => {
  let killed = false;
  const f = await gather(stand, { name: 'Ночь у костра', cols: 14, rows: 10, heroes: party, enemies: [['ghost', { x: 8, y: 3 }], ['shield-guardian', { x: 10, y: 6 }]],
    before: async (q, f) => {
      // Программу убивают, пока игрок думает над вопросом: после запуска вопрос, ход и хиты те же.
      const who = viewOf(f).tokens.find(t => t.id === q.to);
      if (killed || !who || !f.phones.has(who.name)) return;
      killed = true;
      const was = { asked: q.id, turn: viewOf(f).turn, hp: who.health?.current };
      say(f, 'Программу убили посреди вопроса игроку');
      await restart(stand, 'SIGKILL');
      assert.equal(viewOf(f).turn, was.turn, 'Тот же ход');
      assert.equal(viewOf(f).prompts?.[0]?.id, was.asked, 'Тот же вопрос');
      assert.equal(tokenOf(f, who.name).health?.current, was.hp, 'Те же хиты');
      await shot(stand, stand.gm, 'после убийства');
    } });
  await sheet(f, 'начало');
  await rounds(f, 3, {
    'Привидение': [[{ use: 'Одержимость', to: 'foe', d20: [2] }]],
    'Мара': [[{ use: 'toll-the-dead', to: 'foe' }], [{ use: 'banishment', level: 4, to: 'foe' }]],
    'Северин': [[{ use: 'thunderwave', level: 1, to: 'foe' }], [{ use: 'fire-bolt', to: 'foe' }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  if (!killed) f.gaps.push('Игрока ни разу не спросили, программу не перезапускали');
  verdict(f);
}, { audit: true });
