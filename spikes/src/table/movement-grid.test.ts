import { expect, it } from 'vitest';
import { actionsOf } from './actions.ts';
import { planMove, riskyDestinations } from './movement.ts';
import { colors, type Token } from './protocol.ts';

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
