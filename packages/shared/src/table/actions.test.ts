import { expect, it } from 'vitest';
import { actionChange, actionsOf, applyAction, beginTurn, standCost } from './actions.ts';
import { planMove } from './movement.ts';
import { colors, type Token } from './protocol.ts';

function actor(speed = 30): Token {
  return {
    id: 'a', name: 'Лия', kind: 'hero', x: 0, y: 0, color: colors[0], portrait: null,
    movement: { speed, spent: 0 },
  };
}

it('tracks one action, bonus and reaction independently (PHB 2014 pp. 189–190)', () => {
  const a = actor();
  for (const kind of ['bonus', 'action', 'reaction'] as const) {
    expect(applyAction(a, a.id, false, { kind })).toBeUndefined();
    const before = structuredClone(a);
    expect(applyAction(a, a.id, false, { kind })).toBe('access');
    expect(a).toEqual(before);
  }
  expect(actionsOf(a)).toMatchObject({ action: 'used', bonus: true, reaction: true });
  expect(applyAction(a, 'b', true, { kind: 'restoreBonus' })).toBeUndefined();
  expect(actionsOf(a)).toMatchObject({ action: 'used', bonus: false, reaction: true });
  expect(applyAction(a, 'b', false, { kind: 'bonus' })).toBe('access');
});

it('uses the same action for Dash and Disengage (PHB 2014 p. 192)', () => {
  const a = actor();
  for (const kind of ['action', 'dash', 'disengage'] as const) {
    beginTurn(a);
    expect(applyAction(a, a.id, false, { kind })).toBeUndefined();
    for (const other of ['action', 'dash', 'disengage'] as const) {
      expect(applyAction(a, a.id, false, { kind: other })).toBe('access');
    }
    expect(actionsOf(a).action).toBe(kind === 'action' ? 'used' : kind);
    expect(planMove([a], a, a.id).budget).toBe(kind === 'dash' ? 60 : 30);
    expect(applyAction(a, a.id, false, { kind: 'bonus' })).toBeUndefined();
  }
});

it('recalculates Dash after a speed change without refunding distance (PHB 2014 p. 192)', () => {
  const a = actor();
  a.movement!.spent = 25;
  applyAction(a, a.id, false, { kind: 'dash' });
  const plan = () => planMove([a], a, a.id, { x: 7, y: 0 });
  expect(plan()).toMatchObject({ budget: 60, remaining: 35, path: { cost: 35 } });
  expect(plan().reason).toBeUndefined();
  a.movement!.speed = 10;
  expect(plan()).toMatchObject({ budget: 20, remaining: 0, reason: 'range' });
  a.movement!.speed = 25;
  expect(plan().remaining).toBe(25);
  expect(planMove([a], a, 'b').budget).toBe(25);
  expect(planMove([a], a, null).budget).toBe(25);
});

it('adds the costs of crawling and difficult terrain, retaining prone across turns (PHB 2014 pp. 190–191)', () => {
  const a = actor();
  const ally = { ...actor(), id: 'b', x: 1 };
  const enemy = { ...actor(), id: 'c', y: 1, x: 1, kind: 'mob' as const };
  applyAction(a, a.id, false, { kind: 'prone' });
  beginTurn(a);
  expect(actionsOf(a).prone).toBe(true);
  const dest = { x: 2, y: 0 };
  expect(planMove([a], a, a.id, dest).path?.cost).toBe(20);
  expect(planMove([a, ally, enemy], a, a.id, dest).path?.cost).toBe(25);
  expect(applyAction(a, a.id, false, { kind: 'stand' })).toBeUndefined();
  expect(planMove([a], a, a.id, dest)).toMatchObject({ remaining: 15, path: { cost: 10 } });
});

it('rounds standing down, allows exact payment and forbids standing at speed zero (PHB 2014 pp. 7, 190–191)', () => {
  expect(standCost(25)).toBe(12);
  const a = actor(0);
  applyAction(a, a.id, true, { kind: 'prone' });
  expect(applyAction(a, a.id, false, { kind: 'stand' })).toBe('range');
  a.movement = { speed: 1, spent: 5 };
  expect(applyAction(a, a.id, false, { kind: 'stand' })).toBe('range');
  a.movement = { speed: 25, spent: 13 };
  expect(applyAction(a, a.id, false, { kind: 'stand' })).toBeUndefined();
  expect(a.movement.spent).toBe(25);
  expect(actionsOf(a)).toMatchObject({ action: null, prone: false });
});

it('tracks a free interaction separately and lets only the GM restore it (PHB 2014 pp. 190, 193)', () => {
  const a = actor();
  const use = actionChange.parse({ kind: 'interact' });
  const restore = actionChange.parse({ kind: 'restoreInteract' });
  expect(applyAction(a, null, true, use)).toBe('access');
  expect(applyAction(a, 'b', false, use)).toBe('access');
  expect(applyAction(a, a.id, true, restore)).toBe('access');
  expect(a.actions).toBeUndefined();
  expect(applyAction(a, a.id, false, use)).toBeUndefined();
  expect(a.actions).toMatchObject({ action: null, interaction: true, revision: 1 });
  expect(applyAction(a, a.id, false, use)).toBe('access');
  expect(applyAction(a, a.id, false, restore)).toBe('access');
  expect(applyAction(a, a.id, false, { kind: 'dash' })).toBeUndefined();
  expect(applyAction(a, 'b', true, restore)).toBeUndefined();
  expect(a.actions).not.toHaveProperty('interaction');
  expect(applyAction(a, a.id, false, use)).toBeUndefined();
  expect(a.actions).toMatchObject({ action: 'dash', interaction: true, revision: 4 });
  beginTurn(a);
  expect(a.actions).toEqual({ ...actionsOf(actor()), revision: 5 });
});

it('readies on the owner’s turn and spends one reaction on release (PHB 2014 pp. 190, 193)', () => {
  const a = actor();
  const ready = actionChange.parse({ kind: 'ready' });
  const release = actionChange.parse({ kind: 'release' });
  expect(applyAction(a, null, false, ready)).toBe('access');
  expect(applyAction(a, 'b', false, ready)).toBe('access');
  expect(applyAction(a, a.id, true, release)).toBe('access');
  expect(applyAction(a, a.id, false, ready)).toBeUndefined();
  expect(a.actions).toMatchObject({ action: 'used', ready: 'pending', reaction: false, revision: 1 });
  const before = structuredClone(a);
  expect(applyAction(a, a.id, false, { kind: 'dash' })).toBe('access');
  expect(applyAction(a, null, false, release)).toBe('access');
  expect(a).toStrictEqual(before);
  expect(applyAction(a, 'b', false, release)).toBeUndefined();
  expect(a.actions).toMatchObject({ action: 'used', ready: 'released', reaction: true, revision: 2 });
  expect(applyAction(a, 'b', true, release)).toBe('access');
  expect(applyAction(a, 'b', false, { kind: 'reaction' })).toBe('access');
  expect(applyAction(a, 'b', false, { kind: 'restoreReaction' })).toBe('access');
  expect(applyAction(a, 'b', true, { kind: 'restoreReaction' })).toBeUndefined();
  expect(a.actions).toMatchObject({ ready: 'pending', reaction: false, revision: 3 });
  expect(applyAction(a, a.id, false, release)).toBeUndefined();
  expect(applyAction(a, 'b', true, { kind: 'restoreAction' })).toBeUndefined();
  expect(a.actions).toEqual({ ...actionsOf(actor()), reaction: true, revision: 5 });
});

it('prevents release after another reaction and expires unused Ready on the next turn (PHB 2014 p. 193)', () => {
  const a = actor();
  expect(applyAction(a, a.id, false, { kind: 'ready' })).toBeUndefined();
  expect(applyAction(a, 'b', true, { kind: 'reaction' })).toBeUndefined();
  expect(applyAction(a, 'b', false, { kind: 'release' })).toBe('access');
  expect(a.actions).toMatchObject({ ready: 'pending', reaction: true, revision: 2 });
  expect(applyAction(a, 'b', true, { kind: 'restoreReaction' })).toBeUndefined();
  expect(a.actions).toMatchObject({ ready: 'pending', reaction: false });
  expect(applyAction({ ...a, defeated: true }, 'b', true, { kind: 'release' })).toBe('access');
  beginTurn(a);
  expect(a.actions).toEqual({ ...actionsOf(actor()), revision: 4 });
  expect(applyAction(a, a.id, false, { kind: 'release' })).toBe('access');
});
