import { expect, it } from 'vitest';
import { ack, database, setup } from './table-fixture.ts';
import { changeHealth, healthChange } from '@vtt/shared/table/health.ts';
import { colors } from '@vtt/shared/table/protocol.ts';

it('previews damage, healing and replacement of a larger temporary pool without mutating the source', () => {
  const before = Object.freeze({ max: 20, current: 16, temp: 25 });
  expect(changeHealth(before, { kind: 'damage', amount: 5 })).toEqual({ ...before, temp: 20 });
  expect(changeHealth(before, { kind: 'damage', amount: 27 })).toEqual({ ...before, current: 14, temp: 0 });
  expect(changeHealth(before, { kind: 'heal', amount: 11 })).toEqual({ ...before, current: 20 });
  expect(changeHealth(before, { kind: 'temp', amount: 2 })).toEqual({ ...before, temp: 2 });
  expect(changeHealth({ ...before, current: 0 }, { kind: 'temp', amount: 8 })).toEqual({ ...before, current: 0, temp: 8 });
  expect(changeHealth(undefined, { kind: 'heal', amount: 1 })).toBeUndefined();
  expect(changeHealth(before, { kind: 'damage', amount: 0 })).toEqual(before);
  expect(healthChange.safeParse({ kind: 'damage', amount: -1 }).success).toBe(false);
  expect(healthChange.safeParse({ kind: 'heal', amount: 0 }).success).toBe(false);
  expect(healthChange.safeParse({ kind: 'set', max: 10, current: 9, temp: 10_000 }).success).toBe(false);
});

it('keeps the current budget across HP changes, handouts, reinforcements and a restart in a different location', async () => {
  const path = database();
  const { app, gm, player, tv, code } = await setup(path);
  const login = ack(await player.send({ type: 'join', code, name: 'Кира', speed: 30, color: colors[0] }));
  const id = login.id!;
  const first = gm.view.locationId!;
  const guard = gm.view.tokens[0]!.id;
  const wolf = gm.view.tokens[1]!.id;
  const hidden = gm.view.tokens[2]!.id;
  ack(await gm.send({ type: 'turn', id }));
  ack(await player.send({ type: 'move', id, from: { x: 2, y: 4 }, at: { x: 5, y: 4 }, turn: id }));
  const rev = gm.view.initiative!.revision;
  const counts = [player.traffic.length, tv.traffic.length];
  ack(await gm.send({ type: 'health', id: guard, revision: 0, change: { kind: 'set', current: 4, max: 12, temp: 2 } }));
  expect([player.traffic.length, tv.traffic.length]).toEqual(counts);
  expect(gm.view.initiative?.revision).toBe(rev);
  ack(await gm.send({ type: 'defeat', id: guard, defeated: true }));
  expect(await gm.send({ type: 'turn', id: guard })).toMatchObject({ reason: 'access' });
  expect(await player.send({ type: 'advance', id, revision: rev })).toMatchObject({ reason: 'stale' });
  const reinforcement = ack(await gm.send({ type: 'add', at: { x: 0, y: 0 }, name: 'Резерв', speed: 20, hp: 10,
    ac: null, hidden: false, color: colors[3], note: '' })).id!;
  const order = structuredClone(gm.view.initiative);
  expect(order?.order).toEqual([id, guard, wolf, hidden, reinforcement]);
  ack(await gm.send({ type: 'present', image: 'data:image/jpeg;base64,/9j/bG9jYXRpb24=', caption: 'Переговоры' }));
  // The sheet goes on without the map, and nothing else does.
  ack(await player.send({ type: 'health', id, revision: 0, change: { kind: 'set', max: 25, current: 25, temp: 0 } }));
  expect(await player.send({ type: 'health', id, revision: 1, change: { kind: 'damage', amount: 5 } })).toMatchObject({ reason: 'paused' });
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  const second = ack(await gm.send({ type: 'createScene', name: 'Лес', music: null })).id!;
  ack(await gm.send({ type: 'showScene', id: second }));
  await app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: login.key! }));
  ack(await restored.gm.send({ type: 'showScene', id: first }));
  expect(restored.gm.view).toMatchObject({ turn: id, initiative: order });
  expect(restored.player.view.tokens.find(t => t.id === id)).toMatchObject({ movement: { spent: 15 } });
  expect(restored.gm.view.tokens.find(t => t.id === guard)).toMatchObject({
    defeated: true, health: { current: 4, max: 12, temp: 2 },
  });
  ack(await restored.player.send({ type: 'advance', id, revision: order!.revision }));
  expect(restored.tv.view.turn).toBe(wolf);
});
