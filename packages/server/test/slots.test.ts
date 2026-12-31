import { expect, it } from 'vitest';
import { ack, connect, database, mapClosed, setup } from './table-fixture.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { slotChange, slotLimit, type SlotChange } from '@vtt/shared/table/slots.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const hero = { name: 'Лия', speed: 30, color: colors[0] };
const get = (client: Client, id: string) => client.view.tokens.find(t => t.id === id)!.slots;
const set = (...limits: number[]): SlotChange => ({ kind: 'set', limits: limits.concat(Array(9 - limits.length).fill(0)) });
const spend = (level: number): SlotChange => ({ kind: 'spend', level });
const denied = { type: 'reject', reason: 'access' };
function update(client: Client, id: string, change: SlotChange, revision = get(client, id)?.revision ?? 0) {
  return client.send({ type: 'slots', id, revision, change });
}

it('В формате v1 девять кругов, герою доступны круги I–VI, заговор не занимает ячейку (SRD 5.1, с. 100–101)', async () => {
  const { gm, code, player } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  expect(slotChange.safeParse({ kind: 'spend', level: 1, current: 7 }).success).toBe(false);
  for (const change of [
    spend(0), spend(10), spend(1.5), { kind: 'restore', level: -1 },
    set(-1), set(0, 0.5), set(slotLimit + 1),
    { kind: 'set', limits: [1] }, { kind: 'set', limits: Array(10).fill(1) },
  ] satisfies SlotChange[]) {
    expect(await update(player, id, change)).toEqual({ type: 'reject', reason: 'invalid' });
  }
  expect(await update(player, id, spend(1))).toEqual(denied);
  expect(get(gm, id)).toBeUndefined();
  for(const high of [7,8,9]) expect(await update(player,id,set(...Array(high-1).fill(0),1))).toEqual({type:'reject',reason:'invalid'});
  ack(await update(player, id, set(slotLimit, 0, 0, 0, 0, 1)));
  ack(await update(gm, id, spend(6)));
  expect(await update(player, id, spend(6))).toEqual(denied);
  expect(await update(gm, id, spend(2))).toEqual(denied);
  expect(await update(gm, id, { kind: 'restore', level: 1 })).toEqual(denied);
  expect(get(player, id)).toEqual({ revision: 2, levels: [
    { level: 1, current: slotLimit, max: slotLimit }, { level: 6, current: 0, max: 1 },
  ] });
});

it('spends one chosen slot, preserves expenditure on edits and restores on explicit rest (SRD 5.1 p. 100)', async () => {
  const { gm, player, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  ack(await update(gm, id, set(4, 2)));
  ack(await update(player, id, spend(1)));
  expect(get(gm, id)?.levels).toEqual([{ level: 1, current: 3, max: 4 }, { level: 2, current: 2, max: 2 }]);
  expect(await update(gm, id, set(4), 1)).toEqual({ type: 'reject', reason: 'stale' });
  ack(await update(gm, id, spend(2)));
  ack(await update(player, id, { kind: 'restore', level: 2 }));
  ack(await update(gm, id, spend(1)));
  ack(await update(player, id, set(1, 2, 1)));
  expect(get(gm, id)?.levels).toEqual([
    { level: 1, current: 0, max: 1 }, { level: 2, current: 2, max: 2 }, { level: 3, current: 1, max: 1 },
  ]);
  ack(await update(player, id, spend(3)));
  ack(await gm.send({ type: 'turn', id }));
  ack(await gm.send({ type: 'turn', id: null }));
  expect(get(player, id)?.levels.map(row => row.current)).toEqual([0, 2, 0]);
  ack(await update(player, id, { kind: 'restoreAll' }));
  expect(get(gm, id)?.levels.map(row => row.current)).toEqual([1, 2, 1]);
  ack(await update(gm, id, set()));
  expect(get(player, id)).toEqual({ revision: 9, levels: [] });
  expect(await update(player, id, set(2), 0)).toEqual({ type: 'reject', reason: 'stale' });
});

it('isolates private slot traffic, authorizes the owner and GM, and revokes the former phone on transfer', async () => {
  const { app, gm, player, tv, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  const other = await connect(app);
  const otherId = ack(await other.send({ type: 'join', code, ...hero, name: 'Кай' })).id!;
  const guest = await connect(app);
  for (const client of [other, tv, guest]) expect(await update(client, id, set(1), 0)).toEqual(denied);
  expect(await update(player, otherId, set(1))).toEqual(denied);
  expect(await update(gm, gm.view.tokens.find(t => t.kind === 'mob')!.id, set(1))).toEqual(denied);
  const before = [tv.traffic.length, other.traffic.length];
  ack(await update(player, id, set(3)));
  ack(await update(gm, id, spend(1)));
  expect([tv.traffic.length, other.traffic.length]).toEqual(before);
  ack(await gm.send({ type: 'curtain', closed: true }));
  ack(await update(player, id, spend(1), 2));
  mapClosed(player, { curtain: true });
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(get(player, id)).toEqual(get(gm, id));
  ack(await guest.send({ type: 'returnHero', code, nickname: hero.name }));
  expect(get(guest, id)).toEqual({ revision: 3, levels: [{ level: 1, current: 1, max: 3 }] });
  expect(await update(player, id, spend(1))).toEqual(denied);
  ack(await update(guest, id, spend(1)));
  expect(get(gm, id)?.levels[0]?.current).toBe(0);
  for (const client of [tv, other]) expect(JSON.stringify(client.traffic)).not.toContain('"slots"');
  for (const msg of gm.traffic) {
    if (msg.type === 'view') expect(JSON.stringify(msg.view.preview)).not.toContain('"slots"');
  }
});

it('synchronizes only the hero across locations and persists slots and revision in SQLite', async () => {
  const file = database();
  const { app, gm, player, code } = await setup(file);
  const login = ack(await player.send({ type: 'join', code, ...hero }));
  const id = login.id!;
  const first = gm.view.activeId!;
  ack(await update(player, id, set(3, 1)));
  const second = ack(await gm.send({ type: 'createScene', name: 'Архив', music: null })).id!;
  expect(get(gm, id)).toEqual(get(player, id));
  expect(await update(gm, id, spend(1))).toEqual({ type: 'reject', reason: 'party' });
  ack(await update(player, id, spend(1)));
  expect(get(gm, id)).toEqual(get(player, id));
  ack(await gm.send({ type: 'showScene', id: second }));
  ack(await update(gm, id, spend(2)));
  const snapshot = { revision: 3, levels: [{ level: 1, current: 2, max: 3 }, { level: 2, current: 0, max: 1 }] };
  expect(get(player, id)).toEqual(snapshot);
  await app.close();
  const restored = await setup(file);
  ack(await restored.player.send({ type: 'login', key: login.key! }));
  expect(get(restored.player, id)).toEqual(snapshot);
  ack(await restored.gm.send({ type: 'showScene', id: first }));
  expect(get(restored.player, id)).toEqual(snapshot);
  expect(await update(restored.gm, id, set(1), 2)).toEqual({ type: 'reject', reason: 'stale' });
  expect(JSON.stringify(restored.tv.traffic)).not.toContain('"slots"');
});
