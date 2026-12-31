import { answer } from './battle-play.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { colors, exampleSpeed, type Command } from '@vtt/shared/table/protocol.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const from = { x: 2, y: 4 }, at = { x: 3, y: 4 };
const mob = {
  type: 'add', name: 'Страж', at: { x: 1, y: 4 }, speed: exampleSpeed,
  color: colors[1], hp: 18, ac: null, hidden: false, note: '',
} as const;

async function seated(path?: string) {
  const table = await setup(path);
  const seat = ack(await table.player.send({
    type: 'join', name: 'Лия', speed: exampleSpeed, color: colors[0], code: table.code,
  }));
  return { ...table, id: seat.id!, heroKey: seat.key! };
}

function token(client: Client, id: string) {
  return client.view.tokens.find(t => t.id === id)!;
}

function undo(gm: Client) {
  return { type: 'undo', id: gm.view.undo!.id, context: gm.view.locationId } as const;
}

it('lets only the GM undo an entry, and only once, without reviving old HP revisions', async () => {
  const { app, gm, player, tv, id } = await seated();
  const health = { current: 15, max: 20, temp: 3 };
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'set', ...health } }));
  const first = undo(gm);
  const damage = { type: 'health', id, revision: 1, change: { kind: 'damage', amount: 8 } } as const;
  ack(await gm.send(damage));
  const last = undo(gm);
  expect(token(player, id).health?.current).toBe(10);
  for (const client of [player, tv, await connect(app)]) {
    const traffic = JSON.stringify(client.traffic);
    for (const value of ['"undo"', first.id, last.id]) expect(traffic).not.toContain(value);
    expect(await client.send(last)).toMatchObject({ reason: 'access' });
  }
  expect(await gm.send(damage)).toMatchObject({ reason: 'stale' });
  ack(await gm.send(last));
  // The quick undo steps back to the edit before it.
  expect(gm.view.undo?.id).toBe(first.id);
  expect(token(player, id).health).toEqual(health);
  expect(token(player, id).healthRevision).toBeGreaterThan(2);
  expect(await gm.send(last)).toMatchObject({ reason: 'stale' });
  for (const revision of [1, 2]) expect(await player.send({ ...damage, revision })).toMatchObject({ reason: 'stale' });
});

it('takes back an old edit of the GM across a player move and a roll without touching either', async () => {
  const { gm, player, id } = await seated();
  const guard = ack(await gm.send({ ...mob, hidden: true })).id!;
  const add = undo(gm);
  ack(await player.send({ type: 'move', id, turn: null, from, at }));
  // What the player did alone is not offered to the quick undo.
  expect(gm.view.undo?.id).toBe(add.id);
  ack(await gm.send(add));
  expect(token(gm, id)).toMatchObject(at);
  expect(token(gm, guard)).toBeUndefined();
  ack(await gm.send({ type: 'turn', id }));
  const start = undo(gm);
  ack(await gm.send({ type: 'roll', visibility: 'gm', roll: { kind: 'physical', total: 17 } }));
  expect(gm.view.undo?.id).toBe(start.id);
  ack(await gm.send(start));
  expect(gm.view.turn).toBeNull();
  expect(gm.view.rolls?.at(-1)?.total).toBe(17);
});

it('restores a hidden mob during combat without sending even a redundant frame to players or TV', async () => {
  const { gm, player, tv, id } = await seated();
  ack(await gm.send({ type: 'turn', id }));
  const counts = [player.traffic.length, tv.traffic.length];
  const secret = { name: 'Скрытый дозор', note: 'Под мостом', portrait: 'data:image/jpeg;base64,/9j/YWJj' };
  const hidden = ack(await gm.send({ ...mob, ...secret, hidden: true })).id!;
  const original = token(gm, hidden);
  ack(await gm.send({ type: 'remove', id: hidden }));
  expect(token(gm, hidden)).toBeUndefined();
  const ticket = undo(gm);
  ack(await gm.send(ticket));
  expect(token(gm, hidden)).toMatchObject(original);
  expect(await gm.send({
    type: 'health', id: hidden, revision: original.healthRevision ?? 0, change: { kind: 'damage', amount: 1 },
  })).toMatchObject({ reason: 'stale' });
  expect(gm.view.preview).toEqual(tv.view);
  expect([player.traffic.length, tv.traffic.length]).toEqual(counts);
  for (const client of [player, tv]) {
    const traffic = JSON.stringify(client.traffic);
    for (const value of [hidden, ...Object.values(secret), original.portrait!, ticket.id]) expect(traffic).not.toContain(value);
  }
});

it('retires old decisions and scene revisions when a deleted private scene returns', async () => {
  const { gm, player, tv, id } = await seated();
  const counts = [player.traffic.length, tv.traffic.length];
  const context = ack(await gm.send({ type: 'createScene', name: 'Подземелье', music: null })).id!;
  const guard = ack(await gm.send({ ...monsterDetails('guard')!.mob, type: 'add', hidden: false, at: mob.at })).id!;
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  ack(await gm.send({ type: 'turn', id }));
  const initiativeRevision = gm.view.initiative!.revision;
  const areaRevision = gm.view.areaRevision!;
  const mapRevision = gm.view.mapRevision!;
  ack(await gm.send({
    type: 'move', id, from, at, turn: id, context, revision: token(gm, id).actions!.revision, initiativeRevision,
  }));
  const pending = gm.view.prompts![0]!;
  expect(pending).toMatchObject({ to: 'gm', kind: 'target', choices: [{ at: guard }, { pass: true }] });
  ack(await gm.send({ type: 'deleteScene', id: context }));
  expect(gm.view.locationId).not.toBe(context);
  ack(await gm.send(undo(gm)));
  expect(gm.view.locationId).toBe(context);
  expect(gm.view.mapRevision).toBeGreaterThan(mapRevision);
  const request = gm.view.prompts![0]!;
  expect(request.id).not.toBe(pending.id);
  expect(await gm.send({ type: 'answerPrompt', context, id: 'gm', prompt: pending.id, choice: 'choices', choices: [] }))
    .toMatchObject({ reason: 'stale' });
  expect(await gm.send({ type: 'area', context, revision: areaRevision, area: null })).toMatchObject({ reason: 'stale' });
  ack(await answer(gm, 'choices', { choices: [] }));
  expect(await gm.send({ type: 'advance', context, id, revision: initiativeRevision })).toMatchObject({ reason: 'stale' });
  expect(token(gm, id)).toMatchObject(at);
  expect([player.traffic.length, tv.traffic.length]).toEqual(counts);
});

it('restores combat, selected mobs, positions and spent resources in SQLite after undoing the end of combat', async () => {
  const path = database();
  const { app, gm, player, tv, id, heroKey } = await seated(path);
  const guard = ack(await gm.send({ ...mob, at: { x: 7, y: 6 } })).id!;
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  ack(await gm.send({ type: 'turn', id }));
  const initiativeRevision = gm.view.initiative!.revision;
  ack(await gm.send({ type: 'action', id: guard, revision: token(gm, guard).actions!.revision, initiativeRevision, change: { kind: 'reaction' } }));
  ack(await player.send({
    type: 'action', id, revision: token(player, id).actions!.revision, initiativeRevision, change: { kind: 'dash' },
  }));
  ack(await player.send({ type: 'move', id, turn: id, from, at }));
  const actor = token(player, id);
  expect(actor.movement!.spent).toBeGreaterThan(0);
  const initiative = gm.view.initiative!;
  const end: Command = {
    type: 'turn', id: null, revision: initiativeRevision, context: gm.view.locationId, remove: [guard, hidden.id],
  };
  ack(await gm.send(end));
  expect(gm.view.turn).toBeNull();
  expect(token(gm, guard)).toBeUndefined();
  expect(token(gm, hidden.id)).toBeUndefined();
  expect(token(player, id).actions).toBeUndefined();
  ack(await gm.send(undo(gm)));
  expect(await gm.send(end)).toMatchObject({ reason: 'stale' });
  await app.close();
  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: heroKey }));
  for (const table of [{ gm, player, tv }, restored]) {
    expect(table.gm.view.turn).toBe(id);
    expect(table.gm.view.initiative).toEqual({ ...initiative, revision: expect.any(Number) });
    expect(table.gm.view.initiative!.revision).toBeGreaterThan(initiativeRevision);
    expect(token(table.gm, guard)).toMatchObject({ x: 7, y: 6, actions: { reaction: true }, health: { current: 18 } });
    expect(token(table.gm, hidden.id)).toMatchObject(hidden);
    expect(token(table.player, id)).toMatchObject({ ...at, movement: actor.movement, actions: { action: 'dash' } });
    expect(token(table.player, id).actions!.revision).toBeGreaterThan(actor.actions!.revision);
    for (const client of [table.player, table.tv]) {
      expect(client.view.turn).toBe(id);
      expect(token(client, guard)).toMatchObject({ x: 7, y: 6 });
      expect(JSON.stringify(client.traffic)).not.toContain(hidden.id);
    }
  }
});

it('reopens a movement decision with a fresh request and restores movement and reaction together', async () => {
  const { gm, player, tv, id } = await seated();
  // PHB 2014 p. 195. C5 to D5 leaves the reach of the guard at B5.
  const guard = ack(await gm.send({ ...monsterDetails('guard')!.mob, type: 'add', hidden: false, at: mob.at })).id!;
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  ack(await gm.send({ type: 'turn', id }));
  ack(await player.send({
    type: 'move', id, from, at, turn: id,
    revision: token(player, id).actions!.revision, initiativeRevision: player.view.initiative!.revision,
  }));
  const before = gm.view.prompts![0]!;
  const resolve: Command = { type: 'answerPrompt', id: 'gm', prompt: before.id, choice: 'choices', choices: [guard], context: gm.view.locationId };
  ack(await gm.send(resolve));
  expect(token(player, id)).toMatchObject(at);
  expect(token(gm, guard).actions?.reaction).toBe(true);
  ack(await gm.send(undo(gm)));
  // Новый бой отменяет перемещение целиком, включая принятое решение об ударе вслед.
  expect(gm.view.prompts).toBeUndefined();
  expect(token(gm, guard).actions?.reaction).toBe(false);
  expect(token(player, id)).toMatchObject({ ...from, movement: { spent: 0 } });
  ack(await player.send({ type: 'move', id, from, at, turn: id, revision: token(player, id).actions!.revision,
    initiativeRevision: player.view.initiative!.revision }));
  const request = gm.view.prompts![0]!;
  expect(request.id).not.toBe(before.id);
  expect(request).toMatchObject({ to: before.to, kind: before.kind, choices: before.choices });
  // Игрок знает, что его шаг ждёт мастера, но не чьего удара. Телевизор не знает ничего.
  expect(player.view.pendingMove).toEqual({ request: request.id, id, at, cost: 5 });
  expect(JSON.stringify(tv.traffic)).not.toContain(request.id);
  expect(await gm.send(resolve)).toMatchObject({ reason: 'stale' });
  ack(await answer(gm, 'choices', { choices: [] }));
  expect(token(player, id)).toMatchObject(at);
  expect(token(gm, guard).actions?.reaction).toBe(false);
});

it('retires the original versions when undoing initial spell slots and an area', async () => {
  const { gm, player, tv, id } = await seated();
  const slots: Command = {
    type: 'slots', id, revision: 0, change: { kind: 'set', limits: [3, 1, 0, 0, 0, 0, 0, 0, 0] },
  };
  ack(await gm.send(slots));
  ack(await gm.send(undo(gm)));
  expect(token(player, id).slots?.levels).toEqual([]);
  expect(token(player, id).slots!.revision).toBeGreaterThan(1);
  expect(await player.send(slots)).toMatchObject({ reason: 'stale' });
  expect(JSON.stringify(tv.traffic)).not.toContain('"slots"');
  const area: Command = {
    type: 'area', revision: 0, context: gm.view.locationId,
    area: { kind: 'sphere', origin: at, size: 15, width: 5, angle: 0 },
  };
  ack(await gm.send(area));
  expect(tv.view.area).toEqual({ ...area.area, rows: expect.any(Array) });
  ack(await gm.send(undo(gm)));
  expect(tv.view.area).toBeUndefined();
  expect(gm.view.areaRevision).toBeGreaterThan(1);
  expect(await gm.send(area)).toMatchObject({ reason: 'stale' });
  expect(JSON.stringify(player.traffic)).not.toContain('"areaRevision"');
});

it('undoes an entry made before a restart of the server', async () => {
  const path = database();
  const { app, gm } = await setup(path);
  const guard = ack(await gm.send(mob)).id!;
  const add = undo(gm);
  await app.close();
  const restored = await setup(path);
  expect(restored.gm.view.undo?.id).toBe(add.id);
  ack(await restored.gm.send(add));
  expect(token(restored.gm, guard)).toBeUndefined();
});

it('never restores a revoked player key after transfer or removal, even through later GM undos', async () => {
  const { app, gm, player, id, heroKey } = await seated();
  ack(await gm.send({ type: 'turn', id }));
  const start = undo(gm);
  const phone = await connect(app);
  const replacement = ack(await phone.send({ type: 'returnHero', code: gm.view.invite!.slice(-4), nickname: 'Лия' })).key!;
  expect(player.traffic.at(-1)).toMatchObject({ reason: 'taken' });
  expect(gm.view.undo?.id).toBe(start.id);
  ack(await gm.send({ type: 'advance', id, revision: gm.view.initiative!.revision }));
  ack(await gm.send(undo(gm)));
  const reconnect = await connect(app);
  expect(await reconnect.send({ type: 'login', key: heroKey })).toMatchObject({ reason: 'taken' });
  ack(await reconnect.send({ type: 'login', key: replacement }));
  expect(reconnect.view.self).toBe(id);

  ack(await gm.send({ type: 'turn', id: null }));
  ack(await gm.send({ type: 'remove', id }));
  // The hero can come back, the key to the seat cannot.
  ack(await gm.send(undo(gm)));
  expect(token(gm, id)).toMatchObject({ name: 'Лия' });
  expect(gm.view.gmHeroes).toContain(id);
  for (const key of [heroKey, replacement]) {
    const guest = await connect(app);
    expect(await guest.send({ type: 'login', key })).toMatchObject({ reason: 'login' });
    expect(guest.traffic).toHaveLength(1);
  }
});
