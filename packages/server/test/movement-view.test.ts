import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { actionsOf, type ActionChange } from '@vtt/shared/table/actions.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type View } from '@vtt/shared/table/protocol.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const find = (view: View, id: string) => view.tokens.find(t => t.id === id)!;
function change(client: Client, id: string, change: ActionChange) {
  const { view } = client;
  return client.send({ type: 'action', id, change, context: view.locationId,
    revision: actionsOf(find(view, id)).revision, initiativeRevision: view.initiative?.revision ?? view.initiativeRevision! });
}
const join = (name: string, code: string) => ({ type: 'join', code, name, color: colors[1], speed: 30 } as const);
const fog = (gm: Client, mask: string | null) => ({
  type: 'fog' as const, context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask,
});

// PHB 2014 pp. 190–192, 290. Reducing the distance at a waypoint is
// illegal even when the destination is just as far away as the start.
it('rejects a closer voluntary step but does not reveal the source behind fog', async () => {
  const { app, player, tv, gm, code } = await setup();
  const id = ack(await player.send(join('Тори', code))).id!;
  const other = await connect(app);
  ack(await other.send(join('Лея', code)));
  const source = gm.view.tokens.find(t => t.name === 'Дозорный')!;
  const counts = [other.traffic.length, tv.traffic.length];
  const setupFear = { kind: 'conditions', conditions: {}, fearSource: source.id } as const;
  expect(await change(player, id, setupFear)).toMatchObject({ reason: 'access' });
  ack(await change(gm, id, setupFear));
  expect(find(player.view, id).fearSource).toBe(source.id);
  // Others see that the hero is frightened, but not of whom.
  expect([other.traffic.length, tv.traffic.length]).toEqual(counts.map(n => n + 1));
  for (const client of [other, tv]) {
    expect(find(client.view, id)).toMatchObject({ states: ['frightened'] });
    expect(find(client.view, id)).not.toHaveProperty('fearSource');
  }
  const me = find(player.view, id);
  const from = { x: me.x, y: me.y };
  const step = { x: me.x + 1, y: me.y };
  const walk = { type: 'move', id, from, turn: null, at: step } as const;
  expect(await player.send(walk)).toMatchObject({ reason: 'blocked' });
  expect(await player.send({ ...walk, waypoints: [step], at: { x: me.x, y: me.y - 1 } })).toMatchObject({ reason: 'blocked' });
  const mask = paintFog(fillFog(defaultGrid, false), defaultGrid, { kind: 'rect', radius: 0, points: [from, step] }, true);
  const before = player.traffic.length;
  ack(await gm.send(fog(gm, mask)));
  expect(find(player.view, id).fearSource).toBeUndefined();
  ack(await player.send(walk));
  expect(JSON.stringify(player.traffic.slice(before))).not.toContain(source.id);
  expect(find(gm.view, id).fearSource).toBe(source.id);
  ack(await gm.send(fog(gm, null)));
  expect(find(player.view, id).fearSource).toBe(source.id);
  ack(await gm.send({ type: 'remove', id: source.id }));
  expect(find(gm.view, id).fearSource).toBeUndefined();
});

// A hero has one list of effects for all scenes, so the fear stays bound to the original creature.
it('keeps the fear of the original in a copied scene and preserves movement debits across a restart', async () => {
  const path = database();
  const { app, player, gm, code } = await setup(path);
  const seat = ack(await player.send(join('Яна', code)));
  const id = seat.id!;
  const source = gm.view.tokens.find(t => t.name === 'Дозорный')!;
  ack(await change(gm, id, { kind: 'conditions', conditions: {}, fearSource: source.id, speeds: { fly: 50 } }));
  ack(await gm.send({ type: 'copyScene', id: gm.view.locationId! }));
  expect(find(gm.view, id).fearSource).toBe(source.id);
  expect(gm.view.tokens.some(t => t.id === source.id)).toBe(false);
  ack(await gm.send({ type: 'showScene', id: gm.view.locationId! }));
  ack(await gm.send({ type: 'turn', id }));
  ack(await change(player, id, { kind: 'mode', mode: 'fly' }));
  const { x, y } = find(player.view, id);
  ack(await player.send({ type: 'move', id, from: { x, y }, turn: id, at: { x: x - 1, y } }));
  const saved = find(player.view, id).movement!;
  expect(saved).toMatchObject({ spent: 5, mode: 'fly', byMode: { fly: 5 } });
  await app.close();
  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: seat.key! }));
  expect(find(restored.player.view, id).movement).toEqual(saved);
  expect(find(restored.gm.view, id).fearSource).toBe(source.id);
  // Nobody in this scene is the source, and the phone does not learn about the other one.
  expect(find(restored.player.view, id).fearSource).toBeUndefined();
  expect(JSON.stringify(restored.player.traffic)).not.toContain(source.id);
});

it('shows connected public heroes only with an invitation and outside a private pause', async () => {
  const { player, gm, tv, code } = await setup();
  const id = ack(await player.send(join('Вика', code))).id!;
  expect(tv.view.online).toEqual([id]);
  expect(gm.view.preview).toEqual(tv.view);
  expect(player.view.online).toBeUndefined();
  ack(await gm.send(fog(gm, fillFog(defaultGrid, false))));
  expect(tv.view.online).toEqual([]);
  expect(gm.view.preview).toEqual(tv.view);
  expect(gm.view.online).toEqual([id]);
  ack(await gm.send(fog(gm, null)));
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(tv.view.online).toBeUndefined();
  ack(await gm.send({ type: 'curtain', closed: false }));
  ack(await gm.send({ type: 'qr', show: false }));
  expect(tv.view.online).toBeUndefined();
  expect(gm.view.preview).toEqual(tv.view);
});
