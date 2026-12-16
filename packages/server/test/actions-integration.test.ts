import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { actionsOf, type ActionChange } from '@vtt/shared/table/actions.ts';
import { colors } from '@vtt/shared/table/protocol.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const hero = { name: 'Лия', speed: 30, color: colors[0] };
const fresh = { action: null, bonus: false, reaction: false };

async function combat() {
  const table = await setup();
  const { player, code, gm } = table;
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  ack(await gm.send({ type: 'turn', id }));
  const [, guard, wolf] = gm.view.initiative!.order;
  return { ...table, id, guard: guard!, wolf: wolf! };
}

function token(client: Client, id: string) {
  return client.view.tokens.find(t => t.id === id)!;
}

function action(client: Client, id: string, change: ActionChange) {
  return {
    type: 'action', id, change, context: client.view.locationId,
    revision: actionsOf(token(client, id)).revision, initiativeRevision: client.view.initiative?.revision ?? 0,
  } as const;
}

async function use(client: Client, id: string, change: ActionChange) {
  ack(await client.send(action(client, id, change)));
}

async function advance(client: Client) {
  ack(await client.send({ type: 'advance', id: client.view.turn!, revision: client.view.initiative!.revision }));
}

function preview(player: Client, x: number) {
  const actor = token(player, player.view.self!);
  return {
    type: 'move', turn: player.view.turn, id: actor.id, from: { x: actor.x, y: actor.y }, at: { x, y: actor.y },
    revision: actionsOf(actor).revision, initiativeRevision: player.view.initiative!.revision,
  } as const;
}

it('tracks object interaction and a readied action privately across turn, restart, correction and undo', async () => {
  // PHB 2014 pp. 190, 193. The group decides when the trigger happens.
  const path = database();
  const { app, player, gm, code, tv } = await setup(path);
  const login = ack(await player.send({ type: 'join', code, ...hero }));
  const id = login.id!;
  ack(await gm.send({ type: 'turn', id }));
  const after = gm.view.initiative!.order.find(key => key !== id)!;
  await use(player, id, { kind: 'interact' });
  expect(await gm.send({ type: 'delay', context: gm.view.locationId, id, after,
    revision: gm.view.initiative!.revision })).toMatchObject({ type: 'reject', reason: 'access' });
  await use(gm, id, { kind: 'restoreInteract' });
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  await use(player, id, { kind: 'ready' });
  await advance(player);
  expect(player.view.turn).not.toBe(id);
  expect(JSON.stringify(tv.traffic)).not.toMatch(/"interaction"|"ready"/);
  await app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: login.key! }));
  expect(token(next.player, id).actions).toMatchObject({ interaction: true, ready: 'pending', reaction: false });
  const trigger = action(next.player, id, { kind: 'release' });
  ack(await next.player.send(trigger));
  expect(token(next.gm, id).actions).toMatchObject({ ready: 'released', reaction: true });
  expect(await next.player.send(trigger)).toMatchObject({ type: 'reject', reason: 'stale' });
  await use(next.gm, id, { kind: 'restoreReaction' });
  expect(token(next.player, id).actions).toMatchObject({ ready: 'pending', reaction: false });
  expect(JSON.stringify(next.tv.traffic)).not.toMatch(/"interaction"|"ready"/);
});

it('sends actions only to the GM and the owner, without even a redundant update for a hidden reaction', async () => {
  const { app, gm, tv, player, id, code, guard } = await combat();
  const other = await connect(app);
  const otherId = ack(await other.send({ type: 'join', code, ...hero, name: 'Кай' })).id!;
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const clients = [player, other, tv];
  const counts = clients.map(client => client.traffic.length);
  await use(gm, hidden.id, { kind: 'reaction' });
  expect(token(gm, hidden.id).actions?.reaction).toBe(true);
  expect(gm.view.preview).toEqual(tv.view);
  await use(gm, guard, { kind: 'reaction' });
  expect(clients.map(client => client.traffic.length)).toEqual(counts);
  await use(player, id, { kind: 'dash' });
  await use(other, otherId, { kind: 'reaction' });
  expect(token(player, id).actions?.action).toBe('dash');
  expect(token(other, otherId).actions?.reaction).toBe(true);
  expect(token(gm, id).actions).toEqual(token(player, id).actions);
  await advance(player);
  for (const client of clients) {
    const traffic = JSON.stringify(client.traffic);
    expect(traffic).not.toContain(hidden.id);
    expect(traffic).not.toContain(hidden.name);
    for (const message of client.traffic) {
      if (message.type !== 'view') continue;
      for (const item of message.view.tokens) {
        if (item.id !== client.view.self) expect(item).not.toHaveProperty('actions');
      }
    }
  }
  expect(JSON.stringify(tv.traffic)).not.toContain('"actions"');
  expect(gm.view.preview).toEqual(tv.view);
});

it('enforces ownership, turn, correction rights and both versions on the server', async () => {
  const { app, gm, player, id, tv, code, guard } = await combat();
  const other = await connect(app);
  ack(await other.send({ type: 'join', code, ...hero, name: 'Кай' }));
  const delayed = action(player, id, { kind: 'bonus' });
  for (const client of [tv, other, await connect(app)]) {
    expect(await client.send(delayed)).toMatchObject({ reason: 'access' });
  }
  expect(await player.send(action(gm, guard, { kind: 'reaction' }))).toMatchObject({ reason: 'access' });
  await use(gm, id, { kind: 'action' });
  expect(await player.send(delayed)).toMatchObject({ reason: 'stale' });
  expect(await player.send(action(player, id, { kind: 'restoreAction' }))).toMatchObject({ reason: 'access' });
  expect(await player.send(action(player, id, { kind: 'movement', spent: 5 }))).toMatchObject({ reason: 'access' });
  expect(await gm.send(action(gm, id, { kind: 'movement', spent: -1 }))).toMatchObject({ reason: 'invalid' });
  await use(gm, id, { kind: 'restoreAction' });
  const lateReaction = action(player, id, { kind: 'reaction' });
  await advance(player);
  expect(await player.send(lateReaction)).toMatchObject({ reason: 'stale' });
  await use(player, id, { kind: 'reaction' });
  for (const kind of ['action', 'bonus', 'dash', 'disengage', 'prone', 'reaction', 'restoreReaction'] as const) {
    expect(await player.send(action(player, id, { kind }))).toMatchObject({ reason: 'access' });
  }
  expect(token(gm, id).actions).toMatchObject({ action: null, bonus: false, reaction: true });
  await use(gm, id, { kind: 'restoreReaction' });
  ack(await gm.send({ type: 'defeat', id, defeated: true }));
  expect(await player.send(action(player, id, { kind: 'reaction' }))).toMatchObject({ reason: 'access' });
  ack(await gm.send({ type: 'defeat', id, defeated: false }));
  await use(player, id, { kind: 'reaction' });
  ack(await gm.send({ type: 'turn', id: null }));
  expect(await player.send(action(player, id, { kind: 'reaction' }))).toMatchObject({ reason: 'access' });
  ack(await gm.send({ type: 'turn', id: guard }));
  expect(actionsOf(token(player, id))).toMatchObject(fresh);
});

// PHB 2014 pp. 189–190. A reaction refreshes at the start of its owner's next turn.
it('refreshes only the participant who starts a turn, skipping defeated turns even across rounds', async () => {
  const { gm, player, id, guard, wolf } = await combat();
  await use(player, id, { kind: 'action' });
  await use(player, id, { kind: 'bonus' });
  for (const target of [guard, wolf]) await use(gm, target, { kind: 'reaction' });
  ack(await gm.send({ type: 'defeat', id: guard, defeated: true }));
  await advance(player);
  expect(gm.view.turn).toBe(wolf);
  expect(actionsOf(token(gm, wolf))).toMatchObject(fresh);
  expect(token(gm, guard).actions?.reaction).toBe(true);
  await use(player, id, { kind: 'reaction' });
  expect(token(player, id).actions).toMatchObject({ action: 'used', bonus: true, reaction: true });
  await use(gm, wolf, { kind: 'disengage' });
  ack(await gm.send({ type: 'defeat', id: wolf, defeated: true }));
  expect(player.view.turn).toBe(id);
  expect(player.view.initiative?.round).toBe(2);
  expect(actionsOf(token(player, id))).toMatchObject(fresh);
  expect(token(gm, wolf).actions?.action).toBe('disengage');
  await use(player, id, { kind: 'bonus' });
  await advance(player);
  expect(player.view.initiative?.round).toBe(3);
  expect(actionsOf(token(player, id))).toMatchObject(fresh);
  expect(token(gm, guard).actions?.reaction).toBe(true);
});

it('rejects a late GM handoff after the player ended their turn, but permits an explicit restart', async () => {
  const { gm, player, guard } = await combat();
  const handoff = { type: 'turn', id: guard, revision: gm.view.initiative!.revision } as const;
  await advance(player);
  await use(gm, guard, { kind: 'dash' });
  expect(await gm.send(handoff)).toMatchObject({ reason: 'stale' });
  expect(await gm.send({ ...handoff, revision: null })).toMatchObject({ reason: 'stale' });
  expect(token(gm, guard).actions?.action).toBe('dash');
  ack(await gm.send({ ...handoff, revision: gm.view.initiative!.revision }));
  expect(token(gm, guard).actions).toMatchObject(fresh);
});

it('treats hiding or removing the active mob as a turn boundary', async () => {
  const { gm, player, id, guard, wolf } = await combat();
  await advance(player);
  await use(player, id, { kind: 'reaction' });
  await use(gm, wolf, { kind: 'reaction' });
  ack(await gm.send({ type: 'hide', id: guard, hidden: true }));
  expect(gm.view.turn).toBe(wolf);
  expect(actionsOf(token(gm, wolf))).toMatchObject(fresh);
  expect(token(player, id).actions?.reaction).toBe(true);
  ack(await gm.send({ type: 'remove', id: wolf }));
  expect(player.view.turn).toBe(id);
  expect(actionsOf(token(player, id))).toMatchObject(fresh);
});

// PHB 2014 pp. 190–192. Dash adds the current speed, and a square costs 5 ft.
it('keeps the distance already travelled when Dash is used or corrected, rejecting outdated corrections', async () => {
  const { gm, player, id } = await combat();
  ack(await player.send(preview(player, 4)));
  const beforeDash = preview(player, 9);
  expect(await player.send(beforeDash)).toMatchObject({ reason: 'range' });
  await use(player, id, { kind: 'dash' });
  expect(await player.send(beforeDash)).toMatchObject({ reason: 'stale' });
  expect(token(player, id).movement?.spent).toBe(10);
  const lateFix = action(gm, id, { kind: 'movement', spent: 0 });
  ack(await player.send(preview(player, 9)));
  expect(await gm.send(lateFix)).toMatchObject({ reason: 'stale' });
  await use(gm, id, { kind: 'restoreAction' });
  expect(token(player, id)).toMatchObject({ x: 9, movement: { spent: 35 } });
  expect(await player.send(preview(player, 8))).toMatchObject({ reason: 'range' });
  await use(gm, id, { kind: 'movement', spent: 25 });
  await use(player, id, { kind: 'disengage' });
  ack(await player.send(preview(player, 8)));
  expect(await player.send(preview(player, 7))).toMatchObject({ reason: 'range' });
});

// PHB 2014 pp. 190–192. Crawling costs an extra foot per foot. Standing costs half speed.
it('charges standing against the current budget and reserves free corrections for the GM', async () => {
  const { gm, player, id } = await combat();
  await use(player, id, { kind: 'prone' });
  ack(await player.send(preview(player, 4)));
  expect(token(player, id).movement?.spent).toBe(20);
  expect(await player.send(action(player, id, { kind: 'stand' }))).toMatchObject({ reason: 'range' });
  expect(await player.send(action(player, id, { kind: 'upright' }))).toMatchObject({ reason: 'access' });
  expect(token(gm, id).actions?.prone).toBe(true);
  await use(player, id, { kind: 'dash' });
  await use(player, id, { kind: 'stand' });
  expect(token(player, id)).toMatchObject({ movement: { spent: 35 }, actions: { prone: false } });
  await use(gm, id, { kind: 'prone' });
  await use(gm, id, { kind: 'upright' });
  expect(token(player, id)).toMatchObject({ movement: { spent: 35 }, actions: { prone: false } });
});

it('keeps actions local to a scene through sorting, a handout, the curtain and switching maps', async () => {
  const { gm, player, id, guard, wolf } = await combat();
  const first = gm.view.locationId!;
  await use(player, id, { kind: 'dash' });
  await use(player, id, { kind: 'bonus' });
  const before = token(player, id);
  const beforeSort = preview(player, 4);
  ack(await gm.send({
    type: 'initiative', revision: gm.view.initiative!.revision, order: [wolf, id, guard], scores: { [wolf]: 18 },
  }));
  expect(await player.send(beforeSort)).toMatchObject({ reason: 'stale' });
  const delayed = action(player, id, { kind: 'reaction' });
  ack(await gm.send({ type: 'present', image: 'data:image/jpeg;base64,/9j/YWJj', caption: 'Страж' }));
  expect(await player.send(delayed)).toMatchObject({ reason: 'paused' });
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  expect(token(player, id)).toEqual(before);
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(await player.send(delayed)).toMatchObject({ reason: 'paused' });
  ack(await gm.send({ type: 'curtain', closed: false }));
  const second = ack(await gm.send({ type: 'createScene', name: 'Лес', music: null })).id!;
  expect(actionsOf(token(gm, id))).toMatchObject(fresh);
  ack(await gm.send({ type: 'turn', id }));
  expect(await gm.send(action(gm, id, { kind: 'action' }))).toMatchObject({ reason: 'party' });
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(await player.send(delayed)).toMatchObject({ reason: 'sceneChanged' });
  await use(player, id, { kind: 'reaction' });
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(token(player, id)).toEqual(before);
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(token(player, id).actions).toMatchObject({ action: null, bonus: false, reaction: true });
});

// PHB 2014 p. 192. Current speed affects the extra movement from Dash too.
it('shares updated speed across scenes but keeps Dash and distance travelled local', async () => {
  const { gm, player, id } = await combat();
  const first = gm.view.locationId!;
  await use(player, id, { kind: 'dash' });
  ack(await player.send(preview(player, 6)));
  const oldRoute = preview(player, 7);
  const second = ack(await gm.send({ type: 'createScene', name: 'Мост', music: null })).id!;
  ack(await gm.send({ type: 'showScene', id: second }));
  ack(await gm.send({ type: 'edit', id, ...hero, speed: 10 }));
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(token(player, id)).toMatchObject({ actions: { action: 'dash' }, movement: { speed: 10, spent: 20 } });
  expect(await player.send(oldRoute)).toMatchObject({ reason: 'stale' });
  expect(await player.send(preview(player, 7))).toMatchObject({ reason: 'range' });
  ack(await gm.send({ type: 'edit', id, ...hero, speed: 15 }));
  ack(await player.send(preview(player, 8)));
  expect(token(player, id).movement?.spent).toBe(30);
});

it('loads an old mid-turn campaign and retains newly spent resources through transfer and SQLite restart', async () => {
  const path = database();
  const db = new DatabaseSync(path);
  const id = randomUUID(), location = randomUUID(), key = 'a'.repeat(48);
  const saved = {
    edition: '2014', owners: { [key]: id }, open: false, selectedId: location, activeId: location, soundtrack: null,
    scenes: [{
      id: location, name: 'Мост', blank: true, map: null, music: null, turn: id, revision: 5,
      initiative: { order: [id], round: 2, scores: {} },
      tokens: [{ id, kind: 'hero', name: hero.name, color: hero.color, x: 4, y: 4, portrait: null, movement: { speed: 30, spent: 10 } }],
    }],
  };
  db.exec('CREATE TABLE journal (id INTEGER PRIMARY KEY, action TEXT, snapshot TEXT)');
  db.prepare('INSERT INTO journal (action, snapshot) VALUES (?, ?)').run('move', JSON.stringify(saved));
  db.close();

  const { app, gm, player } = await setup(path);
  ack(await player.send({ type: 'login', key }));
  expect(actionsOf(token(player, id))).toMatchObject(fresh);
  await use(player, id, { kind: 'dash' });
  await use(player, id, { kind: 'reaction' });
  expect(token(player, id).movement?.spent).toBe(10);
  const before = player.view;
  const phone = await connect(app);
  const pin = ack(await phone.send({ type: 'recover' })).pin!;
  ack(await gm.send({ type: 'transfer', id, pin }));
  expect(phone.view).toEqual(before);
  expect(await player.send(action(phone, id, { kind: 'bonus' }))).toMatchObject({ reason: 'access' });
  const replacement = ack(phone.traffic.find(m => m.type === 'ack' && m.key)!);
  await app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: replacement.key! }));
  expect(restored.player.view).toEqual(before);
  expect(await restored.player.send(action(restored.player, id, { kind: 'reaction' }))).toMatchObject({ reason: 'access' });
  expect(JSON.stringify(restored.tv.traffic)).not.toContain('"actions"');
});
