import { monsterDetails } from '../src/srd/catalog.ts';
import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { colors, exampleSpeed } from '@vtt/shared/table/protocol.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const hero = { name: 'Ада', color: colors[0], speed: exampleSpeed };
const map = 'data:image/jpeg;base64,/9j/bWFw';
const portrait = 'data:image/jpeg;base64,/9j/cG9ydHJhaXQ=';
const music = { videoId: 'abcdefghijk', start: 81 };
const area = { kind: 'line', origin: { x: 1, y: 1 }, angle: 45, size: 20, width: 5 } as const;
const guard = {
  type: 'add', name: 'Ночной дозор', color: colors[3], speed: exampleSpeed, hidden: true, portrait,
  hp: 27, ac: 14, reach: 10, note: 'На страже тайника', at: { x: 1, y: 4 },
} as const;
const token = (client: Client, id: string) => client.view.tokens.find(item => item.id === id)!;
const order = (gm: Client) => gm.view.locations!.map(scene => scene.id);

it('limits both library commands to the GM and rejects competing changes to the same selection or pair', async () => {
  const { app, gm, key, tv, player, code } = await setup();
  ack(await player.send({ type: 'join', code, ...hero }));
  const other = await connect(app);
  ack(await other.send({ type: 'login', key }));
  const first = gm.view.activeId!;
  const second = ack(await gm.send({ type: 'createScene', name: 'Мост', music: null })).id!;
  const copy = { type: 'copyScene', id: second } as const;
  const swap = { type: 'reorderScene', before: first, after: second } as const;
  for (const client of [await connect(app), player, tv]) {
    for (const command of [copy, swap]) {
      expect(await client.send(command)).toEqual({ type: 'reject', reason: 'access' });
    }
  }
  ack(await gm.send(swap));
  expect(order(other)).toEqual([second, first]);
  expect(await other.send(swap)).toMatchObject({ reason: 'stale' });
  const third = ack(await other.send(copy)).id!;
  expect(await gm.send(copy)).toMatchObject({ reason: 'sceneChanged' });
  expect(await gm.send({ ...swap, before: second, after: first })).toMatchObject({ reason: 'stale' });
  expect(await gm.send({ ...swap, before: second })).toMatchObject({ reason: 'stale' });
  expect(await gm.send({ ...swap, before: 'oops' })).toMatchObject({ reason: 'invalid' });
  expect(order(gm)).toEqual([second, third, first]);
  expect(gm.view).toMatchObject({ activeId: first, locationId: third });
  ack(await other.send({ type: 'deleteScene', id: third }));
  expect(await gm.send({ ...swap, before: third, after: first })).toMatchObject({ reason: 'stale' });
  expect(order(gm)).toEqual([second, first]);
});

it('retains a private copy, library order, player ownership and independent edits across a SQLite restart', async () => {
  const path = database();
  const { app, gm, player, tv, code } = await setup(path);
  const login = ack(await player.send({ type: 'join', code, ...hero }));
  const id = login.id!;
  ack(await player.send({ type: 'health', id, revision: 0, change: { kind: 'set', max: 20, current: 12, temp: 3 } }));
  const activeId = gm.view.activeId!;
  const counts = [tv, player].map(client => client.traffic.length);
  const source = ack(await gm.send({ type: 'createScene', name: 'Склеп', music, map })).id!;
  const original = ack(await gm.send(guard)).id!;
  ack(await gm.send({ type: 'health', id: original, revision: 0, change: { kind: 'damage', amount: 7 } }));
  ack(await gm.send({ type: 'area', context: source, area, revision: 0 }));
  const mapHash = gm.view.map!;
  const originalGuard = token(gm, original);
  const copy = ack(await gm.send({ type: 'copyScene', id: source, context: source })).id!;
  const duplicate = gm.view.tokens.find(item => item.kind === 'mob')!;
  expect(duplicate.id).not.toBe(original);
  expect(duplicate).toEqual({ ...originalGuard, id: duplicate.id, healthRevision: undefined });
  expect(gm.view).toMatchObject({ activeId, locationId: copy, soundtrack: null, map: mapHash, area, areaRevision: 0 });
  expect(gm.view.locations).toContainEqual({ id: copy, name: 'Склеп (копия)', music });
  expect(token(player, id)).toEqual(token(gm, id));
  const dest = { x: 0, y: 2 };
  ack(await gm.send({ type: 'move', id, from: { x: 2, y: 4 }, at: dest, turn: null }));
  ack(await gm.send({ type: 'health', id: duplicate.id, revision: 0, change: { kind: 'heal', amount: 4 } }));
  ack(await gm.send({ type: 'reorderScene', before: source, after: copy }));
  expect([tv, player].map(client => client.traffic.length)).toEqual(counts);
  await app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: login.key! }));
  const master = restored.gm;
  expect(order(master)).toEqual([activeId, copy, source]);
  expect(master.view).toMatchObject({ locationId: copy, activeId, area, map: mapHash, soundtrack: null });
  expect(token(master, duplicate.id)).toMatchObject({ hidden: true, health: { current: 24 } });
  expect(token(master, id)).toMatchObject(dest);
  for (const client of [restored.tv, restored.player]) {
    expect(client.view.locationId).toBe(activeId);
    const traffic = JSON.stringify(client.traffic);
    for (const secret of [copy, source, 'Склеп', music.videoId, mapHash, map, '"area"', duplicate.id, portrait]) {
      expect(traffic).not.toContain(secret);
    }
  }
  ack(await master.send({ type: 'showScene', id: copy }));
  expect(master.view.soundtrack).toEqual(music);
  expect(restored.player.view.self).toBe(id);
  for (const client of [restored.tv, restored.player]) {
    expect(client.view).toMatchObject({ locationId: copy, area, map: mapHash });
    expect(client.traffic).toContainEqual({ type: 'image', hash: mapHash, data: map });
    const traffic = JSON.stringify(client.traffic);
    for (const secret of [source, original, duplicate.id, guard.name, guard.note, portrait, duplicate.portrait!, music.videoId]) {
      expect(traffic).not.toContain(secret);
    }
  }
  ack(await restored.player.send({ type: 'health', id, revision: 1, change: { kind: 'damage', amount: 6 } }));
  ack(await master.send({ type: 'area', area: null, revision: 0, context: copy }));
  ack(await master.send({ type: 'map', image: null }));
  ack(await master.send({ type: 'selectScene', id: source }));
  expect(master.view).toMatchObject({ area, areaRevision: 1, map: mapHash });
  expect(token(master, original)).toEqual(originalGuard);
  expect(token(master, id)).toMatchObject({ x: 2, y: 4, health: { current: 9, temp: 0 }, healthRevision: 2 });
});

it('leaves a pending decision and spent resources in the source, while copying positions and assigning new mob IDs', async () => {
  const { gm, player, tv, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  const source = gm.view.activeId!;
  // PHB 2014 pp. 190–192, 195. C5 → D5 stays within reach of C4, D5 → E5 leaves it.
  ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', at: { x: 2, y: 3 }, hidden: false }));
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  ack(await gm.send({ type: 'turn', id }));
  const initiativeRevision = gm.view.initiative!.revision;
  ack(await player.send({ type: 'action', id, revision: token(player, id).actions!.revision, initiativeRevision, change: { kind: 'bonus' } }));
  const step = { x: 3, y: 4 };
  ack(await player.send({ type: 'move', id, turn: id, from: { x: 2, y: 4 }, at: step }));
  ack(await player.send({
    type: 'move', id, turn: id, from: step, at: { x: 4, y: 4 },
    revision: token(player, id).actions!.revision, initiativeRevision,
  }));
  const before = gm.view;
  expect(before.prompts).toMatchObject([{ kind: 'target', to: 'gm' }]);
  const counts = [player, tv].map(client => client.traffic.length);
  ack(await gm.send({ type: 'copyScene', id: source }));
  expect(gm.view).toMatchObject({ activeId: source, awaitingLocation: source, turn: null, blank: false });
  expect(gm.view.initiative).toBeUndefined();
  expect(gm.view.prompts).toBeUndefined();
  expect(token(gm, id)).toMatchObject(step);
  expect(gm.view.tokens).toHaveLength(before.tokens.length);
  for (const item of gm.view.tokens) {
    expect(item.actions).toBeUndefined();
    expect(item.movement?.spent).toBe(0);
    if (item.kind === 'mob') expect(before.tokens.some(old => old.id === item.id)).toBe(false);
  }
  const q = before.prompts![0]!;
  expect(await gm.send({ type: 'answerPrompt', id: q.to, prompt: q.id, choice: 'pass', context: gm.view.locationId })).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ type: 'selectScene', id: source }));
  expect(gm.view).toMatchObject({ prompts: before.prompts, initiative: before.initiative, turn: id, tokens: before.tokens });
  expect([player, tv].map(client => client.traffic.length)).toEqual(counts);
});

it('assigns unique, editable names to repeated copies without splitting emoji', async () => {
  const { gm } = await setup();
  const base = 'А'.repeat(39);
  ack(await gm.send({ type: 'createScene', name: base + ' (КОПИЯ)', music: null }));
  const source = ack(await gm.send({ type: 'createScene', name: base + '🌙 у гор', music: null })).id!;
  for (const number of [2, 3]) {
    ack(await gm.send({ type: 'copyScene', id: source }));
    const name = gm.view.locationName!;
    expect(name).toBe(base.slice(0, 38) + ' (копия ' + number + ')');
    ack(await gm.send({ type: 'updateScene', id: gm.view.locationId!, name, music: null }));
    ack(await gm.send({ type: 'selectScene', id: source }));
  }
});
