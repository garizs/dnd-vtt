import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { colors, coord } from '@vtt/shared/table/protocol.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const hero = { name: 'Лия', speed: 30, color: colors[0] };
// PHB 2014 pp. 192, 195. C5 → D5 stays within 10 ft of B5. D5 → E5 leaves reach.
const start = { x: 2, y: 4 }, step = { x: 3, y: 4 }, end = { x: 4, y: 4 };
const sentry = {
  type: 'add', name: 'Страж', speed: 30, color: colors[1], at: { x: 1, y: 4 },
  reach: 10, hidden: false, hp: 20, ac: null, note: '',
} as const;

async function encounter(path?: string) {
  const table = await setup(path);
  const { app, gm, player, code } = table;
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  const other = await connect(app);
  const ally = ack(await other.send({ type: 'join', code, ...hero, name: 'Кай' })).id!;
  const guard = ack(await gm.send(sentry)).id!;
  ack(await gm.send({ type: 'turn', id }));
  return { ...table, id, guard, other, ally };
}

function token(client: Client, id: string) {
  return client.view.tokens.find(t => t.id === id)!;
}

function move(client: Client, at = end) {
  const id = client.view.turn!;
  const actor = token(client, id);
  return {
    type: 'move', id, turn: id, from: { x: actor.x, y: actor.y }, at, context: client.view.locationId,
    revision: actionsOf(actor).revision, initiativeRevision: client.view.initiative!.revision,
  } as const;
}

function resolve(request: string, ...reactions: string[]) {
  return { type: 'resolveMove', request, reactions } as const;
}

function advance(client: Client) {
  return client.send({ type: 'advance', id: client.view.self!, revision: client.view.initiative!.revision });
}

function act(client: Client, id: string, kind: 'reaction' | 'restoreReaction' | 'disengage') {
  return client.send({
    type: 'action', id, revision: actionsOf(token(client, id)).revision,
    initiativeRevision: client.view.initiative!.revision, change: { kind },
  });
}

it('keeps the proposed move private until the GM resolves it, applying movement and reaction once', async () => {
  const { gm, player, other, tv, id, guard } = await encounter();
  expect(gm.view.opportunities).toBe(true);
  expect(player.view.riskyCells).toContain(coord(end));
  expect(player.view.riskyCells).not.toContain(coord(step));
  const counts = [tv, other].map(client => client.traffic.length);
  ack(await player.send(move(player)));
  const { request } = gm.view.pendingMove!;
  const pending = { id, request, at: end, cost: 10 };
  expect(gm.view.pendingMove).toEqual({ ...pending, exits: [{ id: guard, from: step, to: end }] });
  expect(player.view.pendingMove).toEqual(pending);
  expect(token(player, id)).toMatchObject({ ...start, movement: { spent: 0 } });
  expect([tv, other].map(client => client.traffic.length)).toEqual(counts);
  expect(gm.view.preview).toEqual(tv.view);
  // Out-of-turn requests must not distinguish a private GM decision from ordinary play.
  expect(await advance(other)).toMatchObject({ reason: 'stale' });
  const decision = resolve(request, guard);
  ack(await gm.send(decision));
  expect(token(player, id)).toMatchObject({ ...end, movement: { spent: 10 } });
  expect(token(gm, guard).actions?.reaction).toBe(true);
  expect(player.view.turn).toBe(id);
  expect(player.view.pendingMove).toBeUndefined();
  expect(await gm.send(decision)).toMatchObject({ reason: 'stale' });
  for (const client of [tv, other]) {
    expect(token(client, id)).toMatchObject(end);
    const data = JSON.stringify(client.traffic);
    expect(data).not.toContain(request);
    expect(data).not.toMatch(/"pendingMove"|"riskyCells"|"awaitingLocation"/);
  }
  for (const client of [player, tv, other]) {
    expect(JSON.stringify(client.traffic)).not.toMatch(/"reach"|"exits"|"opportunities"/);
    for (const message of client.traffic) {
      if (message.type === 'view') expect(message.view.tokens.find(t => t.id === guard)?.actions).toBeUndefined();
    }
  }
});

it('locks movement and turn, accepts cancellation only from owner or GM and rejects stale retries', async () => {
  const { app, gm, player, other, tv, id, guard } = await encounter();
  const original = move(player);
  expect(await player.send({ ...original, revision: undefined })).toMatchObject({ reason: 'stale' });
  expect(await player.send({ ...original, initiativeRevision: undefined })).toMatchObject({ reason: 'stale' });
  ack(await player.send(original));
  const request = player.view.pendingMove!.request;
  const cancel = { type: 'cancelMove', request, id } as const;
  for (const client of [other, tv, await connect(app)]) {
    expect(await client.send(cancel)).toMatchObject({ reason: 'access' });
    expect(await client.send(resolve(request))).toMatchObject({ reason: 'access' });
  }
  expect(await other.send({ ...cancel, id: other.view.self! })).toMatchObject({ reason: 'access' });
  expect(await player.send(resolve(request, guard))).toMatchObject({ reason: 'access' });
  expect(await gm.send({ type: 'opportunities', enabled: false })).toMatchObject({ reason: 'pending' });
  expect(await gm.send({ type: 'turn', id: null })).toMatchObject({ reason: 'pending' });
  expect(await act(player, id, 'disengage')).toMatchObject({ reason: 'pending' });
  for (const client of [gm, player]) {
    expect(await client.send(move(client, step))).toMatchObject({ reason: 'pending' });
    expect(await client.send({ type: 'advance', id, revision: client.view.initiative!.revision })).toMatchObject({ reason: 'pending' });
  }
  ack(await player.send(cancel));
  expect(player.view.pendingMove).toBeUndefined();
  expect(await player.send(original)).toMatchObject({ reason: 'stale' });
  ack(await player.send(move(player)));
  const retry = gm.view.pendingMove!.request;
  expect(retry).not.toBe(request);
  expect(await player.send(cancel)).toMatchObject({ reason: 'stale' });
  expect(await gm.send(resolve(request, guard))).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ ...cancel, request: retry }));
  expect(token(gm, id)).toMatchObject({ ...start, movement: { spent: 0 } });
  expect(actionsOf(token(gm, guard)).reaction).toBe(false);
});

it('does not reveal spent reactions in warnings and permits declining even after a rejected decision', async () => {
  const { gm, player, other, tv, guard, id } = await encounter();
  const before = [player, other, tv].map(client => client.traffic.length);
  ack(await act(gm, guard, 'reaction'));
  expect([player, other, tv].map(client => client.traffic.length)).toEqual(before);
  expect(player.view.riskyCells).toContain(coord(end));
  ack(await player.send(move(player)));
  const { request, exits } = gm.view.pendingMove!;
  expect(exits).toContainEqual({ id: guard, from: step, to: end });
  expect(await gm.send(resolve(request, guard))).toMatchObject({ reason: 'stale' });
  ack(await gm.send(resolve(request)));
  expect(token(player, id)).toMatchObject({ ...end, movement: { spent: 10 } });
});

it('rechecks reactions at resolution and drops the request only when the threat changes', async () => {
  const { gm, player, guard, id } = await encounter();
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const original = move(player);
  ack(await player.send(original));
  const { request } = player.view.pendingMove!;
  const before = player.traffic.length;
  const from = { x: hidden.x, y: hidden.y };
  ack(await gm.send({ type: 'move', id: hidden.id, from, at: end, turn: id, relocate: true }));
  ack(await act(gm, guard, 'reaction'));
  expect(player.traffic).toHaveLength(before);
  expect(await gm.send(resolve(request, guard))).toMatchObject({ reason: 'stale' });
  expect(gm.view.pendingMove?.request).toBe(request);
  ack(await gm.send({ type: 'hide', id: guard, hidden: true }));
  expect(player.view.pendingMove).toBeUndefined();
  expect(await gm.send(resolve(request))).toMatchObject({ reason: 'stale' });
  expect(await player.send(original)).toMatchObject({ reason: 'stale' });
  expect(token(player, id)).toMatchObject({ ...start, movement: { spent: 0 } });
});

it('requires a new request when a detour has the same cost, destination and reach exits', async () => {
  const { gm, player, id, ally } = await encounter();
  const at = { x: 6, y: 4 };
  ack(await player.send(move(player, at)));
  const { request, cost, exits } = gm.view.pendingMove!;
  // Moving the ally to F5 forces a detour after the exit at E5.
  ack(await gm.send({ type: 'move', id: ally, turn: id, from: { x: 2, y: 5 }, at: { x: 5, y: 4 }, relocate: true }));
  expect(player.view.pendingMove).toBeUndefined();
  expect(await gm.send(resolve(request))).toMatchObject({ reason: 'stale' });
  ack(await player.send(move(player, at)));
  expect(gm.view.pendingMove).toMatchObject({ at, cost, exits });
  expect(gm.view.pendingMove?.request).not.toBe(request);
});

it('ignores hidden and defeated opponents, including secret reach changes', async () => {
  const { gm, player, other, tv, guard, id } = await encounter();
  ack(await gm.send({ type: 'defeat', id: guard, defeated: true }));
  expect(player.view.riskyCells ?? []).not.toContain(coord(end));
  const clients = [player, other, tv];
  const before = clients.map(client => client.traffic.length);
  const hidden = ack(await gm.send({ ...sentry, hidden: true, name: 'Засада', reach: 5 })).id!;
  ack(await gm.send({ type: 'edit', id: hidden, ...hero, name: 'Засада', reach: 10 }));
  expect(token(gm, hidden).reach).toBe(10);
  expect(clients.map(client => client.traffic.length)).toEqual(before);
  ack(await player.send(move(player)));
  expect(gm.view.pendingMove).toBeUndefined();
  expect(token(player, id)).toMatchObject(end);
  for (const client of clients) {
    expect(JSON.stringify(client.traffic)).not.toContain(hidden);
  }
});

it('validates the entire reaction list and tells only the selected hero when a mob leaves two heroes', async () => {
  const { gm, player, other, tv, id, ally, guard } = await encounter();
  ack(await gm.send({ type: 'turn', id: guard }));
  const at = { x: 0, y: 4 };
  ack(await gm.send(move(gm, at)));
  const { request, exits } = gm.view.pendingMove!;
  expect(exits?.map(exit => exit.id).sort()).toEqual([id, ally].sort());
  for (const client of [player, other, tv]) expect(client.view.pendingMove).toBeUndefined();
  for (const client of [player, other]) expect(await advance(client)).toMatchObject({ reason: 'stale' });
  for (const illegal of [[id, id], [id, guard]]) {
    expect(await gm.send(resolve(request, ...illegal))).toMatchObject({ type: 'reject' });
    expect(actionsOf(token(player, id)).reaction).toBe(false);
    expect(token(gm, guard)).toMatchObject(sentry.at);
  }
  ack(await gm.send(resolve(request, ally)));
  expect(token(gm, guard)).toMatchObject({ ...at, movement: { spent: 5 } });
  expect(token(other, ally).actions?.reaction).toBe(true);
  expect(token(player, ally).actions).toBeUndefined();
  expect(actionsOf(token(player, id)).reaction).toBe(false);
  expect(JSON.stringify(tv.traffic)).not.toContain(request);
});

it('rechecks the displayed route and warning when the GM changes another token', async () => {
  const { gm, player, guard, id, ally } = await encounter();
  const preview = { path: [start, step, end], cost: 10, risk: true };
  const original = { ...move(player), preview };
  ack(await gm.send({ type: 'edit', ...hero, id: guard, reach: 15 }));
  expect(player.view.riskyCells).not.toContain(coord(end));
  expect(await player.send(original)).toMatchObject({ reason: 'stale' });
  const updated = { ...original, preview: { ...preview, risk: false } };
  ack(await gm.send({ type: 'edit', ...hero, id: guard, reach: 10 }));
  expect(await player.send(updated)).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ type: 'move', id: ally, turn: id, from: { x: 2, y: 5 }, at: step, relocate: true }));
  expect(await player.send(original)).toMatchObject({ reason: 'stale' });
  expect(gm.view.pendingMove).toBeUndefined();
  expect(token(gm, id)).toMatchObject({ ...start, movement: { spent: 0 } });
});

it('keeps a reaction check when the GM permits extra walking distance', async () => {
  const { gm, player, guard, id } = await encounter();
  ack(await gm.send({ type: 'edit', id, ...hero, speed: 5 }));
  const preview = { path: [start, step, end], cost: 10, risk: true };
  const walk = { ...move(gm), override: true, preview };
  expect(await player.send(walk)).toMatchObject({ reason: 'access' });
  ack(await gm.send(walk));
  expect(token(player, id)).toMatchObject({ ...start, movement: { spent: 0 } });
  ack(await gm.send(resolve(gm.view.pendingMove!.request, guard)));
  expect(token(player, id)).toMatchObject({ ...end, movement: { spent: 10 } });
  expect(actionsOf(token(gm, guard)).reaction).toBe(true);
});

it('reserves reach, switching warnings and relocation for the GM, preserving occupied cells', async () => {
  const { gm, player, tv, id } = await encounter();
  const off = { type: 'opportunities', enabled: false } as const;
  const relocation = { ...move(player), relocate: true };
  for (const client of [player, tv]) {
    expect(await client.send(off)).toMatchObject({ reason: 'access' });
    expect(await client.send(relocation)).toMatchObject({ reason: 'access' });
  }
  expect(await player.send({ type: 'edit', ...hero, id, reach: 10 })).toMatchObject({ reason: 'access' });
  expect(await gm.send({ ...relocation, at: sentry.at })).toMatchObject({ reason: 'occupied' });
  ack(await gm.send(relocation));
  expect(token(player, id)).toMatchObject({ ...end, movement: { spent: 0 } });
  ack(await gm.send({ ...move(gm, start), relocate: true }));
  ack(await gm.send(off));
  expect(gm.view.opportunities).toBe(false);
  expect(player.view.riskyCells ?? []).toEqual([]);
  ack(await player.send(move(player)));
  expect(gm.view.pendingMove).toBeUndefined();
  expect(token(player, id)).toMatchObject({ ...end, movement: { spent: 10 } });
});

it('applies Disengage to the actual server move and removes the warning', async () => {
  const { gm, player, id } = await encounter();
  ack(await act(player, id, 'disengage'));
  expect(player.view.riskyCells ?? []).not.toContain(coord(end));
  ack(await player.send(move(player)));
  expect(gm.view.pendingMove).toBeUndefined();
  expect(token(player, id)).toMatchObject({ ...end, movement: { spent: 10 }, actions: { action: 'disengage' } });
});

it('keeps a decision on its own map and out of public views during a pause or a handout', async () => {
  const { gm, player, id } = await encounter();
  const first = gm.view.locationId!;
  ack(await player.send(move(player)));
  const pending = player.view.pendingMove!;
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(player.view.pendingMove).toBeUndefined();
  expect(await player.send({ type: 'cancelMove', id, request: pending.request })).toMatchObject({ reason: 'paused' });
  ack(await gm.send({ type: 'curtain', closed: false }));
  ack(await gm.send({ type: 'present', image: 'data:image/jpeg;base64,/9j/YWJj', caption: 'Улика' }));
  expect(player.view.pendingMove).toBeUndefined();
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  expect(player.view.pendingMove).toEqual(pending);
  const second = ack(await gm.send({ type: 'createScene', name: 'Лес', music: null })).id!;
  expect(gm.view.awaitingLocation).toBe(first);
  expect(player.view.awaitingLocation).toBeUndefined();
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(gm.view.awaitingLocation).toBe(first);
  expect(player.view.awaitingLocation).toBeUndefined();
  expect(player.view.pendingMove).toBeUndefined();
  expect(await gm.send(resolve(pending.request))).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(player.view.pendingMove).toEqual(pending);
});

it('restores the pending decision after a phone transfer and a SQLite restart', async () => {
  const path = database();
  const { app, gm, player, id, guard } = await encounter(path);
  ack(await player.send(move(player)));
  const pending = gm.view.pendingMove!;
  const phone = await connect(app);
  const pin = ack(await phone.send({ type: 'recover' })).pin!;
  ack(await gm.send({ type: 'transfer', id, pin }));
  expect(phone.view.pendingMove).toEqual(player.view.pendingMove);
  const key = ack(phone.traffic.find(m => m.type === 'ack' && m.key)!).key!;
  expect(await player.send({ type: 'cancelMove', id, request: pending.request })).toMatchObject({ reason: 'access' });
  await app.close();
  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key }));
  expect(restored.gm.view.pendingMove).toEqual(pending);
  expect(restored.player.view.pendingMove).toEqual(phone.view.pendingMove);
  expect(restored.tv.view.pendingMove).toBeUndefined();
  ack(await restored.gm.send(resolve(pending.request, guard)));
  expect(token(restored.player, id)).toMatchObject({ ...end, movement: { spent: 10 } });
  expect(token(restored.gm, guard).actions?.reaction).toBe(true);
});

const cases = [
  ['grappled', true], ['restrained', true], ['paralyzed', false], ['petrified', false],
  ['stunned', false], ['unconscious', false],
] as const;

function condition(gm: Client, id: string, key: typeof cases[number][0] | null) {
  return gm.send({
    type: 'action', id, revision: actionsOf(token(gm, id)).revision, initiativeRevision: gm.view.initiative!.revision,
    change: { kind: 'conditions', conditions: key ? { [key]: true } : {}, fearSource: null },
  });
}

// PHB 2014 pp. 190, 195, 290–292. Having zero speed alone does not
// preclude reactions. Neither case may change the public route warning.
it.each(cases)('checks a guard’s reaction privately when %s', async (key, allowed) => {
  const { gm, player, other, tv, id, guard } = await encounter();
  const counts = () => [player, other, tv].map(client => client.traffic.length);
  const before = counts();
  ack(await condition(gm, guard, key));
  expect(counts()).toEqual(before);
  expect(player.view.riskyCells).toContain(coord(end));
  ack(await player.send(move(player)));
  const request = gm.view.pendingMove!.request;
  expect(player.view.pendingMove).toEqual({ id, request, at: end, cost: 10 });
  const waiting = counts();
  const response = await gm.send(resolve(request, guard));
  if (allowed) ack(response);
  else {
    expect(response).toEqual({ type: 'reject', reason: 'stale' });
    expect(counts()).toEqual(waiting);
    expect(gm.view.pendingMove?.request).toBe(request);
    expect(token(player, id)).toMatchObject({ ...start, movement: { spent: 0 } });
    ack(await gm.send(resolve(request)));
  }
  expect(actionsOf(token(gm, guard)).reaction).toBe(allowed);
  expect(token(player, id)).toMatchObject({ ...end, movement: { spent: 10 } });
  for (const client of [player, other, tv]) expect(JSON.stringify(client.traffic)).not.toContain(key);
});

// PHB 2014 pp. 190, 195, 292. Recheck at resolution, even when the
// condition changed after the move was proposed. GM corrections stay separate.
it('rejects a late stun without consuming either reaction and preserves explicit GM corrections', async () => {
  const { gm, player, other, tv, id, guard } = await encounter();
  const second = ack(await gm.send({ ...sentry, name: 'Второй', at: { x: 1, y: 3 } })).id!;
  ack(await player.send(move(player)));
  const request = gm.view.pendingMove!.request;
  const counts = () => [player, other, tv].map(client => client.traffic.length);
  const before = counts();
  ack(await condition(gm, second, 'stunned'));
  const both = resolve(request, guard, second);
  expect(await gm.send(both)).toMatchObject({ reason: 'stale' });
  for (const key of [guard, second]) expect(actionsOf(token(gm, key)).reaction).toBe(false);
  expect(token(gm, id)).toMatchObject({ ...start, movement: { spent: 0 } });
  ack(await act(gm, second, 'reaction'));
  expect(actionsOf(token(gm, second)).reaction).toBe(true);
  ack(await act(gm, second, 'restoreReaction'));
  expect(actionsOf(token(gm, second)).reaction).toBe(false);
  expect(await gm.send(both)).toMatchObject({ reason: 'stale' });
  ack(await condition(gm, second, null));
  expect(counts()).toEqual(before);
  expect(player.view.pendingMove?.request).toBe(request);
  ack(await gm.send(both));
  for (const key of [guard, second]) expect(actionsOf(token(gm, key)).reaction).toBe(true);
  expect(token(player, id)).toMatchObject({ ...end, movement: { spent: 10 } });
});
