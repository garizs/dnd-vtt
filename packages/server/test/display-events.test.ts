import { expect, it } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type Token } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const hero = { type: 'join', name: 'Лада', color: colors[0], speed: 30 } as const;

async function prepare(gm: Client, token: Token, temp = 3) {
  ack(await gm.send({ type: 'health', id: token.id, revision: token.healthRevision ?? 0,
    change: { kind: 'set', max: 37, current: 11, temp } }));
  return {
    type: 'health', id: token.id, revision: (token.healthRevision ?? 0) + 1,
    change: { kind: 'damage', amount: 10 }, showDamage: true,
  } as const;
}

// PHB 2014 pp. 196–198. Disclose the damage dealt, never what temporary HP
// absorbed or how much was left before the last hit.
it.each([[3, 10], [12, 9], [2, 1234]])(
  'shows damage with %i temporary HP and %i incoming just to present screens', async (temp, amount) => {
    const { gm, player, tv, code, app } = await setup();
    ack(await player.send({ ...hero, code }));
    const target = gm.view.tokens.find(t => t.kind === 'mob' && !t.hidden)!;
    const cmd = await prepare(gm, target, temp);
    const silent = tv.traffic.length;
    ack(await gm.send({ ...cmd, showDamage: undefined }));
    expect(tv.traffic).toHaveLength(silent);
    ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
    expect(tv.traffic).toHaveLength(silent);
    const current = gm.view.tokens.find(t => t.id === target.id)!;
    const hit = { ...cmd, revision: current.healthRevision!, change: { kind: 'damage', amount } } as const;
    ack(await gm.send(hit));
    expect(tv.view.impacts).toEqual([{
      id: expect.any(String), token: target.id, amount, expiresAt: expect.any(Number),
    }]);
    expect(gm.view.preview).toEqual(tv.view);
    expect(JSON.stringify(tv.traffic)).not.toMatch(/"health"|"healthRevision"|"max"|"current"|"temp"|"lost"|"absorbed"/);
    expect(JSON.stringify(player.traffic)).not.toContain('"impacts"');
    const undo = gm.view.undo!.id;
    expect(JSON.stringify(tv.traffic)).not.toContain(undo);
    const second = await connect(app);
    ack(await second.send({ type: 'login', key: gm.view.displayKey! }));
    expect(second.view.impacts).toBeUndefined();
    const counts = [tv.traffic.length, second.traffic.length];
    expect(await gm.send(hit)).toMatchObject({ reason: 'stale' });
    expect([tv.traffic.length, second.traffic.length]).toEqual(counts);
    ack(await gm.send({ type: 'undo', id: undo }));
    expect(tv.view.impacts).toEqual([{
      id: expect.any(String), token: target.id, corrected: true, expiresAt: expect.any(Number),
    }]);
    // PHB 2014 p. 198. A mob dies at zero. A screen that came later sees only that it is back.
    expect(second.traffic).toHaveLength(counts[1]! + Number(amount >= 11 + temp));
    expect(second.view.impacts).toBeUndefined();
    expect(gm.view.tokens.find(t => t.id === target.id)?.health).toEqual({ max: 37, current: 11, temp });
  });

it('does not allow a player to publish damage or a GM to publish a non-damage edit', async () => {
  const { gm, player, tv, code } = await setup();
  const id = ack(await player.send({ ...hero, code })).id!;
  const cmd = await prepare(gm, gm.view.tokens.find(t => t.id === id)!);
  const before = tv.traffic.length;
  expect(await player.send(cmd)).toMatchObject({ reason: 'access' });
  expect(await gm.send({ ...cmd, change: { kind: 'heal', amount: 1 } })).toMatchObject({ reason: 'access' });
  expect(tv.traffic).toHaveLength(before);
  expect(player.view.tokens.find(t => t.id === id)?.health?.current).toBe(11);
});

it.each(['hidden', 'fog', 'curtain', 'staging'])('never sends, queues or corrects a hit during %s', async mode => {
  const { gm, tv } = await setup();
  const target = gm.view.tokens.find(t => !!t.hidden === (mode === 'hidden'))!;
  const cmd = await prepare(gm, target);
  const fog = (mask: string) => gm.send({ type: 'fog', mask, context: gm.view.locationId,
    revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! });
  const clear = fillFog(defaultGrid, true);
  if (mode === 'fog') ack(await fog(paintFog(clear, defaultGrid, { kind: 'brush', points: [target], radius: 0 }, false)));
  if (mode === 'curtain') ack(await gm.send({ type: 'curtain', closed: true }));
  if (mode === 'staging') {
    const copy = ack(await gm.send({ type: 'copyScene', id: gm.view.locationId! })).id!;
    expect(gm.view.locationId).toBe(copy);
  }
  const selected = gm.view.tokens.find(t => t.name === target.name)!;
  const count = tv.traffic.length;
  ack(await gm.send({ ...cmd, id: selected.id, revision: selected.healthRevision ?? 0 }));
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(tv.traffic).toHaveLength(count);
  if (mode === 'hidden') ack(await gm.send({ type: 'hide', id: target.id, hidden: false }));
  if (mode === 'fog') ack(await fog(clear));
  if (mode === 'curtain') ack(await gm.send({ type: 'curtain', closed: false }));
  if (mode === 'staging') ack(await gm.send({ type: 'showScene', id: gm.view.locationId! }));
  expect(JSON.stringify(tv.traffic)).not.toContain('"impacts"');
  expect(gm.view.preview?.impacts).toBeUndefined();
});

it('keeps live public rolls off new displays, removes covered targets and never replays on reveal or restart', async () => {
  const path = database();
  const { app, gm, tv } = await setup(path);
  const token = gm.view.tokens.find(t => !t.hidden)!;
  const hit = await prepare(gm, token);
  ack(await gm.send({ type: 'roll', targetId: token.id, visibility: 'public', roll: { kind: 'physical', total: 19 } }));
  const roll = tv.view.rolls![0]!;
  expect(roll).toMatchObject({ targetId: token.id, total: 19 });
  ack(await gm.send(hit));
  const count = tv.traffic.length;
  ack(await gm.send({ type: 'roll', visibility: 'gm', roll: { kind: 'physical', total: 7976 } }));
  expect(tv.traffic).toHaveLength(count);
  const late = await connect(app);
  ack(await late.send({ type: 'login', key: gm.view.displayKey! }));
  for (const hidden of [true, false]) {
    ack(await gm.send({ type: 'hide', id: token.id, hidden }));
    expect(tv.view.impacts).toBeUndefined();
    expect(tv.view.rolls).toBeUndefined();
  }
  expect(JSON.stringify(late.traffic)).not.toContain(roll.id);
  expect(JSON.stringify(tv.traffic)).not.toContain('"total":7976');
  await app.close();
  const restored = await setup(path);
  expect(restored.gm.view.rolls?.some(r => r.id === roll.id)).toBe(true);
  expect(restored.tv.view.rolls).toBeUndefined();
  expect(restored.tv.view.impacts).toBeUndefined();
});
