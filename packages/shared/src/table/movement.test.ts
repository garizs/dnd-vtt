import { condition } from '@garizs/dnd-core/active';
import { expect, it } from 'vitest';
import { planMove } from './movement.ts';
import { colors, type Token } from './protocol.ts';

const actor: Token = {
  name: 'Лия', kind: 'hero', x: 0, y: 0, id: 'hero', portrait: null, color: colors[0],
  movement: { speed: 30, spent: 0 },
};

it('uses 5 feet per square, including diagonals (PHB 2014 p. 192)', () => {
  const plan = planMove([actor], actor, actor.id, { x: 3, y: 3 });
  expect(plan.paths.get('G1')!.cost).toBe(30);
  expect(plan.path!.cost).toBe(15);
  expect(plan.path!.cells).toHaveLength(4);
  expect(planMove([actor], actor, actor.id, { x: 7, y: 1 }).reason).toBe('range');
});

it('finds a detour, treats allies as difficult terrain and ignores hidden mobs (PHB 2014 pp. 190–191)', () => {
  const enemy: Token = { ...actor, id: 'enemy', x: 1, kind: 'mob' };
  const ally: Token = { ...actor, id: 'ally', y: 1 };
  const corner: Token = { ...enemy, id: 'corner', y: 1 };
  const plan = (...tokens: Token[]) => planMove([actor, ...tokens], actor, actor.id, { x: 2, y: 0 });
  expect(plan(enemy).path!.cells[1]).toEqual({ x: 1, y: 1 });
  expect(plan(enemy, corner, ally).path!.cost).toBe(25);
  expect(plan(enemy, corner, { ...ally, kind: 'mob' }).reason).toBe('blocked');
  expect(plan({ ...enemy, hidden: true }).path).toEqual(plan().path);
  expect(planMove([actor, ally], actor, actor.id, ally).reason).toBe('occupied');
});

it('nobody is warned of a foe who visibly cannot react, and a secret state gives nothing away (PHB RU pp. 190, 290)', () => {
  const stunned = { ...condition('stunned'), uid: 's', on: 'foe', power: 0, since: { round: 0, turn: '', n: 0 } };
  const exits = (more: Partial<Token>) => {
    const foe: Token = { ...actor, movement: undefined, id: 'foe', x: 1, kind: 'mob', ...more };
    return planMove([actor, foe], actor, actor.id, { x: 0, y: 3 }).exits.map(({ id }) => id);
  };
  expect(exits({})).toEqual(['foe']);
  expect(exits({ effects: [stunned] })).toEqual([]);
  // The same on a phone, which gets only the states.
  expect(exits({ states: ['prone', 'unconscious'] })).toEqual([]);
  expect(exits({ states: ['prone'] })).toEqual(['foe']);
  expect(exits({ effects: [{ ...stunned, hide: 'gm' }] })).toEqual(['foe']);
});
