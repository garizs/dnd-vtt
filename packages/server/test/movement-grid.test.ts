import { expect, it } from 'vitest';
import type { Scene } from '../src/locations.ts';
import { checkPendingMove, moveToken, playerMovement, resolveMove } from '../src/opportunities.ts';
import { ack, setup } from './table-fixture.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { planMove, riskyDestinations } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, type Token } from '@vtt/shared/table/protocol.ts';

const cell = (x: number, y = 0) => ({ x, y });
const hero: Token = {
  id: 'hero', name: 'Лия', kind: 'hero', x: 0, y: 0, color: colors[0], portrait: null,
  movement: { speed: 30, spent: 0 },
};

it('keeps the 16 × 9 default and confines a one-cell location to the origin', () => {
  const original = planMove([hero], hero, hero.id);
  expect(original.paths.size).toBe(16 * 9 - 1);
  expect(original.paths.get('P9')?.at).toEqual(cell(15, 8));
  const single = planMove([hero], hero, hero.id, cell(1), false, { cols: 1, rows: 1 });
  expect(single.reason).toBe('blocked');
  expect(single.paths.size).toBe(0);
  expect(single.reachable.size).toBe(0);
});

it('does not wrap invalid endpoints or occupants onto the next row', () => {
  const grid = { cols: 3, rows: 2 };
  const offBoard = { ...hero, id: 'other', x: 3 };
  for (const at of [cell(3), cell(-1, 1), cell(0, 2), cell(0, -1), cell(1.5, 0.5)]) {
    const plan = planMove([hero, offBoard], hero, hero.id, at, true, grid);
    expect(plan.reason).toBe('blocked');
    expect(plan.path).toBeUndefined();
    expect(plan.paths.size).toBe(5);
  }
  expect(planMove([offBoard], offBoard, null, cell(0, 1), false, grid).paths.size).toBe(0);
});

// PHB 2014 pp. 192, 195. Equal-cost detours can trigger different reactions.
it('keeps the original tie-break, but takes the other detour when a row disappears', () => {
  const actor = { ...hero, y: 1 };
  const obstacle: Token = { ...actor, id: 'obstacle', kind: 'mob', x: 1 };
  const guard = { ...obstacle, id: 'guard', x: 0, y: 3 };
  const target = cell(2, 1);
  const oldBoard = planMove([actor, obstacle, guard], actor, actor.id, target);
  expect(oldBoard.path?.cells).toEqual([cell(0, 1), cell(1, 2), target]);
  expect(oldBoard.exits).toEqual([{ id: guard.id, from: cell(1, 2), to: target }]);
  const narrow = planMove([actor, obstacle], actor, actor.id, target, false, { cols: 3, rows: 2 });
  expect(narrow.path?.cells).toEqual([cell(0, 1), cell(1), target]);
  expect(narrow.reachable.get('C2')?.cells).toEqual(narrow.path?.cells);
});

// PHB 2014 pp. 190–192. An ally costs an extra square and cannot be a destination.
it('continues a one-row search past the preview and the remaining movement budget', () => {
  const actor = { ...hero, x: 25, movement: { speed: 30, spent: 10 } };
  const ally = { ...hero, id: 'ally', x: 27 };
  const grid = { cols: 200, rows: 1 };
  const plan = planMove([actor, ally], actor, actor.id, cell(26), false, grid);
  expect(plan.path?.cells).toEqual([cell(25), cell(26)]);
  expect(plan.reachable.get('AA1')).toBe(plan.path);
  expect(plan.reachable.get('AC1')?.cost).toBe(20);
  expect(plan.reachable.has('AD1')).toBe(false);
  expect(plan.paths.get('AD1')?.cost).toBe(25);
  expect(plan.paths.get('GR1')?.cells).toHaveLength(175);
  expect(plan.paths.has('AB1')).toBe(false);
  expect(planMove([actor, ally], actor, actor.id, ally, false, grid).reason).toBe('occupied');
  const enemy: Token = { ...ally, kind: 'mob' };
  expect(planMove([actor, enemy], actor, actor.id, cell(28), false, grid).reason).toBe('blocked');
});

// PHB 2014 pp. 190–192, 195. The exit is on an ally's square where the
// actor cannot stop. Every reachable destination beyond it shares this risk.
it('warns about shared route prefixes without disclosing reactions or out-of-budget cells', () => {
  const grid = { cols: 200, rows: 1 };
  const actor = { ...hero, x: 24 };
  const ally = { ...hero, id: 'ally', x: 25 };
  const guard: Token = { ...hero, id: 'guard', kind: 'mob', x: 23 };
  const tokens = [actor, ally, guard];
  const plan = planMove(tokens, actor, actor.id, cell(30), true, grid);
  expect(plan.reason).toBe('range');
  expect(plan.exits).toEqual([{ id: guard.id, from: cell(24), to: cell(25) }]);
  const expected = ['AA1', 'AB1', 'AC1', 'AD1'];
  expect(riskyDestinations(tokens, actor, plan)).toEqual(expected);
  guard.actions = { ...actionsOf(guard), reaction: true };
  expect(riskyDestinations(tokens, actor, plan)).toEqual(expected);
  expect(riskyDestinations([{ ...guard, hidden: true }], actor, plan)).toEqual([]);
  expect(riskyDestinations([{ ...guard, defeated: true }], actor, plan)).toEqual([]);
  expect(riskyDestinations(tokens, { ...actor, actions: { ...actionsOf(actor), action: 'disengage' } }, plan))
    .toEqual([]);
});

// PHB 2014 p. 192. Diagonals cost one square, including at the far corner.
it('keeps a long preview separate from reachable cells on a 200 × 200 map', () => {
  const target = cell(199, 199);
  const plan = planMove([hero], hero, hero.id, target, false, { cols: 200, rows: 200 });
  expect(plan.reason).toBe('range');
  expect(plan.path?.cost).toBe(995);
  expect(plan.path?.cells).toEqual(Array.from({ length: 200 }, (_, i) => cell(i, i)));
  expect(plan.paths.size).toBe(39_999);
  expect(plan.paths.get('GR200')).toBe(plan.path);
  expect(plan.reachable.size).toBe(48);
  expect(plan.reachable.get('G7')?.cost).toBe(30);
  expect(plan.reachable.has('H8')).toBe(false);
});

// Four cells per row make each hex digit a row. The guard is on A2, the hero on A1.
function encounter(fog: string) {
  const actor = structuredClone(hero);
  const guard: Token = { ...hero, id: 'guard', kind: 'mob', y: 1 };
  const scene: Scene = {
    id: 'scene', name: 'Карта', blank: true, map: null, music: null, turn: actor.id,
    initiative: null, revision: 0, tokens: [actor, guard], grid: { ...defaultGrid, cols: 4, rows: 2 }, fog,
  };
  const move = {
    type: 'move', id: actor.id, turn: actor.id, from: cell(0), at: cell(2), revision: 0, initiativeRevision: 0,
  } as const;
  return { scene, actor, guard, move };
}

it('blocks fog before occupancy checks, including free movement and paths across a hidden cell', () => {
  const { scene, actor, guard, move } = encounter('b0'); // Only A1, C1 and D1 are revealed.
  for (const turn of [actor.id, null]) {
    scene.turn = turn;
    for (const occupant of [undefined, guard, { ...hero, id: 'ally' }]) {
      scene.tokens = occupant ? [actor, { ...occupant, ...cell(1) }] : [actor];
      for (const at of [cell(1), cell(2)]) {
        const plan = planMove(scene.tokens, actor, turn, at, false, scene.grid, scene.fog);
        expect(plan.reason).toBe('blocked');
        expect(plan.path).toBeUndefined();
        expect(plan.paths.size).toBe(0);
        expect(plan.reachable.size).toBe(0);
        expect(moveToken(scene, actor, { ...move, at, turn }, false, true)).toBe('blocked');
      }
    }
  }
  for (const fog of ['70', '00', 'bad-mask']) {
    expect(planMove([actor], actor, null, cell(1), false, scene.grid, fog).reason).toBe('blocked');
  }
});

// PHB 2014 pp. 192, 195. A hidden opponent cannot trigger an exit or change
// the preview even when its reach covers the hero's entire starting area.
it('ignores a guard under fog for both risk overlays and the server decision', () => {
  for (const reaction of [false, true]) {
    const { scene, actor, guard, move } = encounter('f0');
    guard.actions = { ...actionsOf(guard), reaction };
    const preview = { path: [cell(0), cell(1), cell(2)], cost: 10, risk: true };
    const plan = planMove(scene.tokens, actor, actor.id, move.at, true, scene.grid, scene.fog);
    expect(plan.exits).toEqual([]);
    expect(playerMovement(scene, actor.id)).toEqual({ riskyCells: [] });
    expect(moveToken(scene, actor, { ...move, preview }, false, true)).toBe('stale');
    expect(moveToken(scene, actor, { ...move, preview: { ...preview, risk: false } }, false, true)).toBeUndefined();
    expect(scene.pendingMove).toBeUndefined();
    expect(actor).toMatchObject({ x: 2, movement: { spent: 10 } });
  }
});

it('rejects a stale same-cost preview and rechecks a player detour with the current fog', () => {
  const { scene, actor, guard, move } = encounter('bc'); // B1 is closed, B2 is open.
  const preview = { path: [cell(0), cell(1), cell(2)], cost: 10, risk: true };
  expect(moveToken(scene, actor, { ...move, preview }, false, true)).toBe('stale');
  const path = [cell(0), cell(1, 1), cell(2)];
  expect(moveToken(scene, actor, { ...move, preview: { ...preview, path } }, false, true)).toBeUndefined();
  checkPendingMove(scene);
  expect(scene.pendingMove).toMatchObject({ path, wasPlayer: true, exits: [{ id: guard.id }] });
  const request = scene.pendingMove!.request;
  expect(playerMovement(scene, actor.id)).toEqual({ pendingMove: { request, id: actor.id, at: move.at, cost: 10 } });
  scene.fog = 'b4'; // Same path, but the guard is now under fog.
  expect(resolveMove(scene, { type: 'resolveMove', request, reactions: [guard.id] })).toBe('stale');
  expect(scene.pendingMove).toBeUndefined();
  expect(actor).toMatchObject({ x: 0, movement: { spent: 0 } });
  expect(actionsOf(guard).reaction).toBe(false);
});

it('keeps a GM move through fog private and allows manual relocation', () => {
  const { scene, actor, move } = encounter('c0');
  expect(moveToken(scene, actor, move, true, true)).toBeUndefined();
  checkPendingMove(scene);
  expect(scene.pendingMove?.wasPlayer).toBe(false);
  expect(playerMovement(scene, actor.id)).toEqual({ riskyCells: [] });
  const request = scene.pendingMove!.request;
  expect(resolveMove(scene, { type: 'resolveMove', request, reactions: [] })).toBeUndefined();
  expect(actor).toMatchObject({ x: 2, movement: { spent: 10 } });
  const relocate = { ...move, from: move.at, at: cell(3), relocate: true, revision: actionsOf(actor).revision };
  expect(moveToken(scene, actor, relocate, true, true)).toBeUndefined();
  expect(actor).toMatchObject({ x: 3, movement: { spent: 10 } });
});

it('sends no hidden guard, GM reaction request or occupancy clue to the phone and TV', async () => {
  const { gm, player, tv, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, name: hero.name, color: hero.color, speed: 30 })).id!;
  const empty = cell(0, 4), occupied = cell(1, 4), from = cell(2, 4), at = cell(3, 4);
  const mask = paintFog(undefined, defaultGrid, { kind: 'rect', points: [empty, occupied], radius: 0 }, false);
  ack(await gm.send({ type: 'fog', mask, revision: 0, mapRevision: 0, context: gm.view.locationId }));
  const guard = ack(await gm.send({
    type: 'add', name: 'Тайный страж', speed: 30, color: colors[1], at: occupied,
    hidden: false, hp: 20, ac: null, note: '',
  })).id!;
  ack(await gm.send({ type: 'turn', id }));
  const move = () => ({
    type: 'move', id, turn: id, from, at, context: player.view.locationId,
    revision: actionsOf(player.view.tokens.find(t => t.id === id)!).revision,
    initiativeRevision: player.view.initiative!.revision,
  } as const);
  for (const destination of [occupied, empty]) {
    expect(await player.send({ ...move(), at: destination })).toEqual({ type: 'reject', reason: 'blocked' });
  }
  const counts = [player.traffic.length, tv.traffic.length];
  ack(await gm.send({
    type: 'action', id: guard, revision: actionsOf(gm.view.tokens.find(t => t.id === guard)!).revision,
    initiativeRevision: gm.view.initiative!.revision, change: { kind: 'reaction' },
  }));
  expect([player.traffic.length, tv.traffic.length]).toEqual(counts);
  ack(await gm.send(move()));
  const request = gm.view.pendingMove!.request;
  ack(await gm.send({ type: 'cancelMove', request, id }));
  ack(await player.send({ ...move(), preview: { path: [from, at], cost: 5, risk: false } }));
  expect(gm.view.pendingMove).toBeUndefined();
  expect(player.view.tokens.find(t => t.id === id)).toMatchObject(at);
  for (const client of [player, tv]) {
    const traffic = JSON.stringify(client.traffic);
    expect(traffic).not.toContain(guard);
    expect(traffic).not.toContain(request);
    expect(traffic).not.toMatch(/Тайный страж|"pendingMove"/);
    for (const message of client.traffic) {
      if (message.type === 'view') expect(message.view.riskyCells ?? []).not.toContain('D5');
    }
  }
});
