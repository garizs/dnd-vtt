import { fromFlags } from '@garizs/dnd-core/legacy';
import { expect, it } from 'vitest';
import { actionsOf } from './actions.ts';
import { planMove, reachExits, riskyDestinations } from './movement.ts';
import { colors, type Token } from './protocol.ts';

const hero: Token = {
  name: 'Лия', kind: 'hero', id: 'hero', x: 0, y: 0, portrait: null, color: colors[0],
  movement: { speed: 30, spent: 0 },
};
const enemy: Token = { ...hero, kind: 'mob', id: 'guard', name: 'Страж', x: 1, y: 1 };
const cell = (x: number, y = 0) => ({ x, y });

// PHB 2014 pp. 192, 195 / SRD 5.1 p. 95. Each square including a diagonal
// measures 5 ft. The first step from inside reach to outside triggers the warning.
it('checks every step, including a return into reach, and prompts once per opponent', () => {
  const actor = { ...hero, y: 1 };
  const guard = { ...enemy, y: 2 };
  const blocker = { ...enemy, id: 'wolf' };
  const destination = cell(2, 1);
  const detour = cell(1);
  const plan = planMove([actor, guard, blocker], actor, actor.id, destination);
  expect(plan.path?.cells).toEqual([cell(0, 1), detour, destination]);
  expect(plan.exits).toEqual([{ id: guard.id, from: cell(0, 1), to: detour }]);
  expect(reachExits([guard], actor, [actor, detour, destination, detour])).toEqual(plan.exits);
  expect(reachExits([guard], actor, [detour, destination])).toEqual([]);
});

it('orders exits by route, including opponents met after the first step', () => {
  const later = { ...enemy, id: 'wolf', x: 4 };
  const plan = planMove([hero, later, enemy], hero, hero.id, cell(6));
  expect(plan.exits).toEqual([
    { id: enemy.id, from: cell(2), to: cell(3) },
    { id: later.id, from: cell(5), to: cell(6) },
  ]);
});

it('uses each creature’s reach on diagonals regardless of movement cost', () => {
  const crawling = { ...hero, effects: fromFlags(hero.id, { prone: true }) };
  const guard = { ...enemy, x: 0, y: 1, reach: 10 };
  const destination = cell(3, 3);
  const plan = planMove([crawling, guard], crawling, hero.id, destination);
  expect(plan.path?.cost).toBe(30);
  expect(plan.exits).toEqual([{ id: guard.id, from: cell(2, 2), to: destination }]);
  expect(planMove([{ ...guard, reach: 15 }], hero, hero.id, destination).exits).toEqual([]);
});

it('ignores allies, hidden and defeated tokens without revealing spent reactions or token fields', () => {
  const guard = { ...enemy, x: 0 };
  const cells = [hero, cell(1), cell(2)];
  for (const t of [{ ...guard, hidden: true }, { ...guard, defeated: true }, { ...guard, kind: 'hero' as const }]) {
    expect(reachExits([t], hero, cells)).toEqual([]);
  }
  const spent = { ...guard, actions: { ...actionsOf(guard), reaction: true } };
  expect(reachExits([spent], hero, cells)).toEqual(reachExits([guard], hero, cells));
  const mob = { ...enemy, stats: { ac: 12, note: 'Тайна' } };
  const plan = planMove([hero, mob], mob, mob.id, cell(2, 1));
  expect(plan.path?.cells).toEqual([cell(1, 1), cell(2, 1)]);
  expect(reachExits([hero], mob, [mob, cell(2, 1)])).toEqual([
    { id: hero.id, from: cell(1, 1), to: cell(2, 1) },
  ]);
});

it('only prompts for valid moves in combat and respects Disengage (PHB 2014 p. 192)', () => {
  const dest = cell(3);
  const tokens = [hero, enemy];
  expect(planMove(tokens, hero, null, dest).exits).toEqual([]);
  expect(planMove(tokens, hero, enemy.id, dest).exits).toEqual([]);
  expect(planMove(tokens, hero, hero.id, cell(7)).exits).toEqual([]);
  const disengaged = { ...hero, actions: { ...actionsOf(hero), action: 'disengage' as const } };
  const plan = planMove(tokens, disengaged, hero.id, dest);
  expect(plan.exits).toEqual([]);
  expect(plan.path?.cells).toEqual(planMove(tokens, hero, hero.id, dest).path?.cells);
});

// PHB 2014 pp. 191–192, 195 / SRD 5.1 p. 95. The Medium mover can
// pass through a Tiny enemy. A printed 0 ft reach covers only that square.
it('distinguishes zero reach from the five-foot default on a pass through an enemy', () => {
  const tiny: Token = { ...enemy, ...cell(1), figure: { size: 'tiny', side: 'enemy', facing: 0 } };
  const route = (reach?: number) => planMove([hero, { ...tiny, reach }], hero, hero.id,
    cell(2), false, { cols: 3, rows: 1 });
  const zero = route(0);
  expect(zero.path?.cells).toEqual([cell(0), cell(1), cell(2)]);
  expect(zero.path?.cost).toBe(15);
  expect(zero.exits).toEqual([{ id: tiny.id, from: cell(1), to: cell(2) }]);
  expect(route(5).exits).toEqual([]);
  expect(route().exits).toEqual([]);
});

// SRD 5.1 pp. 372, 377, 385. The GM's line and the red cells must not promise a blow that will not come.
it('shows no danger to whoever has Flyby and flies, and the usual one on foot or lying', () => {
  const owl: Token = { ...enemy, id: 'owl', x: 0, y: 1, movement: { speed: 30, spent: 0, speeds: { fly: 60 }, mode: 'fly' } };
  const risk = (actor: Token, flyby?: string[]) => {
    const plan = planMove([hero, actor], actor, actor.id, cell(0, 3), false, undefined, undefined, { flyby });
    return [plan.exits.length, riskyDestinations([hero, actor], actor, plan).includes('A4')];
  };
  expect(risk(owl, ['owl'])).toEqual([0, false]);
  expect(risk(owl)).toEqual([1, true]);
  expect(risk({ ...owl, movement: { ...owl.movement!, mode: 'walk' } }, ['owl'])).toEqual([1, true]);
  expect(risk({ ...owl, effects: fromFlags(owl.id, { prone: true }) }, ['owl'])).toEqual([1, true]);
});
