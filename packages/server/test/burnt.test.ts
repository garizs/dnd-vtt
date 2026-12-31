import { expect, it } from 'vitest';
import { battle, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

// PHB, с. 203. Урон держащему заклинание вниманием требует спасброска. Кубики у игрока в руке, стол ждёт их посреди шага.
it('пока стол ждёт спасброска внимания, на фигуре уже видны хиты после опасной клетки', async () => {
  const { gm, player, hero, turn, settle } = await battle();
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', cells: [{ x: 2, y: 5 }],
    what: { custom: { name: 'Пар', art: 'damage:fire', damage: { dice: '1d4+4', type: 'fire' } } } } }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], from: hero, what: { known: 'bless' }, concentration: true } }));
  await turn(hero);
  await settle();
  const { x, y, actions } = token(gm, hero);
  ack(await player.send({ type: 'move', id: hero, turn: gm.view.turn, from: { x, y }, at: { x: 2, y: 5 }, revision: actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision }));
  const seen = () => [gm, player].map(client => [token(client, hero).y, token(client, hero).health!.current]);
  expect(player.view.prompts).toHaveLength(1);
  const [[, hits]] = seen() as [[number, number]];
  expect(hits).toBeLessThan(60);
  expect(seen()).toEqual([[5, hits], [5, hits]]);
  // После ответа урон не снимается второй раз.
  await settle();
  expect([gm.view.prompts, seen()]).toEqual([undefined, [[5, hits], [5, hits]]]);
});
