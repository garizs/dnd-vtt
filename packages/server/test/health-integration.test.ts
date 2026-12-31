import { expect, it } from 'vitest';
import { actor, initial, type Command as Instruction } from '@garizs/dnd-core/engine/world';
import { library } from '@garizs/dnd-core/engine/library';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { battleMap } from '../src/battle-map.ts';
import type { Scene } from '../src/locations.ts';
import { colors, type Command } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
type HealthChange = Extract<Command, { type: 'health' }>['change'];
const hero = { name: 'Лия', speed: 30, color: colors[0] };
const mob = {
  type: 'add', name: 'Страж', speed: 30, color: colors[1], hp: 24, ac: 15,
  note: 'Только для ГМа', hidden: false, at: { x: 0, y: 0 },
} as const;

function token(client: Client, id: string) {
  const found = client.view.tokens.find(item => item.id === id);
  if (!found) throw Error(`Token ${id} missing from client view`);
  return found;
}

function health(client: Client, id: string, change: HealthChange) {
  return client.send({ type: 'health', id, revision: token(client, id).healthRevision ?? 0, change });
}

function deathSave(saves: { ok: number; fail: number; stable?: boolean } | undefined, face: number) {
  const unit = actor('hero', { hp: 0, maxHp: 20, failed: saves?.fail ?? 0, success: saves?.ok ?? 0,
    dead: saves?.fail === 3, stable: saves?.stable });
  const state = initial([unit], []);
  const scene: Scene = { id: 'room', name: 'Зал', tokens: [], map: null, music: null, blank: true, initiative: null, turn: null, revision: 0 };
  const world = { book: library(), state, map: battleMap(scene, state.actors) };
  const command: Instruction = { type: 'manual', actor: unit.id, change: { op: 'deathSave' } };
  const answers: Record<string, number[]> = {};
  let result = resolve(world, command, answers);
  if (result.kind === 'invalid') return;
  // После третьего успеха отдельно падает кость часов до сознания.
  for (let next = face; result.kind === 'ask'; next = 1) {
    answers[result.questions[0]!.key] = [next];
    result = resolve(world, command, answers);
  }
  if (result.kind !== 'done') throw Error('Спасбросок не принят');
  const after = applyChanges(state, result.changes).actors[unit.id]!;
  return { current: after.hp, saves: after.hp ? undefined :
    { ok: after.success, fail: after.failed, ...(after.stable && { stable: true }) } };
}

it('uses natural faces and stops on stabilization or death (PHB 2014 p. 197)', () => {
  expect(deathSave(undefined, 9)?.saves).toEqual({ ok: 0, fail: 1 });
  expect(deathSave(undefined, 10)?.saves).toEqual({ ok: 1, fail: 0 });
  const stable = deathSave({ ok: 2, fail: 2 }, 10)?.saves;
  expect(stable).toEqual({ stable: true, ok: 0, fail: 0 });
  expect(deathSave(stable, 1)).toBeUndefined();
  expect(deathSave({ ok: 1, fail: 2 }, 1)?.saves).toEqual({ ok: 1, fail: 3 });
  expect(deathSave({ ok: 0, fail: 3 }, 20)).toBeUndefined();
  expect(deathSave({ ok: 2, fail: 2 }, 20)).toEqual({ current: 1, saves: undefined });
});

it('shares a quick hero death roll with the owner and GM, and as an event with the shared screen, with stale protection and undo', async () => {
  const { gm, player, tv, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  ack(await health(player, id, { kind: 'set', max: 20, current: 2, temp: 0 }));
  expect(await health(gm, id, { kind: 'deathSave' })).toMatchObject({ type: 'reject' });
  ack(await health(gm, id, { kind: 'damage', amount: 2 }));
  const roll = { type: 'health', id, revision: 2, change: { kind: 'deathSave' } } as const;
  ack(await gm.send(roll));
  const face = token(gm, id).deathRoll!;
  expect(face).toBeGreaterThanOrEqual(1);
  expect(face).toBeLessThanOrEqual(20);
  expect(token(player, id).deathRoll).toBe(face);
  expect(token(player, id).deathSaves).toEqual(deathSave(undefined, face)?.saves);
  expect(JSON.stringify(tv.view)).not.toMatch(/deathRoll|deathSaves/);
  expect(tv.view.outcome!.results).toMatchObject([{ id, save: { total: face }, saved: face >= 10 }]);
  for (const client of [gm, player]) expect(client.view.outcome).toBeUndefined();
  expect(await player.send(roll)).toMatchObject({ type: 'reject', reason: 'stale' });
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(player, id).deathRoll).toBeUndefined();
  expect(token(player, id).deathSaves).toEqual({ ok: 0, fail: 0 });
  ack(await health(player, id, { kind: 'deathSave' }));
  expect(token(gm, id).deathRoll).toBeDefined();
});

it('applies damage to temporary HP first, caps healing and rejects stale health updates', async () => {
  const { gm, player, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  ack(await health(player, id, { kind: 'set', max: 20, current: 15, temp: 8 }));
  const revision = token(player, id).healthRevision!;
  const damage = { type: 'health', id, revision, change: { kind: 'damage', amount: 11 } } as const;
  ack(await player.send(damage));
  expect(token(player, id)).toMatchObject({ health: { max: 20, current: 12, temp: 0 }, healthRevision: revision + 1 });
  const afterDamage = structuredClone(token(gm, id));
  expect(await gm.send(damage)).toMatchObject({ type: 'reject', reason: 'stale' });
  expect(token(gm, id)).toEqual(afterDamage);

  ack(await health(gm, id, { kind: 'heal', amount: 99 }));
  expect(token(player, id).health).toEqual({ max: 20, current: 20, temp: 0 });
  ack(await health(player, id, { kind: 'temp', amount: 9 }));
  ack(await health(player, id, { kind: 'temp', amount: 3 }));
  expect(token(player, id).health?.temp).toBe(3);
  ack(await health(player, id, { kind: 'temp', amount: 0 }));
  expect(token(player, id).health?.temp).toBe(0);
  // PHB 2014 p. 197. One point less than instant death: the rest is still below the maximum.
  ack(await health(player, id, { kind: 'damage', amount: 39 }));
  expect(token(player, id).health).toEqual({ max: 20, current: 0, temp: 0 });
  expect(token(player, id).defeated).not.toBe(true);
  ack(await health(player, id, { kind: 'heal', amount: 5 }));
  expect(token(player, id).health?.current).toBe(5);

  const beforeClear = token(player, id).healthRevision!;
  ack(await health(player, id, { kind: 'clear' }));
  expect(token(player, id).health).toBeUndefined();
  expect(token(player, id).healthRevision).toBeGreaterThan(beforeClear);
  expect(await player.send({ type: 'health', id, revision: beforeClear, change: { kind: 'set', max: 20, current: 20, temp: 0 } }))
    .toMatchObject({ type: 'reject', reason: 'stale' });
});

it('validates health bounds and gives every copy of a mob independent health', async () => {
  const { gm } = await setup();
  const id = ack(await gm.send({ ...mob, count: 2 })).id!;
  const group = gm.view.tokens.slice(-2);
  expect(group.map(item => item.health)).toEqual([
    { max: 24, current: 24, temp: 0 }, { max: 24, current: 24, temp: 0 },
  ]);
  expect(group[0]!.id).toBe(id);
  const sibling = structuredClone(group[1]!);
  ack(await health(gm, id, { kind: 'damage', amount: 7 }));
  expect(token(gm, id).health?.current).toBe(17);
  expect(token(gm, sibling.id)).toEqual(sibling);

  const before = structuredClone(token(gm, id));
  for (const change of [
    { kind: 'set', max: 0, current: 0, temp: 0 },
    { kind: 'set', max: 10_000, current: 1, temp: 0 },
    { kind: 'set', max: 10, current: 11, temp: 0 },
    { kind: 'set', max: 10, current: -1, temp: 0 },
    { kind: 'set', max: 10, current: 1, temp: -1 },
    { kind: 'damage', amount: -1 },
    { kind: 'heal', amount: 1.5 },
    { kind: 'temp', amount: -1 },
  ] satisfies HealthChange[]) {
    expect(await health(gm, id, change)).toMatchObject({ type: 'reject', reason: 'invalid' });
    expect(token(gm, id)).toEqual(before);
  }
  ack(await health(gm, id, { kind: 'set', max: 9999, current: 9999, temp: 0 }));
  expect(token(gm, id).health?.max).toBe(9999);
});

it('sends exact health only to the GM and owner, and enforces health and defeat permissions', async () => {
  const { app, gm, player, tv, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  const other = await connect(app);
  const otherId = ack(await other.send({ type: 'join', code, ...hero, name: 'Кай' })).id!;
  const guest = await connect(app);
  const mobId = ack(await gm.send(mob)).id!;
  ack(await health(gm, id, { kind: 'set', max: 41, current: 32, temp: 7 }));
  ack(await health(other, otherId, { kind: 'set', max: 19, current: 17, temp: 4 }));
  ack(await health(gm, mobId, { kind: 'damage', amount: 6 }));

  for (const client of [other, guest, tv]) {
    expect(await client.send({ type: 'health', id, revision: token(gm, id).healthRevision ?? 0, change: { kind: 'damage', amount: 1 } }))
      .toMatchObject({ type: 'reject', reason: 'access' });
  }
  for (const target of [otherId, mobId]) {
    expect(await player.send({ type: 'health', id: target, revision: token(gm, target).healthRevision ?? 0, change: { kind: 'clear' } }))
      .toMatchObject({ type: 'reject', reason: 'access' });
  }
  for (const client of [player, other, tv, guest]) {
    expect(await client.send({ type: 'defeat', id, defeated: true }))
      .toMatchObject({ type: 'reject', reason: 'access' });
  }
  ack(await gm.send({ type: 'defeat', id, defeated: true }));
  ack(await gm.send({ type: 'defeat', id: mobId, defeated: true }));
  for (const client of [player, other, tv]) {
    expect(token(client, id).defeated).toBe(true);
    expect(token(client, mobId).defeated).toBe(true);
  }
  for (const [client, self] of [[player, id], [other, otherId]] as const) {
    expect(token(client, self).health).toEqual(token(gm, self).health);
    for (const message of client.traffic) {
      if (message.type !== 'view') continue;
      for (const item of message.view.tokens) {
        if (item.id === self) continue;
        expect(item.health).toBeUndefined();
        expect(item.healthRevision).toBeUndefined();
        expect(item.stats).toBeUndefined();
      }
    }
  }
  expect(JSON.stringify(tv.traffic)).not.toMatch(/"health"|"healthRevision"|"stats"|"hp"/);
  expect(token(gm, mobId).health).toEqual({ max: 24, current: 18, temp: 0 });
  expect(token(gm, id).health).toEqual({ max: 41, current: 32, temp: 7 });
});

it('skips defeated participants without losing initiative order or scores, and stops when all are defeated', async () => {
  const { gm, player, tv, code } = await setup();
  for (const item of [...gm.view.tokens]) ack(await gm.send({ type: 'remove', id: item.id }));
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  const first = ack(await gm.send(mob)).id!;
  const second = ack(await gm.send({ ...mob, name: 'Второй страж', at: { x: 1, y: 0 } })).id!;
  ack(await gm.send({ type: 'turn', id }));
  const order = [id, first, second];
  const scores = { [id]: 20, [first]: 14, [second]: 8 };
  ack(await gm.send({ type: 'initiative', order, scores, revision: gm.view.initiative!.revision }));
  ack(await gm.send({ type: 'defeat', id: second, defeated: true }));
  expect(gm.view.turn).toBe(id);
  expect(tv.view.initiative?.order).toEqual(order);
  ack(await gm.send({ type: 'defeat', id, defeated: true }));
  expect(gm.view.turn).toBe(first);
  expect(gm.view.initiative).toMatchObject({ order, scores });
  // With the only observer down the order still exists, but no enemy
  // is visible. Neither public projection may reveal the active enemy.
  for (const client of [player, tv]) {
    expect(client.view.initiative?.order).toEqual([id]);
    expect(client.view.turn).toBeNull();
  }
  const round = gm.view.initiative!.round;
  ack(await gm.send({ type: 'advance', id: first, revision: gm.view.initiative!.revision }));
  expect(gm.view.turn).toBe(first);
  expect(gm.view.initiative).toMatchObject({ order, scores, round: round + 1 });

  ack(await gm.send({ type: 'turn', id: null }));
  const from = { x: token(player, id).x, y: token(player, id).y };
  expect(await player.send({ type: 'move', id, turn: null, from, at: { x: 3, y: 4 } }))
    .toMatchObject({ type: 'reject', reason: 'access' });
  expect(token(player, id)).toMatchObject(from);
  ack(await gm.send({ type: 'defeat', id, defeated: false }));
  ack(await player.send({ type: 'move', id, turn: null, from, at: { x: 3, y: 4 } }));

  ack(await gm.send({ type: 'turn', id: first }));
  ack(await gm.send({ type: 'initiative', order, scores, revision: gm.view.initiative!.revision }));
  for (const client of [player, tv]) {
    expect(client.view.initiative?.order).toEqual(order);
    expect(client.view.turn).toBe(first);
  }
  ack(await gm.send({ type: 'advance', id: first, revision: gm.view.initiative!.revision }));
  expect(gm.view.turn).toBe(id);
  expect(gm.view.initiative).toMatchObject({ order, scores });
  ack(await gm.send({ type: 'defeat', id, defeated: true }));
  expect(gm.view.turn).toBe(first);
  ack(await gm.send({ type: 'defeat', id: first, defeated: true }));
  for (const client of [gm, player, tv]) {
    expect(client.view.turn).toBeNull();
    expect(client.view.initiative).toBeUndefined();
  }
});

it('shares hero health and defeat across locations, keeps mobs local and restores both after restart', async () => {
  const path = database();
  const initial = await setup(path);
  const { gm, player, code } = initial;
  const login = ack(await player.send({ type: 'join', code, ...hero }));
  const id = login.id!;
  const first = gm.view.activeId!;
  ack(await health(player, id, { kind: 'set', max: 30, current: 23, temp: 6 }));
  const firstMob = ack(await gm.send(mob)).id!;
  ack(await health(gm, firstMob, { kind: 'damage', amount: 9 }));
  ack(await gm.send({ type: 'defeat', id: firstMob, defeated: true }));
  const second = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  const draftHero = structuredClone(token(gm, id));
  expect(await health(gm, id, { kind: 'damage', amount: 10 }))
    .toMatchObject({ type: 'reject', reason: 'party' });
  expect(await gm.send({ type: 'defeat', id, defeated: true }))
    .toMatchObject({ type: 'reject', reason: 'party' });
  expect(token(gm, id)).toEqual(draftHero);
  const secondMob = ack(await gm.send({ ...mob, hp: 35 })).id!;
  ack(await health(gm, secondMob, { kind: 'damage', amount: 4 }));
  ack(await health(player, id, { kind: 'damage', amount: 8 }));
  expect(token(gm, id).health).toEqual({ max: 30, current: 21, temp: 0 });
  expect(player.view.tokens.some(item => item.id === secondMob)).toBe(false);
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(token(player, id).health).toEqual({ max: 30, current: 21, temp: 0 });
  ack(await gm.send({ type: 'defeat', id, defeated: true }));
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(token(gm, id).defeated).toBe(true);
  expect(token(gm, firstMob)).toMatchObject({ health: { max: 24, current: 15, temp: 0 }, defeated: true });
  expect(gm.view.tokens.some(item => item.id === secondMob)).toBe(false);
  const savedHero = structuredClone(token(player, id));
  const savedMob = structuredClone(token(gm, firstMob));
  await initial.app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: login.key! }));
  expect(token(restored.player, id)).toEqual(savedHero);
  expect(token(restored.gm, firstMob)).toEqual(savedMob);
  expect(JSON.stringify(restored.tv.traffic)).not.toMatch(/"health"|"healthRevision"/);
  ack(await restored.gm.send({ type: 'showScene', id: second }));
  expect(token(restored.player, id).health).toEqual(savedHero.health);
  expect(token(restored.player, id).defeated).toBe(true);
  expect(token(restored.gm, secondMob).health).toEqual({ max: 35, current: 31, temp: 0 });
  expect(restored.gm.view.tokens.some(item => item.id === firstMob)).toBe(false);
});
