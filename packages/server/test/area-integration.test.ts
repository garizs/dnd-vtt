import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { cols, rows, colors, type Area } from '@vtt/shared/table/protocol.ts';

const sphere: Area = { kind: 'sphere', origin: { x: 13, y: 4 }, size: 20, width: 5, angle: 0 };
const line: Area = { kind: 'line', origin: { x: cols, y: rows }, size: 60, width: 5, angle: 210 };
const show = (context: string, area: Area | null = sphere, revision = 0) =>
  ({ type: 'area', area, context, revision } as const);
const join = (code: string) => ({ type: 'join', code, name: 'Яра', color: colors[0], speed: 30 } as const);
const rejected = (reason: string) => ({ type: 'reject', reason });

it('restricts publishing to the GM and validates the crossing, dimensions and angle on the server', async () => {
  const { gm, tv, player, code } = await setup();
  ack(await player.send(join(code)));
  const id = gm.view.locationId!;
  expect(await player.send(show(id))).toEqual(rejected('access'));
  expect(await tv.send(show(id))).toEqual(rejected('access'));
  expect(await gm.send({ type: 'area', area: sphere, revision: 0 })).toEqual(rejected('sceneChanged'));
  for (const patch of [
    { origin: { x: -1, y: 0 } }, { origin: { x: 0, y: 2.5 } },
    { origin: { x: cols + 1, y: rows } }, { origin: { x: cols, y: rows + 1 } },
    { width: 0 }, { size: -1 }, { size: 1000 }, { angle: -1 }, { angle: 360 },
  ]) expect(await gm.send(show(id, { ...line, ...patch }))).toEqual(rejected('invalid'));
  expect(gm.view.areaRevision).toBe(0);
  ack(await gm.send(show(id, line)));
  expect(await gm.send(show(id, sphere))).toEqual(rejected('stale'));
  expect(await gm.send(show(id, null))).toEqual(rejected('stale'));
  expect(gm.view.area).toEqual(line);
  ack(await gm.send(show(id, null, 1)));
  expect(gm.view.areaRevision).toBe(2);
  expect(await gm.send(show(id, sphere))).toEqual(rejected('stale'));
  expect(tv.view.area).toBeUndefined();
});

it('publishes only the shape, strips extra fields and keeps preparation behind the curtain on reconnect', async () => {
  const { gm, tv, player, code, app } = await setup();
  const key = ack(await player.send(join(code))).key!;
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const id = gm.view.locationId!;
  const withTargets = { ...sphere, targets: [hidden.id], note: hidden.name, origin: { ...sphere.origin, token: hidden.id } };
  ack(await gm.send(show(id, withTargets)));
  for (const client of [tv, player]) {
    expect(client.view.area).toEqual({ ...sphere, rows: expect.any(Array) });
    expect(client.view).not.toHaveProperty('areaRevision');
    expect(JSON.stringify(client.traffic)).not.toContain(hidden.id);
    expect(JSON.stringify(client.traffic)).not.toContain(hidden.name);
  }
  ack(await gm.send({ type: 'curtain', closed: true }));
  const before = [tv.traffic.length, player.traffic.length];
  ack(await gm.send(show(id, line, 1)));
  expect(gm.view.preview?.area).toEqual({ ...line, rows: expect.any(Array) });
  expect(gm.view.preview).not.toHaveProperty('areaRevision');
  expect([tv.traffic.length, player.traffic.length]).toEqual(before);
  const again = await connect(app);
  ack(await again.send({ type: 'login', key }));
  for (const client of [tv, player, again]) expect(client.view).not.toHaveProperty('area');
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(again.view.area).toEqual({ ...line, rows: expect.any(Array) });
  ack(await gm.send({ type: 'present', caption: 'Портрет', image: 'data:image/jpeg;base64,/9j/AA==' }));
  for (const client of [tv, player, again]) expect(client.view).not.toHaveProperty('area');
  expect(await gm.send(show(id, null, 2))).toEqual(rejected('paused'));
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  expect(tv.view.area).toEqual({ ...line, rows: expect.any(Array) });
});

it('takes the shown area away when the fight ends, and gives it back with the fight', async () => {
  const { gm, tv, player, code } = await setup();
  const hero = ack(await player.send(join(code))).id!, context = gm.view.locationId!;
  ack(await gm.send({ type: 'turn', id: hero }));
  ack(await gm.send(show(context)));
  ack(await gm.send({ type: 'turn', id: null }));
  for (const { view } of [gm, tv, player]) expect(view.area).toBeUndefined();
  // A template prepared before the end is late.
  expect(await gm.send(show(context, line, 1))).toEqual(rejected('stale'));
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(gm.view).toMatchObject({ area: sphere, turn: hero });
  expect(tv.view.area).toEqual({ ...sphere, rows: expect.any(Array) });
});

it('restores an independent template and revision per scene without mutating the encounter', async () => {
  const path = database();
  const { gm, tv, app, player, code } = await setup(path);
  const hero = ack(await player.send(join(code))).id!;
  const first = gm.view.locationId!;
  ack(await gm.send({ type: 'turn', id: hero }));
  const { initiative, tokens } = gm.view;
  ack(await gm.send(show(first)));
  const before = tv.traffic.length;
  const second = ack(await gm.send({ type: 'createScene', name: 'Арена', music: null })).id!;
  expect(gm.view.area).toBeUndefined();
  expect(await gm.send(show(first, null, 1))).toEqual(rejected('sceneChanged'));
  ack(await gm.send(show(second, line)));
  expect(gm.view.preview?.area).toEqual({ ...line, rows: expect.any(Array) });
  expect(tv.traffic).toHaveLength(before);
  expect(player.view.area).toEqual({ ...sphere, rows: expect.any(Array) });
  await app.close();
  const restarted = await setup(path);
  expect(restarted.tv.view.area).toEqual({ ...sphere, rows: expect.any(Array) });
  expect(restarted.gm.view.area).toEqual(line);
  ack(await restarted.gm.send({ type: 'showScene', id: second }));
  expect(restarted.tv.view.area).toEqual({ ...line, rows: expect.any(Array) });
  ack(await restarted.gm.send({ type: 'showScene', id: first }));
  expect(restarted.gm.view).toMatchObject({ area: sphere, areaRevision: 1, turn: hero, initiative, tokens });
  ack(await restarted.gm.send(show(first, null, 1)));
  expect(restarted.gm.view).toMatchObject({ turn: hero, initiative, tokens });
  expect(restarted.tv.view).not.toHaveProperty('area');
});
