import { expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { defaultGrid, type Cell } from '@vtt/shared/table/protocol.ts';
import { play } from './battle-play.ts';
import { battle, profile, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

const at = (x: number, y = 4) => ({ x, y });
const refused = (reason: string) => ({ type: 'reject', reason });
async function scene(kind = 'goblin') {
  const game = await battle({ kind, more: { level: 9, slots: { max: [4, 3, 3, 3, 1, 0, 0, 0, 0], used: Array(9).fill(0) },
    spells: [{ ...profile.spells[0]!, classId: 'wizard', id: 'misty-step', level: 2, economy: 'bonus', concentration: false, save: null }] } });
  const { gm, player, hero } = game;
  await game.turn(hero);
  const cast = (point?: Cell) => play(player, hero, 'misty-step', point && { point });
  const wall = async (material: 'wall' | 'window') => ack(await gm.send({ type: 'terrain', context: gm.view.locationId!,
    revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0,
    change: { kind: 'draw', material, points: [at(5, 0), at(5, 8)] } }));
  return { ...game, cast, wall };
}

it('7.15, П-9, Н-10. Туманный шаг через окно, но не стену. 30 футов, без движения и удара вслед. Отмена', async () => {
  const { hero, gm, player, cast, wall } = await scene();
  const original = token(gm, hero);
  expect(await cast()).toEqual(refused('invalid'));
  expect(await cast(at(9))).toEqual(refused('range'));
  expect(await cast(at(3))).toEqual(refused('blocked'));
  await wall('wall');
  expect(await cast(at(8))).toEqual(refused('unseen'));
  expect(token(player).slots).toEqual(original.slots);
  expect(actionsOf(token(player)).bonus).toBe(false);
  await wall('window');
  ack(await cast(at(8)));
  for (const client of [gm, player]) {
    expect(token(client, hero)).toMatchObject(at(8));
    expect(actionsOf(token(client, hero))).toMatchObject({ bonus: true, action: null });
    expect(token(client, hero).slots!.levels[1]!.current).toBe(2);
    expect(client.view.prompts ?? []).toHaveLength(0);
  }
  expect(token(gm, hero).movement!.spent).toBe(original.movement!.spent);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(player)).toMatchObject(at(2));
  expect(token(player).slots!.levels[1]!.current).toBe(3);
  expect(actionsOf(token(player)).bonus).toBe(false);
});

it('7.15. Туман, слепота и скрытая фигура. За отказ нет цены, номер скрытого существа не выдаётся', async () => {
  const { gm, hero, player, foe, cast } = await scene();
  const mask = paintFog(undefined, gm.view.grid ?? defaultGrid, { kind: 'rect', points: [at(6, 1), at(9, 7)], radius: 0 }, false);
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask }));
  expect(await cast(at(7))).toEqual(refused('unseen'));
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  const start = player.traffic.length;
  expect(await cast(at(3))).toEqual(refused('blocked'));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'blinded' } } }));
  expect(await cast(at(4))).toEqual(refused('unseen'));
  expect(JSON.stringify(player.traffic.slice(start))).not.toContain(foe);
  expect(token(player)).toMatchObject(at(2));
  expect(token(player).slots!.levels[1]!.current).toBe(3);
  expect(actionsOf(token(player)).bonus).toBe(false);
});

it('7.15, 6.10. Место выбирается до реакции мага, герой перемещается только после отказа от неё', async () => {
  for (const counter of [true, false]) {
    const { hero, gm, player, tv, guest, foe, cast, answer } = await scene('mage');
    ack(await cast(at(8)));
    expect(gm.view.prompts).toMatchObject([{ to: foe, label: expect.stringMatching(/Контрзаклинание/) }]);
    expect(player.view.prompts).toBeUndefined();
    expect(token(gm, hero)).toMatchObject(at(2));
    ack(await answer(gm.view.prompts![0]!.choices.find(c => !!c.pass !== counter)!.id, gm));
    expect(token(gm, hero)).toMatchObject(at(counter ? 2 : 8));
    expect(token(gm, hero).slots!.levels[1]!.current).toBe(2);
    expect(actionsOf(token(gm, hero)).bonus).toBe(true);
    expect(JSON.stringify([player.traffic, guest.traffic, tv.traffic])).not.toMatch(/Контрзаклинание|counterspell/);
  }
});

it('7.15, Б-8. Маг уходит от героя на 30 футов за бонусное действие без удара вслед', async () => {
  const { foe, gm, turn } = await scene('mage');
  await turn(foe);
  ack(await play(gm, foe, 'misty-step', { point: at(9) }));
  expect(token(gm, foe)).toMatchObject(at(9));
  expect(actionsOf(token(gm, foe))).toMatchObject({ bonus: true, action: null });
  expect(gm.view.prompts ?? []).toHaveLength(0);
});
