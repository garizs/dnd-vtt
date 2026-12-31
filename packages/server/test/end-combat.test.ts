import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { colors, exampleSpeed, type View } from '@vtt/shared/table/protocol.ts';

async function encounter(path?: string) {
  const table = await setup(path);
  const { gm, player, code } = table;
  const { id, key } = ack(await player.send({
    type: 'join', code, name: 'Лия', color: colors[0], speed: exampleSpeed,
  }));
  ack(await gm.send({ type: 'turn', id: id! }));
  const guard = gm.view.tokens.find(t => t.name === 'Дозорный')!.id;
  return { ...table, hero: id!, key: key!, guard };
}

function finish(view: View, ...remove: string[]) {
  return {
    type: 'turn', id: null, context: view.locationId, revision: view.initiative!.revision, remove,
  } as const;
}

it('keeps the entire roster by default and with an empty selection, even defeated and hidden mobs', async () => {
  const { gm, hero, guard } = await encounter();
  ack(await gm.send({ type: 'defeat', id: guard, defeated: true }));
  // Расход хода кончается вместе с боем.
  const mobs = () => gm.view.tokens.filter(t => t.kind === 'mob').map(({ actions: _actions, ...mob }) => mob), before = mobs();
  ack(await gm.send({ type: 'turn', id: null }));
  expect(mobs()).toEqual(before);
  ack(await gm.send({ type: 'turn', id: hero }));
  ack(await gm.send(finish(gm.view)));
  expect(gm.view.turn).toBeNull();
  expect(mobs()).toEqual(before);
});

it('ends combat and removes only selected mobs in one update, keeping wounds, positions and seats after restart', async () => {
  const path = database();
  const { app, gm, player, tv, hero, key, guard } = await encounter(path);
  const secret = {
    name: 'Тайный резерв', note: 'Под мостом', portrait: 'data:image/jpeg;base64,/9j/YWJj',
  };
  const hidden = ack(await gm.send({
    type: 'add', ...secret, hidden: true, at: { x: 0, y: 0 }, hp: 14, ac: null, color: colors[1], speed: exampleSpeed,
  })).id!;
  const hash = gm.view.tokens.find(t => t.id === hidden)!.portrait!;
  const wolf = gm.view.tokens.find(t => t.name === 'Волк')!.id;
  ack(await gm.send({ type: 'defeat', id: wolf, defeated: true }));
  const health = { current: 9, max: 17, temp: 3 };
  ack(await player.send({ type: 'health', id: hero, revision: 0, change: { kind: 'set', ...health } }));
  const at = { x: 3, y: 4 };
  ack(await player.send({ type: 'move', turn: hero, id: hero, from: { x: 2, y: 4 }, at }));
  expect(gm.view.tokens.find(t => t.id === hero)!.movement!.spent).toBeGreaterThan(0);
  const end = finish(gm.view, guard, hidden);
  const kept = gm.view.tokens.filter(t => !end.remove.includes(t.id)).map(t => t.id);
  const counts = [player.traffic.length, tv.traffic.length];
  ack(await gm.send(end));
  expect([player.traffic.length, tv.traffic.length]).toEqual(counts.map(n => n + 1));
  expect(await gm.send(end)).toMatchObject({ reason: 'stale' });
  await app.close();
  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key }));
  for (const table of [{ gm, player, tv }, restored]) {
    expect(table.gm.view.tokens.map(t => t.id)).toEqual(kept);
    expect(table.gm.view.preview).toEqual(table.tv.view);
    expect(table.player.view.self).toBe(hero);
    for (const client of [table.gm, table.tv, table.player]) {
      expect(client.view.turn).toBeNull();
      expect(client.view.initiative).toBeUndefined();
      expect(client.view.tokens.find(t => t.id === wolf)?.defeated).toBe(true);
      expect(client.view.tokens.find(t => t.id === hero)).toMatchObject(at);
      expect(client.view.tokens.some(t => t.id === guard || t.id === hidden)).toBe(false);
    }
    for (const client of [table.gm, table.player]) {
      const actor = client.view.tokens.find(t => t.id === hero)!;
      expect(actor).toMatchObject({ health, movement: { spent: 0 } });
      expect(actor.actions).toBeUndefined();
    }
    for (const client of [table.player, table.tv]) {
      const traffic = JSON.stringify(client.traffic);
      for (const value of [hidden, hash, ...Object.values(secret), '"remove"']) expect(traffic).not.toContain(value);
    }
  }
});

it('requires the GM, an active encounter, the same location and revision, and unique mob IDs', async () => {
  const { gm, player, tv, guard, hero } = await encounter();
  const end = finish(gm.view, guard);
  const before = gm.view.tokens.map(t => t.id);
  for (const client of [player, tv]) expect(await client.send(end)).toMatchObject({ reason: 'access' });
  expect(await gm.send({ ...end, id: hero })).toMatchObject({ reason: 'access' });
  expect(await gm.send({ ...end, context: undefined })).toMatchObject({ reason: 'sceneChanged' });
  expect(await gm.send({ ...end, context: randomUUID() })).toMatchObject({ reason: 'sceneChanged' });
  expect(await gm.send({ ...end, revision: undefined })).toMatchObject({ reason: 'stale' });
  expect(await gm.send({ ...end, remove: [guard, guard] })).toMatchObject({ reason: 'invalid' });
  for (const other of [hero, randomUUID()]) {
    expect(await gm.send({ ...end, remove: [guard, other] })).toMatchObject({ reason: 'access' });
  }
  ack(await player.send({ type: 'advance', id: hero, revision: end.revision }));
  expect(await gm.send(end)).toMatchObject({ reason: 'stale' });
  expect(gm.view.tokens.map(t => t.id)).toEqual(before);
  ack(await gm.send(finish(gm.view)));
  expect(await gm.send({ ...end, revision: null })).toMatchObject({ reason: 'access' });
});

it('cannot discard a pending decision by ending combat and removing the reacting mob', async () => {
  const { gm, player, hero } = await encounter();
  // PHB 2014 p. 195. Stepping from C5 to D5 leaves the guard at B5.
  const guard = ack(await gm.send({
    type: 'add', name: 'Страж', hidden: false, at: { x: 1, y: 4 }, color: colors[1], speed: exampleSpeed,
    hp: null, ac: null, note: '',
  })).id!;
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  const end = finish(gm.view, guard);
  ack(await player.send({
    type: 'move', turn: hero, id: hero, from: { x: 2, y: 4 }, at: { x: 3, y: 4 },
    revision: player.view.tokens.find(t => t.id === hero)!.actions!.revision, initiativeRevision: end.revision,
  }));
  const request = gm.view.pendingMove!.request;
  expect(await gm.send(end)).toMatchObject({ reason: 'pending' });
  ack(await gm.send({ type: 'answerPrompt' as const, id: 'gm', prompt: request, choice: 'choices', choices: [guard], context: gm.view.locationId }));
  expect(gm.view.turn).toBe(hero);
  expect(gm.view.tokens.find(t => t.id === guard)!.actions!.reaction).toBe(true);
});

it('shows the word of the GM to those who were in the fight for eight seconds, and takes it back with the fight', async () => {
  const { app, gm, player, tv, hero } = await encounter();
  const screens = { tv, player }, words = () => Object.values(screens).map(client => client.view.ending?.verdict);
  expect(await gm.send({ type: 'turn', id: hero, verdict: 'victory' })).toMatchObject({ reason: 'access' });
  expect(await player.send({ type: 'turn', id: null, verdict: 'victory' })).toMatchObject({ reason: 'access' });
  const { order, round } = gm.view.initiative!, clock = vi.spyOn(Date, 'now');
  ack(await gm.send({ ...finish(gm.view), verdict: 'victory' }));
  expect(tv.view.ending).toEqual({ id: expect.any(String), verdict: 'victory', expiresAt: expect.any(Number) });
  expect(player.view.ending).toEqual(tv.view.ending);
  expect(gm.view.preview!.ending).toEqual(tv.view.ending);
  const late = await connect(app);
  ack(await late.send({ type: 'login', key: gm.view.displayKey! }));
  expect(late.view.ending).toBeUndefined();
  // An edit in between keeps the word, a fight taken back removes it together with the queue it had.
  const mob = gm.view.tokens.find(t => t.kind === 'mob' && !t.hidden)!.id, end = gm.view.undo!.id;
  ack(await gm.send({ type: 'hide', id: mob, hidden: true }));
  expect(words()).toEqual(['victory', 'victory']);
  ack(await gm.send({ type: 'undo', id: end }));
  expect(words()).toEqual([undefined, undefined]);
  expect(gm.view.initiative).toMatchObject({ order, round });
  expect(gm.view.turn).toBe(hero);
  ack(await gm.send({ ...finish(gm.view), verdict: 'defeat' }));
  expect(words()).toEqual(['defeat', 'defeat']);
  clock.mockReturnValue(Date.now() + 8001);
  ack(await gm.send({ type: 'hide', id: mob, hidden: false }));
  expect(words()).toEqual([undefined, undefined]);
  clock.mockRestore();
  // Without a word everything goes as before.
  ack(await gm.send({ type: 'turn', id: hero }));
  ack(await gm.send(finish(gm.view)));
  expect(words()).toEqual([undefined, undefined]);
});
