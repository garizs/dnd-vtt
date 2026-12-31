import { battle } from './battle-fixture.ts';
import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { actionsOf, type ActionChange } from '@vtt/shared/table/actions.ts';
import { isProne } from '@vtt/shared/table/effects.ts';
import { colors } from '@vtt/shared/table/protocol.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const hero = { name: 'Лия', speed: 30, color: colors[0] };
const fresh = { action: null, bonus: false, reaction: false };

async function combat() {
  const table = await setup();
  const { player, code, gm } = table;
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  ack(await gm.send({ type: 'turn', id }));
  // The leader is hidden. He acts last, unseen by the players.
  const [, guard, wolf, leader] = gm.view.initiative!.order;
  return { ...table, id, guard: guard!, wolf: wolf!, leader: leader! };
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

it('tracks object interaction privately across turn, restart, correction and undo', async () => {
  // PHB 2014 p. 190.
  const path = database();
  const { app, player, gm, code, tv } = await setup(path);
  const login = ack(await player.send({ type: 'join', code, ...hero }));
  const id = login.id!;
  ack(await gm.send({ type: 'turn', id }));
  await use(player, id, { kind: 'interact' });
  await use(gm, id, { kind: 'restoreInteract' });
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  await advance(player);
  expect(player.view.turn).not.toBe(id);
  expect(JSON.stringify(tv.traffic)).not.toMatch(/"interaction"/);
  await app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: login.key! }));
  expect(token(next.player, id).actions).toMatchObject({ interaction: true, reaction: false });
  expect(JSON.stringify(next.tv.traffic)).not.toMatch(/"interaction"/);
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
  const { gm, player, id, guard, wolf, leader } = await combat();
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
  expect(gm.view.turn).toBe(leader);
  expect(player.view).toMatchObject({ turn: null, masterTurn: true, initiative: { round: 1 } });
  await advance(gm);
  expect(player.view.turn).toBe(id);
  expect(player.view.initiative?.round).toBe(2);
  expect(actionsOf(token(player, id))).toMatchObject(fresh);
  expect(token(gm, wolf).actions?.action).toBe('used');
  await use(player, id, { kind: 'bonus' });
  await advance(player);
  await advance(gm);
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

it('treats removing the active mob as a turn boundary, while a hidden one keeps the turn', async () => {
  const { gm, player, id, guard, wolf, leader } = await combat();
  await advance(player);
  await use(player, id, { kind: 'reaction' });
  await use(gm, wolf, { kind: 'reaction' });
  ack(await gm.send({ type: 'hide', id: guard, hidden: true }));
  expect(gm.view.turn).toBe(guard);
  expect(player.view).toMatchObject({ turn: null, masterTurn: true });
  expect(token(gm, wolf).actions?.reaction).toBe(true);
  await advance(gm);
  expect(gm.view.turn).toBe(wolf);
  expect(player.view.masterTurn).toBeUndefined();
  expect(actionsOf(token(gm, wolf))).toMatchObject(fresh);
  expect(token(player, id).actions?.reaction).toBe(true);
  ack(await gm.send({ type: 'remove', id: wolf }));
  expect(gm.view.turn).toBe(leader);
  await advance(gm);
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
  expect(isProne(token(gm, id))).toBe(true);
  await use(player, id, { kind: 'dash' });
  await use(player, id, { kind: 'stand' });
  expect(token(player, id)).toMatchObject({ movement: { spent: 35 } });
  expect(isProne(token(player, id))).toBe(false);
  await use(gm, id, { kind: 'prone' });
  await use(gm, id, { kind: 'upright' });
  expect(token(player, id)).toMatchObject({ movement: { spent: 35 } });
  expect(isProne(token(player, id))).toBe(false);
});

it('keeps actions local to a scene through sorting, a handout, the curtain and switching maps', async () => {
  const { gm, player, id, guard, wolf, leader } = await combat();
  const first = gm.view.locationId!;
  await use(player, id, { kind: 'dash' });
  await use(player, id, { kind: 'bonus' });
  const before = token(player, id);
  const beforeSort = preview(player, 4);
  ack(await gm.send({
    type: 'initiative', revision: gm.view.initiative!.revision, order: [wolf, id, guard, leader], scores: { [wolf]: 18 },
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
  // Ход и цена остались у первой карты. Прибавка «Рывка» кончилась, когда герой вступил в другой бой.
  const { effects: _dash, ...paid } = before;
  expect(token(player, id)).toEqual(paid);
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

it('keeps resources spent mid-turn when the hero moves to another phone and the program restarts', async () => {
  const path = database();
  const { app, gm, player, code } = await setup(path);
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  ack(await gm.send({ type: 'turn', id }));
  ack(await player.send(preview(player, token(player, id).x + 2)));
  await use(player, id, { kind: 'dash' });
  await use(player, id, { kind: 'reaction' });
  expect(token(player, id).movement?.spent).toBe(10);
  const before = player.view;
  const phone = await connect(app);
  const replacement = ack(await phone.send({ type: 'returnHero', code, nickname: hero.name }));
  expect(phone.view).toEqual(before);
  expect(await player.send(action(phone, id, { kind: 'bonus' }))).toMatchObject({ reason: 'access' });
  await app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: replacement.key! }));
  expect(restored.player.view).toEqual(before);
  expect(await restored.player.send(action(restored.player, id, { kind: 'reaction' }))).toMatchObject({ reason: 'access' });
  expect(JSON.stringify(restored.tv.traffic)).not.toContain('"actions"');
});

// XGE RU, с. 42 и PHB RU, с. 165.
it.each([['drunken-master-tipsy-sway#0', 5], ['feat:athlete#0', 5]] as const)
  ('К-1. Вставание по карточке %s на телефоне и отмена мастером', async (ability, feet) => {
    const { player, gm, hero, turn } = await battle({ more: { level: 6, abilities: [
      { id: ability, key: ability.split('#')[0]!, economy: ability.endsWith('#0') ? 'passive' : 'reaction', cost: null, perTurn: null, addsAction: false, grants: 0 },
    ] } });
    await turn(hero);
    await use(player, hero, { kind: 'prone' });
    await use(player, hero, { kind: 'stand' });
    for (const owner of [gm, player]) expect([token(owner, hero).movement!.spent, isProne(token(owner, hero))]).toEqual([feet, false]);
    ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
    expect([token(player, hero).movement!.spent, isProne(token(player, hero))]).toEqual([0, true]);
    await use(gm, hero, { kind: 'stand' });
    expect(token(player, hero).movement!.spent).toBe(feet);
  });

// PHB RU, с. 97, 165.
it.each(['second-story-work#0', 'feat:athlete#0'])('К-1. Лазание по карточке %s без дополнительной цены', async ability => {
  const { gm, player, hero, turn } = await battle({ more: { abilities: [
    { id: ability, key: ability.split('#')[0]!, economy: 'passive', cost: null, perTurn: null, addsAction: false, grants: 0 },
  ] } });
  await turn(hero);
  await use(player, hero, { kind: 'mode', mode: 'climb' });
  for (const client of [player, gm]) {
    const movement = token(client, hero).movement!;
    expect(movement).toMatchObject({ mode: 'climb', freeClimb: true });
    expect(movement.quickRise).toBe(ability === 'feat:athlete#0' ? true : undefined);
  }
});
