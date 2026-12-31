import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type Cell, type Command } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, setup, shift } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const at = (x: number, y = 4) => ({ x, y });
const home = at(2);
const trails = (client: Client) =>
  client.traffic.flatMap(m => m.type === 'view' && m.view.trail ? [m.view.trail] : []);

async function table(path?: string) {
  const game = await setup(path);
  const id = ack(await game.player.send({ type: 'join', code: game.code, color: colors[0], name: 'Тори', speed: 30 })).id!;
  return { ...game, id };
}

function move(client: Client, id: string, dest: Cell, waypoints?: Cell[]): Extract<Command, { type: 'move' }> {
  const { view } = client;
  const token = view.tokens.find(t => t.id === id)!;
  return {
    type: 'move', id, at: dest, from: at(token.x, token.y), turn: view.turn, context: view.locationId, waypoints,
    revision: actionsOf(token).revision, initiativeRevision: view.initiative?.revision,
  };
}

async function hideCell(gm: Client, point: Cell) {
  const mask = paintFog(fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', points: [point], radius: 0 }, false);
  ack(await gm.send({ type: 'fog', mask, context: gm.view.locationId,
    revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! }));
}

it('sends the actual route once to the display and matching preview, never to players or SQLite', async () => {
  const path = database();
  const { app, gm, tv, player, id, code, key } = await table(path);
  const other = await connect(app);
  ack(await other.send({ type: 'join', code, color: colors[1], name: 'Кай', speed: 30 }));
  const started = Date.now();
  ack(await player.send(move(player, id, at(4), [at(3, 3)])));
  const trail = tv.view.trail!;
  expect(trail).toEqual({
    id: expect.any(String), token: id, path: [home, at(3, 3), at(4)], expiresAt: expect.any(Number),
  });
  expect(trail.expiresAt).toBeGreaterThanOrEqual(started + 2000);
  expect(trail.expiresAt).toBeLessThanOrEqual(Date.now() + 2000);
  expect(gm.view.preview).toEqual(tv.view);
  expect(gm.view.trail).toBeUndefined();
  for (const client of [player, other]) expect(JSON.stringify(client.traffic)).not.toContain('"trail"');
  // A hidden movement must not send a frame just to clear the previous event.
  const count = tv.traffic.length;
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  ack(await gm.send(move(gm, hidden.id, at(14, 2))));
  expect(tv.traffic).toHaveLength(count);
  expect(JSON.stringify(tv.traffic)).not.toContain(hidden.id);
  expect(gm.view.preview?.trail).toBeUndefined();
  const display = await connect(app), master = await connect(app);
  ack(await display.send({ type: 'login', key: gm.view.displayKey! }));
  ack(await master.send({ type: 'login', key }));
  expect(display.view.trail).toBeUndefined();
  expect(master.view.preview?.trail).toBeUndefined();
  ack(await gm.send({ type: 'qr', show: false }));
  expect(tv.view.trail).toBeUndefined();
  expect(trails(tv)).toEqual([trail]);
  await app.close();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    for (const { snapshot } of db.prepare('SELECT snapshot FROM journal').all()) {
      // В turn.trail — клетки для правил разбега. Временной дорожки для ТВ с номером,
      // героем и маршрутом не должно быть ни в одном месте сохранения.
      const state = JSON.parse(String(snapshot), function(key, value) {
        if (key === 'trail') {
          expect(Array.isArray(value)).toBe(true);
          expect(this).toHaveProperty('moved');
          expect(this).toHaveProperty('reaction');
        }
        return value;
      });
      expect(JSON.stringify(state)).not.toContain(trail.id);
    }
  } finally { db.close(); }
  const restored = await setup(path);
  expect(restored.tv.view.trail).toBeUndefined();
  expect(restored.gm.view.preview?.trail).toBeUndefined();
});

it('shows each leg, including a round trip whose final projection is unchanged, and never replays on undo', async () => {
  const { player, gm, id, tv } = await table();
  ack(await player.send(move(player, id, home, [at(3)])));
  ack(await player.send(move(player, id, home, [at(3)])));
  ack(await gm.send(move(gm, id, at(4))));
  const sent = trails(tv);
  expect(sent.map(t => t.path)).toEqual([[home, at(3), home], [home, at(3), home], [home, at(3), at(4)]]);
  expect(new Set(sent.map(t => t.id)).size).toBe(3);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(tv.view.tokens.find(t => t.id === id)).toMatchObject(home);
  expect(tv.view.trail).toBeUndefined();
  expect(gm.view.preview?.trail).toBeUndefined();
  expect(trails(tv)).toEqual(sent);
});

it('shows only completed movement before and after an opportunity decision, skipping cancels and stale requests', async () => {
  const { gm, player, tv, id } = await table();
  const guard = ack(await gm.send({
    type: 'add', name: 'Страж', at: at(1), speed: 30, reach: 10, hp: 20, ac: null, note: '', hidden: false, color: colors[1],
  })).id!;
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  ack(await gm.send({ type: 'turn', id }));
  ack(await player.send(move(player, id, at(3))));
  const first = tv.view.trail!;
  expect(first.path).toEqual([home, at(3)]);
  const count = tv.traffic.length;
  const step = () => move(player, id, at(5), [at(4, 3)]);
  const attempt = step();
  const preview = { path: [at(3), at(4), at(5)], cost: 10, risk: true };
  expect(await player.send({ ...attempt, preview })).toMatchObject({ reason: 'stale' });
  ack(await player.send(attempt));
  const request = gm.view.pendingMove!.request;
  expect(gm.view.preview?.trail).toBeUndefined();
  expect(tv.traffic).toHaveLength(count);
  await shift(gm, id, at(6));
  expect(await gm.send({ type: 'answerPrompt' as const, id: 'gm', prompt: request, choice: 'choices', choices: [], context: gm.view.locationId })).toMatchObject({ reason: 'stale' });
  const shifted = tv.traffic.length;
  ack(await player.send(step()));
  expect(tv.traffic).toHaveLength(shifted);
  const decision = { type: 'answerPrompt' as const, id: 'gm', prompt: gm.view.pendingMove!.request, choice: 'choices', choices: [guard], context: gm.view.locationId } satisfies Command;
  ack(await gm.send(decision));
  expect(tv.view.trail?.path).toEqual([at(3), at(4, 3), at(5)]);
  expect(gm.view.preview).toEqual(tv.view);
  expect(await gm.send(decision)).toMatchObject({ reason: 'stale' });
  expect(trails(tv)).toHaveLength(2);
  expect(JSON.stringify(tv.traffic)).not.toMatch(/"pendingMove"|"reaction"|"exits"|"cost"/);
  expect(trails(player)).toHaveLength(0);
});

it('does not invent a route for a relocation or a GM override across a sealed wall', async () => {
  const { gm, tv, id } = await table();
  ack(await gm.send({ ...move(gm, id, at(3)), relocate: true }));
  ack(await gm.send({ type: 'terrain', context: gm.view.locationId,
    revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!,
    change: { kind: 'draw', material: 'wall', points: [at(4, 0), at(4, 9)] } }));
  ack(await gm.send({ ...move(gm, id, at(5)), override: true }));
  expect(tv.view.tokens.find(t => t.id === id)).toMatchObject(at(5));
  expect(trails(tv)).toHaveLength(0);
  expect(JSON.stringify(gm.traffic)).not.toContain('"trail"');
});

it.each([2, 4, 7])('suppresses the entire trail if even one corner of a large footprint crosses fog at x=%i', async x => {
  const { gm, tv, id } = await table();
  ack(await gm.send({ type: 'figure', id, revision: 0, figure: { size: 'large', facing: 0, side: 'party' } }));
  await hideCell(gm, at(x, 5));
  ack(await gm.send(move(gm, id, at(6))));
  expect(gm.view.tokens.find(t => t.id === id)).toMatchObject(at(6));
  expect(trails(tv)).toHaveLength(0);
  expect(gm.view.preview?.trail).toBeUndefined();
});

it('hides a GM detour caused by an obscured opponent but still shows fully public routes in fog', async () => {
  const { gm, tv, id } = await table();
  const guard = ack(await gm.send({
    type: 'add', name: 'Страж', at: at(3), speed: 30, hp: 20, ac: null, note: '', hidden: false, color: colors[1],
    figure: { size: 'large', side: 'enemy', facing: 0 },
  })).id!;
  await hideCell(gm, at(3, 5));
  expect(tv.view.tokens.some(t => t.id === guard)).toBe(false);
  ack(await gm.send({ type: 'opportunities', enabled: false }));
  ack(await gm.send({ type: 'turn', id }));
  ack(await gm.send(move(gm, id, at(6))));
  expect(tv.view.trail).toBeUndefined();
  ack(await gm.send(move(gm, id, at(7))));
  expect(tv.view.trail?.path).toEqual([at(6), at(7)]);
  expect(gm.view.preview).toEqual(tv.view);
});

it('never stages trails behind a curtain or carries them into another location', async () => {
  const { gm, tv, player, id } = await table();
  const first = gm.view.locationId!;
  ack(await gm.send({ type: 'curtain', closed: true }));
  ack(await gm.send(move(gm, id, at(3))));
  expect(gm.view.preview?.trail).toBeUndefined();
  ack(await gm.send({ type: 'curtain', closed: false }));
  const second = ack(await gm.send({ type: 'createScene', name: 'Мост', music: null })).id!;
  ack(await gm.send(move(gm, id, at(5))));
  expect(trails(tv)).toHaveLength(0);
  expect(gm.view.preview?.trail).toBeUndefined();
  ack(await player.send(move(player, id, at(4))));
  expect(tv.view.trail?.path).toEqual([at(3), at(4)]);
  expect(gm.view.live).toEqual(tv.view);
  expect(tv.view.live).toBeUndefined();
  expect(player.view.live).toBeUndefined();
  expect(gm.view.preview?.locationId).toBe(second);
  expect(gm.view.preview?.trail).toBeUndefined();
  for (const location of [second, first]) {
    ack(await gm.send({ type: 'showScene', id: location }));
    expect(gm.view.live).toBeUndefined();
    expect(tv.view.trail).toBeUndefined();
    expect(gm.view.preview?.trail).toBeUndefined();
  }
  expect(trails(tv)).toHaveLength(1);
});
