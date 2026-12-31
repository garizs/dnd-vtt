import { expect, it } from 'vitest';
import { colors } from '@vtt/shared/table/protocol.ts';
import { ack as accepted, connect, database, mapClosed, setup } from './table-fixture.ts';

const spawn = { x: 2, y: 4 };
const hero = { speed: 30, name: 'Лия', color: colors[0] };
const secret = {
  type: 'add', speed: 20, name: 'Сюрприз', color: colors[1], hp: 4321, ac: 123, hidden: true,
  note: 'Тайное имя', at: { x: 0, y: 1 }, portrait: 'data:image/jpeg;base64,/9j/YWJj',
} as const;

it('filters the entire traffic, including images, and keeps GM-only fields private on reveal', async () => {
  const { gm, tv, player, key, code } = await setup();
  await gm.send(secret);
  const token = gm.view.tokens.at(-1)!;
  await player.send({ type: 'join', ...hero, code });
  const id = player.view.self!;
  expect(await player.send({ type: 'move', from: spawn, turn: null, id, at: secret.at })).toMatchObject({ type: 'ack' });
  expect(await gm.send({ type: 'hide', id: token.id, hidden: false })).toMatchObject({ reason: 'occupied' });
  for (const seat of [tv, player]) {
    for (const info of [key, token.id, secret.name, secret.note, secret.portrait, token.portrait!, 'Вожак']) {
      expect(JSON.stringify(seat.traffic)).not.toContain(info);
    }
  }
  await gm.send({ type: 'move', from: secret.at, turn: null, id: token.id, at: { x: 9, y: 6 } });
  await gm.send({ type: 'hide', id: token.id, hidden: false });
  await gm.send({ type: 'turn', id: token.id });
  for (const seat of [tv, player]) {
    expect(seat.view.turn).toBe(token.id);
    expect(seat.view.tokens.at(-2)).toMatchObject({ name: secret.name, portrait: token.portrait });
    expect(seat.traffic.filter(m => m.type === 'image')).toHaveLength(1);
    expect(JSON.stringify(seat.traffic)).not.toMatch(/"stats":|"hp"|"ac"|Тайное имя/);
  }
  await gm.send({ type: 'hide', id: token.id, hidden: true });
  expect(gm.view.turn).toBe(token.id);
  for (const seat of [tv, player]) expect(seat.view).toMatchObject({ turn: null, masterTurn: true });
  expect(tv.view.initiative?.order).not.toContain(token.id);
  expect(JSON.stringify(player.view)).not.toContain(token.id);
});

it('authorizes the seat, checks bounds, takes the QR off the TV and revokes removed heroes', async () => {
  const { gm, tv, player, code, app } = await setup();
  const guest = await connect(app);
  expect(await guest.send(secret)).toMatchObject({ reason: 'access' });
  expect(await guest.send({ type: 'join', ...hero, code: code === '0000' ? '1111' : '0000' })).toMatchObject({ reason: 'code' });
  const ack = await player.send({ type: 'join', ...hero, code });
  if (ack.type !== 'ack') throw Error();
  const id = player.view.self!;
  const other = gm.view.tokens[0]!.id;
  const at = { x: 7, y: 3 };
  for (const cmd of [
    secret, { type: 'qr', show: false }, { type: 'turn', id }, { type: 'remove', id },
    { type: 'edit', id: other, ...hero }, { type: 'move', from: spawn, turn: null, id: other, at }, { type: 'map', image: null },
  ] as const) expect(await player.send(cmd)).toMatchObject({ reason: 'access' });
  expect(await player.send({ type: 'move', from: spawn, turn: null, id, at: { ...at, x: 16 } })).toMatchObject({ reason: 'invalid' });
  expect(await tv.send({ type: 'move', from: spawn, turn: null, id, at })).toMatchObject({ reason: 'access' });
  await gm.send({ type: 'turn', id: other });
  expect(await player.send({ type: 'move', from: spawn, turn: null, id, at })).toMatchObject({ reason: 'access' });
  await gm.send({ type: 'turn', id });
  expect(await player.send({ type: 'move', from: spawn, turn: id, id, at })).toMatchObject({ type: 'ack' });
  expect(tv.view.tokens.at(-1)).toMatchObject(at);
  await gm.send({ type: 'qr', show: false });
  expect(tv.view.invite).toBeUndefined();
  // Without the QR on the TV the code is the same.
  expect(await guest.send({ type: 'join', ...hero, name: 'Гость', code })).toMatchObject({ type: 'ack' });
  await gm.send({ type: 'remove', id });
  expect(player.traffic.at(-1)).toEqual({ type: 'reject', reason: 'login' });
  expect(await (await connect(app)).send({ type: 'login', key: ack.key! })).toMatchObject({ reason: 'login' });
});

it('restores the player, image and position after restarting with the same launch keys', async () => {
  const path = database();
  const first = await setup(path);
  const ack = await first.player.send({ type: 'join', ...hero, code: first.code, portrait: secret.portrait });
  if (ack.type !== 'ack') throw Error();
  await first.gm.send({ type: 'turn', id: ack.id! });
  await first.player.send({ type: 'move', from: spawn, turn: ack.id!, id: ack.id!, at: { x: 8, y: 2 } });
  await first.app.close();
  const second = await setup(path);
  expect(second.key).toBe(first.key);
  await second.player.send({ type: 'login', key: ack.key! });
  expect(second.player.view.self).toBe(ack.id);
  expect(second.player.view.tokens.at(-1)).toMatchObject({ name: hero.name, movement: { speed: 30, spent: 30 }, x: 8, y: 2 });
  expect(second.player.traffic.some(m => m.type === 'image' && m.data === secret.portrait)).toBe(true);
  await second.app.close();
});

it('charges split moves on the server, rejects stale or over-budget moves and resets on the next turn', async () => {
  const { gm, player, code, tv } = await setup();
  await player.send({ type: 'join', code, ...hero, speed: 15 });
  const id = player.view.self!;
  const me = () => player.view.tokens.find(t => t.id === id)!;
  const first = { type: 'move', turn: id, id, from: spawn, at: { x: 4, y: 2 } } as const;
  await gm.send({ type: 'turn', id });
  expect(await player.send(first)).toMatchObject({ type: 'ack' });
  expect(me().movement).toEqual({ speed: 15, spent: 10 });
  expect(await player.send(first)).toMatchObject({ reason: 'stale' });
  const far = { ...first, from: first.at, at: { x: 6, y: 2 } };
  expect(await player.send(far)).toMatchObject({ reason: 'range' });
  expect(await player.send({ ...far, override: true })).toMatchObject({ reason: 'access' });
  expect(await player.send({ type: 'edit', ...hero, id, speed: 99 })).toMatchObject({ reason: 'access' });
  expect(await gm.send({ ...far, at: { x: 5, y: 2 } })).toMatchObject({ type: 'ack' });
  expect(me().movement!.spent).toBe(15);
  expect(await player.send({ ...far, from: { x: 5, y: 2 } })).toMatchObject({ reason: 'range' });
  expect(JSON.stringify(tv.traffic)).not.toContain('movement');
  await gm.send({ type: 'turn', id });
  expect(me().movement!.spent).toBe(0);
  await gm.send({ type: 'turn', id: null });
  expect(await player.send({ ...far, from: { x: 5, y: 2 }, turn: null, at: { x: 15, y: 0 } })).toMatchObject({ type: 'ack' });
  expect(me().movement!.spent).toBe(0);
});

it('starts a group with one portrait and independent budgets, requiring an explicit GM override', async () => {
  const { gm, tv, player, code } = await setup();
  await player.send({ type: 'join', code, ...hero });
  const result = await gm.send({ ...secret, hidden: false, count: 3, start: true, speed: 5 });
  if (result.type !== 'ack') throw Error();
  const group = gm.view.tokens.slice(-3);
  expect(group.map(t => t.name)).toEqual(['Сюрприз 1', 'Сюрприз 2', 'Сюрприз 3']);
  expect(new Set(group.map(t => [t.x, t.y].join()))).toHaveLength(3);
  expect(tv.traffic.filter(m => m.type === 'image')).toHaveLength(1);
  expect(player.view.turn).toBe(result.id);
  expect(player.view.tokens.slice(-3).every(t => !t.movement && !t.stats)).toBe(true);
  const far = { type: 'move', id: result.id!, turn: result.id!, from: secret.at, at: { x: 6, y: 4 } } as const;
  expect(await gm.send(far)).toMatchObject({ reason: 'range' });
  expect(await gm.send({ ...far, override: true })).toMatchObject({ type: 'ack' });
  // Мастер перенёс фигуру сам: клетка новая, её собственный ход цел.
  expect(gm.view.tokens.at(-3)).toMatchObject({ ...far.at, movement: { spent: 0 } });
  expect(gm.view.tokens.at(-2)!.movement!.spent).toBe(0);
});

it('checks advance permissions, hides private scores, preserves the active budget and rejects duplicate advances', async () => {
  const { gm, tv, player, code, app } = await setup();
  const other = await connect(app);
  await player.send({ type: 'join', code, ...hero });
  await other.send({ type: 'join', code, ...hero, name: 'Шип' });
  const id = player.view.self!, otherId = other.view.self!;
  const [guard, wolf, hidden] = gm.view.tokens.map(t => t.id) as [string, string, string];
  await gm.send({ type: 'turn', id });
  const revision = gm.view.initiative!.revision;
  const visible = [id, wolf, otherId, guard], order = [...visible, hidden];
  const edit = { type: 'initiative', order, scores: { [wolf]: 14, [id]: 18 }, revision } as const;
  expect(await player.send(edit)).toMatchObject({ reason: 'access' });
  expect(await gm.send({ ...edit, order: [id, hidden, otherId, guard] })).toMatchObject({ reason: 'invalid' });
  expect(await gm.send({ ...edit, scores: { [gm.view.locationId!]: 7 } })).toMatchObject({ reason: 'invalid' });
  await player.send({ type: 'move', from: spawn, turn: id, id, at: { x: 4, y: 4 } });
  expect(await gm.send(edit)).toMatchObject({ type: 'ack' });
  expect(gm.view.initiative).toMatchObject({ scores: edit.scores, order });
  expect(player.view.tokens.find(t => t.id === id)?.movement?.spent).toBe(10);
  for (const client of [player, other, tv]) {
    expect(client.view.initiative!.order).toEqual(visible);
    expect(JSON.stringify(client.traffic)).not.toContain(hidden);
    expect(JSON.stringify(client.traffic)).not.toContain('"scores"');
  }
  expect(await gm.send(edit)).toMatchObject({ reason: 'stale' });
  const advance = { type: 'advance', id, revision: player.view.initiative!.revision } as const;
  expect(await tv.send(advance)).toMatchObject({ reason: 'access' });
  expect(await other.send(advance)).toMatchObject({ reason: 'access' });
  expect(await other.send({ ...advance, id: otherId })).toMatchObject({ reason: 'stale' });
  expect(await player.send(advance)).toMatchObject({ type: 'ack' });
  expect(gm.view.turn).toBe(wolf);
  expect(await gm.send(advance)).toMatchObject({ reason: 'stale' });
  await gm.send({ type: 'hide', id: wolf, hidden: true });
  expect(gm.view.turn).toBe(wolf);
  expect(tv.view).toMatchObject({ turn: null, masterTurn: true });
  const pass = () => gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision });
  await pass();
  expect(tv.view.turn).toBe(otherId);
  expect(tv.view.masterTurn).toBeUndefined();
  expect(gm.view.initiative!.scores).toEqual(edit.scores);
  await gm.send({ type: 'remove', id: otherId });
  expect(tv.view.turn).toBe(guard);
  await pass();
  expect(gm.view.turn).toBe(hidden);
  await pass();
  expect(player.view.turn).toBe(id);
  expect(player.view.initiative!.round).toBe(2);
  expect(player.view.tokens.find(t => t.id === id)?.movement?.spent).toBe(0);
  await gm.send({ type: 'hide', id: wolf, hidden: false });
  expect(tv.view.initiative!.order).toEqual([id, wolf, guard]);
  await gm.send({ type: 'turn', id: null });
  expect(player.view.initiative).toBeUndefined();
});

it('keeps a hidden reinforcement out of the traffic and appends it only on reveal', async () => {
  const { gm, tv, player, code } = await setup();
  accepted(await player.send({ type: 'join', code, ...hero }));
  await gm.send({ type: 'turn', id: gm.view.tokens[0]!.id });
  const previous = tv.traffic.length;
  const revision = gm.view.initiative!.revision;
  await gm.send(secret);
  expect(tv.traffic).toHaveLength(previous);
  const reinforcement = gm.view.tokens.at(-1)!;
  await gm.send({ type: 'hide', id: reinforcement.id, hidden: false });
  expect(tv.view.initiative!.order.at(-1)).toBe(reinforcement.id);
  expect(gm.view.initiative!.revision).toBeGreaterThan(revision);
});

it('pauses on a public handout, saves it, and restores the exact prior combat on return', async () => {
  const path = database();
  const { gm, tv, player, code, app } = await setup(path);
  const ack = await player.send({ type: 'join', code, ...hero });
  if (ack.type !== 'ack') throw Error();
  const id = ack.id!;
  await gm.send({ type: 'turn', id });
  await player.send({ type: 'move', id, turn: id, from: spawn, at: { x: 3, y: 4 } });
  const before = player.view;
  const show = { type: 'present', image: secret.portrait, caption: 'Знакомый путник' } as const;
  expect(await player.send(show)).toMatchObject({ reason: 'access' });
  expect(await tv.send(show)).toMatchObject({ reason: 'access' });
  expect(await gm.send(show)).toMatchObject({ type: 'ack' });
  expect(tv.view.presentation?.caption).toBe(show.caption);
  expect(tv.view.tokens).toEqual([]);
  expect(tv.view.initiative).toBeUndefined();
  expect(player.view.paused).toBe(true);
  expect(JSON.stringify(player.traffic)).not.toContain(show.caption);
  expect(JSON.stringify(player.traffic)).not.toContain(show.image);
  expect(await player.send({ type: 'advance', id, revision: before.initiative!.revision })).toMatchObject({ reason: 'paused' });
  expect(await gm.send({ type: 'turn', id: null })).toMatchObject({ reason: 'paused' });
  expect(await player.send({ type: 'move', id, turn: id, from: { x: 3, y: 4 }, at: spawn })).toMatchObject({ reason: 'paused' });
  await app.close();
  const restored = await setup(path);
  await restored.player.send({ type: 'login', key: ack.key! });
  expect(restored.tv.view).toEqual(tv.view);
  expect(restored.tv.traffic).toContainEqual({ type: 'image', hash: tv.view.presentation!.image, data: show.image });
  expect(JSON.stringify(restored.tv.traffic)).not.toContain(id);
  expect(restored.player.view.paused).toBe(true);
  await restored.gm.send({ type: 'present', image: null, caption: '' });
  expect(restored.player.view).toEqual(before);
  expect(restored.tv.view.turn).toBe(id);
  await restored.app.close();
});

it('keeps all preparation off the wire until the GM opens the public preview', async () => {
  const { gm, tv, app, player, code } = await setup();
  const { id, key } = accepted(await player.send({ type: 'join', code, ...hero }));
  const pause = { type: 'curtain', closed: true } as const;
  expect(await tv.send(pause)).toMatchObject({ reason: 'access' });
  expect(await player.send(pause)).toMatchObject({ reason: 'access' });
  accepted(await gm.send(pause));
  const blank = { curtain: true, paused: true, tokens: [], map: null, turn: null, invite: gm.view.invite,
    faces: [{ id, name: hero.name, color: hero.color, portrait: gm.view.tokens.find(t => t.id === id)!.portrait }] };
  expect(tv.view).toEqual(blank);
  mapClosed(player, { curtain: true });
  expect(await player.send({ type: 'move', id: id!, from: spawn, at: secret.at, turn: null })).toMatchObject({ reason: 'paused' });
  const counts = [tv.traffic.length, player.traffic.length];
  accepted(await gm.send({ type: 'map', image: secret.portrait }));
  accepted(await gm.send({ ...secret, hidden: false }));
  expect([tv.traffic.length, player.traffic.length]).toEqual(counts);
  // The clock by which the sheet counts its terms goes on with the fight. Whose turn it is does not go out.
  accepted(await gm.send({ type: 'turn', id: id! }));
  expect([tv.traffic.length, player.traffic.length]).toEqual([counts[0], counts[1]! + 1]);
  mapClosed(player, { curtain: true });
  const preview = gm.view.preview!;
  expect(preview.map).toBe(gm.view.map);
  expect(preview.tokens.at(-1)?.name).toBe(secret.name);
  expect(JSON.stringify(preview)).not.toMatch(/Вожак|Тайное имя|movement|stats|scores|displayKey/);
  const other = await connect(app);
  accepted(await other.send({ type: 'login', key: key! }));
  expect(other.view).toEqual(player.view);
  expect(other.traffic.some(m => m.type === 'image')).toBe(false);
  accepted(await gm.send({ type: 'curtain', closed: false }));
  expect(tv.view).toEqual(preview);
  expect(other.view).toEqual(player.view);
  expect(other.traffic.filter(m => m.type === 'image')).toHaveLength(1);
});

it('preserves the curtain across a restart and publishes only the handout before returning to the new map', async () => {
  const path = database();
  const { gm, app, player, code } = await setup(path);
  const { key } = accepted(await player.send({ type: 'join', ...hero, code }));
  accepted(await gm.send({ type: 'curtain', closed: true }));
  accepted(await gm.send({ type: 'map', image: secret.portrait }));
  const handout = { type: 'present', image: 'data:image/jpeg;base64,/9j/bWFw', caption: 'Письмо' } as const;
  accepted(await gm.send(handout));
  await app.close();
  const restored = await setup(path);
  accepted(await restored.player.send({ type: 'login', key: key! }));
  expect(restored.gm.view.curtain).toBe(true);
  expect(restored.gm.view.preview?.presentation?.caption).toBe(handout.caption);
  for (const client of [restored.tv, restored.player]) {
    expect(client.view.curtain).toBe(true);
    expect(client.traffic.some(m => m.type === 'image')).toBe(false);
  }
  accepted(await restored.gm.send({ type: 'curtain', closed: false }));
  expect(restored.tv.view).toEqual(restored.gm.view.preview);
  expect(restored.tv.view.presentation?.caption).toBe(handout.caption);
  expect(restored.player.view.paused).toBe(true);
  for (const client of [restored.tv, restored.player]) {
    expect(JSON.stringify(client.traffic)).not.toContain(secret.portrait);
  }
  accepted(await restored.gm.send({ type: 'present', image: null, caption: '' }));
  expect(restored.tv.view.map).toBe(restored.gm.view.map);
  expect(restored.player.view.map).toBe(restored.gm.view.map);
});
