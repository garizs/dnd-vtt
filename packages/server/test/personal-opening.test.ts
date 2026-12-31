import { expect, it } from 'vitest';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import { battle, token } from './battle-fixture.ts';
import { ack, database, setup } from './table-fixture.ts';

// XGE RU, с. 54. Прибавка к скорости только в свой первый ход боя. Лист не нужен, достаточно боевого профиля.
it('первый личный ход один на бой: чужой ход его не тратит, повтор не удваивает, отмена с перезапуском возвращает', async () => {
  const path = database();
  const { app, gm, hero, foe, turn } = await battle({ path, more: { abilities: [
    { id: 'gloom-stalker-dread-ambusher#0', name: 'Угроза из засады', economy: 'passive', perTurn: null, addsAction: false, cost: null },
  ] } });
  const speed = () => effectiveSpeed(token(gm, hero)), normal = speed();
  await turn(foe);
  expect([speed(), gm.view.prompts ?? []]).toEqual([normal, []]);
  await turn(hero);
  const { id } = gm.view.undo!;
  expect(speed()).toBe(normal + 10);
  await turn(foe);
  await turn(hero);
  expect(speed()).toBe(normal);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  ack(await gm.send({ type: 'undo', id }));
  await app.close();

  const next = await setup(path);
  const again = () => effectiveSpeed(token(next.gm, hero));
  expect(again()).toBe(normal);
  ack(await next.gm.send({ type: 'turn', id: hero }));
  expect(again()).toBe(normal + 10);
});
