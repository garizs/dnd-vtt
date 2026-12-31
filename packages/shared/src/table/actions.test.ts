import { expect, it } from 'vitest';
import { fromFlags } from '@garizs/dnd-core/legacy';
import { actionsOf, canStandUp, standCost, standPrice } from './actions.ts';
import { planMove } from './movement.ts';
import { colors, type Token } from './protocol.ts';

function actor(speed = 30): Token {
  return {
    id: 'a', name: 'Лия', kind: 'hero', x: 0, y: 0, color: colors[0], portrait: null,
    movement: { speed, spent: 0 },
  };
}

it('recalculates Dash after a speed change without refunding distance (PHB 2014 p. 192)', () => {
  const a = actor();
  a.movement!.spent = 25;
  a.actions = { ...actionsOf(a), action: 'dash' };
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

it('adds the costs of crawling and difficult terrain (PHB 2014 pp. 190–191)', () => {
  const a = actor(), dest = { x: 2, y: 0 };
  const ally = { ...actor(), id: 'b', x: 1 };
  const enemy = { ...actor(), id: 'c', y: 1, x: 1, kind: 'mob' as const };
  a.effects = fromFlags(a.id, { prone: true });
  expect(planMove([a], a, a.id, dest).path?.cost).toBe(20);
  expect(planMove([a, ally, enemy], a, a.id, dest).path?.cost).toBe(25);
});

it('rounds standing down, allows exact payment and forbids standing at speed zero (PHB 2014 pp. 7, 190–191)', () => {
  expect(standCost(25)).toBe(12);
  const a = actor(0);
  a.effects = fromFlags(a.id, { prone: true });
  expect(canStandUp(a)).toBe(false);
  a.movement = { speed: 1, spent: 5 };
  expect(canStandUp(a)).toBe(false);
  a.movement = { speed: 25, spent: 13 };
  expect(canStandUp(a)).toBe(true);
});

// XGE RU, с. 42, PHB RU, с. 165.
it('Быстрое вставание требует ровно 5 футов и не обходит скорость 0', () => {
  const a = actor(40);
  a.effects = fromFlags(a.id, { prone: true });
  Object.assign(a.movement!, { quickRise: true, spent: 36 });
  expect(standPrice(a)).toBe(5);
  expect(canStandUp(a)).toBe(false);
  a.movement!.spent = 35;
  expect(canStandUp(a)).toBe(true);
  Object.assign(a.movement!, { speed: 0, spent: 0 });
  expect(canStandUp(a)).toBe(false);
});
