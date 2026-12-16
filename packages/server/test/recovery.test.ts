import { expect, it, vi } from 'vitest';
import { colors, recoveryLifetime } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

async function recover(phone: Awaited<ReturnType<typeof connect>>) {
  const response = ack(await phone.send({ type: 'recover' }));
  expect(response).toEqual({ type: 'ack', pin: expect.stringMatching(/^\d{6}$/) });
  return response.pin!;
}

const appearance = { name: 'Лия', speed: 30, color: colors[0] };

it('gives an unauthenticated phone only its recovery pin while invitations are closed', async () => {
  const { app, gm, tv, code } = await setup();
  const player = await connect(app);
  await player.send({ type: 'join', code, ...appearance });
  await gm.send({ type: 'invite', open: false });
  const phone = await connect(app);
  const counts = [gm, tv, player].map(client => client.traffic.length);
  const pin = await recover(phone);
  expect([gm, tv, player].map(client => client.traffic.length)).toEqual(counts);
  expect(await phone.send({ type: 'join', code, ...appearance })).toEqual({ type: 'reject', reason: 'code' });
  await gm.send({ type: 'turn', id: player.view.self! });
  expect(phone.traffic).toEqual([{ type: 'ack', pin }, { type: 'reject', reason: 'code' }]);
  expect(phone.traffic.some(message => message.type === 'view' || message.type === 'image')).toBe(false);
});

it('rotates, cancels and disconnects recovery pins without granting access', async () => {
  const { app, gm, code } = await setup();
  const player = await connect(app);
  await player.send({ type: 'join', code, ...appearance });
  const id = player.view.self!;
  const phone = await connect(app);
  const first = await recover(phone);
  const second = await recover(phone);
  expect(second).not.toBe(first);
  expect(await gm.send({ type: 'transfer', id, pin: first })).toEqual({ type: 'reject', reason: 'pin' });
  expect(await phone.send({ type: 'cancelRecovery' })).toEqual({ type: 'ack' });
  expect(await gm.send({ type: 'transfer', id, pin: second })).toEqual({ type: 'reject', reason: 'pin' });
  const third = await recover(phone);
  await phone.close();
  expect(await gm.send({ type: 'transfer', id, pin: third })).toEqual({ type: 'reject', reason: 'pin' });
  expect(player.traffic.filter(message => message.type === 'reject')).toEqual([]);
});

it('allows only the GM to transfer an existing hero and keeps rejected requests from consuming the pin', async () => {
  const { app, gm, tv, code } = await setup();
  const player = await connect(app);
  await player.send({ type: 'join', code, ...appearance });
  const id = player.view.self!;
  const phone = await connect(app);
  const pin = await recover(phone);
  for (const sender of [phone, player, tv]) {
    expect(await sender.send({ type: 'transfer', id, pin })).toEqual({ type: 'reject', reason: 'access' });
  }
  const mob = gm.view.tokens.find(token => token.kind === 'mob')!;
  for (const target of [mob.id, '00000000-0000-4000-8000-000000000000']) {
    expect(await gm.send({ type: 'transfer', id: target, pin })).toEqual({ type: 'reject', reason: 'access' });
  }
  const wrongPin = pin === '000000' ? '000001' : '000000';
  expect(await gm.send({ type: 'transfer', id, pin: wrongPin })).toEqual({ type: 'reject', reason: 'pin' });
  expect(await gm.send({ type: 'transfer', id, pin })).toEqual({ type: 'ack' });
  expect(phone.view.self).toBe(id);
});

it('transfers the same hero and turn budget once, revoking every old session and key', async () => {
  const { app, gm, tv, code } = await setup();
  const player = await connect(app);
  const original = ack(await player.send({ type: 'join', code, ...appearance }));
  const id = original.id!;
  const oldTab = await connect(app);
  await oldTab.send({ type: 'login', key: original.key! });
  await gm.send({ type: 'turn', id });
  await player.send({ type: 'move', id, turn: id, from: { x: 2, y: 4 }, at: { x: 4, y: 4 } });
  const before = player.view;
  expect(before.tokens.find(token => token.id === id)?.movement).toEqual({ speed: 30, spent: 10 });
  const phone = await connect(app);
  const pin = await recover(phone);
  const index = phone.traffic.length;
  expect(await gm.send({ type: 'transfer', id, pin })).toEqual({ type: 'ack' });
  const replacement = ack(phone.traffic[index]!);
  expect(replacement).toEqual({ type: 'ack', id, key: expect.stringMatching(/^[a-f0-9]{48}$/) });
  expect(replacement.key).not.toBe(original.key);
  expect(phone.traffic.slice(index + 1).some(message => message.type === 'view')).toBe(true);
  expect(phone.view).toEqual(before);
  for (const old of [player, oldTab]) {
    expect(old.traffic.at(-1)).toEqual({ type: 'reject', reason: 'login' });
    expect(await old.send({ type: 'move', id, turn: id, from: { x: 4, y: 4 }, at: { x: 5, y: 4 } }))
      .toMatchObject({ type: 'reject' });
  }
  expect(await gm.send({ type: 'transfer', id, pin })).toEqual({ type: 'reject', reason: 'pin' });
  const unauthenticated = await connect(app);
  expect(await unauthenticated.send({ type: 'login', key: original.key! })).toEqual({ type: 'reject', reason: 'login' });
  const newTab = await connect(app);
  expect(await newTab.send({ type: 'login', key: replacement.key! })).toEqual({ type: 'ack' });
  expect(newTab.view).toEqual(before);
  const privateToken = gm.view.tokens.find(token => token.hidden)!;
  for (const client of [phone, newTab, tv]) {
    const views = client.traffic.filter(message => message.type === 'view');
    const data = JSON.stringify(views);
    expect(data).not.toContain(privateToken.id);
    expect(data).not.toContain('"stats"');
    expect(data).not.toContain('"scores"');
    expect(data).not.toContain(original.key!);
    expect(data).not.toContain(replacement.key!);
    expect(data).not.toContain('"pin"');
  }
  expect(await phone.send({ type: 'move', id, turn: id, from: { x: 4, y: 4 }, at: { x: 5, y: 4 } }))
    .toEqual({ type: 'ack' });
  expect(phone.view.tokens.find(token => token.id === id)?.movement).toEqual({ speed: 30, spent: 15 });
});

it('persists the replacement key and original combat state across a database restart', async () => {
  const path = database();
  const first = await setup(path);
  const player = await connect(first.app);
  const original = ack(await player.send({ type: 'join', code: first.code, ...appearance }));
  const id = original.id!;
  await first.gm.send({ type: 'turn', id });
  const participants = first.gm.view.initiative!.order.length;
  for (let i = 0; i < participants; i++) {
    expect(await first.gm.send({
      type: 'advance', id: first.gm.view.turn!, revision: first.gm.view.initiative!.revision,
    })).toEqual({ type: 'ack' });
  }
  expect(player.view.initiative?.round).toBe(2);
  await player.send({ type: 'move', id, turn: id, from: { x: 2, y: 4 }, at: { x: 4, y: 4 } });
  const before = player.view;
  const phone = await connect(first.app);
  const pin = await recover(phone);
  const index = phone.traffic.length;
  await first.gm.send({ type: 'transfer', id, pin });
  const replacement = ack(phone.traffic[index]!);
  expect(replacement.key).toEqual(expect.any(String));
  await first.app.close();

  const restored = await setup(path);
  const oldPhone = await connect(restored.app);
  expect(await oldPhone.send({ type: 'login', key: original.key! })).toEqual({ type: 'reject', reason: 'login' });
  expect(oldPhone.traffic.some(message => message.type === 'view')).toBe(false);
  const currentPhone = await connect(restored.app);
  expect(await currentPhone.send({ type: 'login', key: replacement.key! })).toEqual({ type: 'ack' });
  expect(currentPhone.view).toEqual(before);
  expect(await restored.gm.send({ type: 'transfer', id, pin })).toEqual({ type: 'reject', reason: 'pin' });
});

it('rejects expired codes and voids a ticket when its guest logs in by another route', async () => {
  const { app, gm, player, code } = await setup();
  const { id } = ack(await player.send({ type: 'join', code, ...appearance }));
  const target = await connect(app);
  const pin = await recover(target);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + recoveryLifetime);
  try {
    expect(await gm.send({ type: 'transfer', id: id!, pin })).toEqual({ type: 'reject', reason: 'pin' });
  } finally {
    clock.mockRestore();
  }
  const fresh = await recover(target);
  ack(await target.send({ type: 'join', code, ...appearance, name: 'Арно' }));
  expect(await gm.send({ type: 'transfer', id: id!, pin: fresh })).toEqual({ type: 'reject', reason: 'pin' });
  expect(target.view.self).not.toBe(id);
  expect(player.view.self).toBe(id);
});

it('allows a hero to start with the GM, move and take a seat on a phone without reopening the room', async () => {
  const { app, gm, player, tv, code } = await setup();
  const create = { ...appearance, type: 'addHero', at: { x: 0, y: 0 } } as const;
  ack(await player.send({ type: 'join', code, ...appearance, name: 'Кай' }));
  for (const seat of [player, tv]) expect(await seat.send(create)).toMatchObject({ reason: 'access' });
  ack(await gm.send({ type: 'invite', open: false }));
  ack(await gm.send({ type: 'turn', id: player.view.self! }));
  const id = ack(await gm.send(create)).id!;
  expect(await gm.send(create)).toMatchObject({ reason: 'occupied' });
  expect(gm.view.gmHeroes).toEqual([id]);
  expect(tv.view.gmHeroes).toBeUndefined();
  expect(player.view.gmHeroes).toBeUndefined();
  expect(tv.view.initiative?.order.at(-1)).toBe(id);
  ack(await gm.send({ type: 'turn', id }));
  ack(await gm.send({ type: 'move', id, turn: id, from: create.at, at: { x: 1, y: 0 } }));
  const phone = await connect(app);
  ack(await gm.send({ type: 'transfer', id, pin: await recover(phone) }));
  expect(gm.view.gmHeroes).toEqual([]);
  expect(phone.view.self).toBe(id);
  expect(phone.view.turn).toBe(id);
  expect(phone.view.tokens.at(-1)).toMatchObject({ kind: 'hero', x: 1, y: 0, movement: { speed: 30, spent: 5 } });
  expect(tv.view.invite).toBeUndefined();
});
