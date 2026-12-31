import { fromFlags } from '@garizs/dnd-core/legacy';
import { expect, it } from 'vitest';
import { actionsOf, movementBudget } from './actions.ts';
import { compileWalls } from './barriers.ts';
import { distance } from './distance.ts';
import { paintFog } from './fog.ts';
import { figure, footprint, span } from './footprint.ts';
import { planMove, riskyDestinations, type RouteOptions } from './movement.ts';
import { colors, type Token } from './protocol.ts';

const cell = (x: number, y = 0) => ({ x, y });
const hero: Token = {
  id: 'hero', name: 'Лия', kind: 'hero', x: 0, y: 0, color: colors[0], portrait: null,
  movement: { speed: 30, spent: 0 },
};
const grid = { cols: 3, rows: 3 };

// PHB 2014 pp. 191–192 / SRD 5.1 p. 92. Check the physical dimensions
// independently of the pathfinder. Tiny shares one anchor by agreement (§6).
it('places every size on the five-foot grid, including custom gargantuan figures', () => {
  const widths = { tiny: 1, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };
  for (const size of figure.shape.size.options) {
    const piece = { ...hero, figure: { size, side: 'party', facing: 0 } as const };
    const side = widths[size];
    expect(span(piece)).toBe(side);
    expect(footprint(piece)).toHaveLength(side * side);
    expect(footprint(piece).at(-1)).toEqual(cell(side - 1, side - 1));
  }
  const giant = { size: 'gargantuan', side: 'party', facing: 0 } as const;
  for (const space of [4, 5, 8]) expect(span({ figure: figure.parse({ ...giant, space }) })).toBe(space);
  for (const space of [3, 9]) expect(figure.safeParse({ ...giant, space }).success).toBe(false);
});

// PHB 2014 p. 192 / DMG 2014 pp. 251–252. Distance and cost agree
// without terrain. Rough ground changes the debit but not the ruler.
it('keeps ruler distance separate from movement debits for the same diagonal path', () => {
  const points = [cell(0), cell(1, 1), cell(2, 1), cell(3, 2)];
  const board = { cols: 4, rows: 3 };
  for (const alternating of [false, true]) {
    const measured = distance(points, alternating);
    expect(measured).toBe(alternating ? 20 : 15);
    const plan = (difficult?: string) => planMove([hero], hero, hero.id, points[3], false, board, undefined,
      { waypoints: points.slice(1, -1), alternating, ground: { difficult } });
    expect(plan().path?.cost).toBe(measured);
    const rough = plan('fff');
    expect(rough.path?.cells).toEqual(points);
    expect(rough.path?.cost).toBe(2 * measured);
    expect(distance(rough.path!.cells, alternating)).toBe(measured);
  }
});

// PHB 2014 pp. 191–192, 290 / SRD 5.1 p. 358 / DMG 2014 pp. 251–252.
// C3 → C2 keeps a 10 ft gap under the default rule, but closes from
// 15 ft to 10 ft under alternating diagonals, even after a prior diagonal.
it('measures fear with the current distance rule independently of movement parity', () => {
  const source = { ...hero, id: 'source' };
  const actor = { ...hero, ...cell(2, 2), effects: fromFlags(hero.id, {}, source.id), movement: { speed: 30, spent: 5, odd: true } };
  const route = (alternating: boolean) =>
    planMove([actor, source], actor, actor.id, cell(2, 1), false, grid, undefined, { alternating });
  expect(route(false).reachable.get('C2')?.cost).toBe(5);
  expect(route(true).reason).toBe('blocked');
  expect(route(true).paths.has('C2')).toBe(false);
});

// PHB 2014 pp. 191–192, 290 / DMG 2014 pp. 251–252. Measure from
// the nearest corners of two 2 × 2 figures, not their top-left anchors.
it('uses both footprints for fear and excludes an unseen source from the player plan', () => {
  const board = { cols: 5, rows: 5 };
  const figure = { size: 'large', facing: 0, side: 'neutral' } as const;
  const source = { ...hero, id: 'source', figure };
  const actor = { ...hero, ...cell(3, 3), effects: fromFlags(hero.id, {}, source.id), figure };
  const target = cell(3, 2);
  const fog = paintFog(undefined, board, { kind: 'brush', points: [cell(1, 1)], radius: 0 }, false);
  const plan = (tokens: Token[], mask?: string) =>
    planMove(tokens, actor, actor.id, target, false, board, mask, { alternating: true });
  expect(plan([source, actor]).reason).toBe('blocked');
  expect(plan([source, actor], fog).path?.cost).toBe(5);
  expect(plan([actor], fog).path?.cells).toEqual(plan([source, actor], fog).path?.cells);
  expect(plan([{ ...source, hidden: true }, actor]).path?.cost).toBe(5);
  const reversed = { ...actor, ...cell(0) };
  expect(planMove([reversed, { ...source, ...cell(3, 3) }], reversed, reversed.id, cell(0, 1), false,
    board, undefined, { alternating: true }).reason).toBe('blocked');
});

// PHB 2014 p. 192 and DMG 2014 pp. 251–252.
it('carries diagonal parity through straight steps, waypoints and separate moves in the same turn', () => {
  const target = cell(3, 3);
  const route = (options: RouteOptions, dest = target, actor = hero) =>
    planMove([actor], actor, actor.id, dest, false, undefined, undefined, options);
  expect(route({}).path).toMatchObject({ cost: 15, diagonals: 3 });
  expect(route({ alternating: true }).path).toMatchObject({ cost: 20, diagonals: 3 });
  const waypoints = [cell(1, 1), cell(2, 1)];
  const plan = route({ waypoints, alternating: true }, cell(3, 2));
  expect(plan.waypoints).toEqual(waypoints);
  expect(plan.path?.cells).toEqual([cell(0), ...waypoints, cell(3, 2)]);
  expect(plan.path).toMatchObject({ cost: 20, diagonals: 2 });
  const moved = { ...hero, movement: { speed: 30, spent: 5, odd: true } };
  const second = route({ alternating: true }, cell(1, 1), moved);
  expect(second.path?.cells).toEqual([cell(0), cell(1, 1)]);
  expect(second.path).toMatchObject({ cost: 10, diagonals: 1 });
  expect(second.remaining).toBe(25);
  expect(route({}, cell(1, 1), moved).path?.cost).toBe(5);
});

// PHB 2014 pp. 190–192. Occupied space and difficult ground overlap.
it('charges difficult terrain once, adds crawling and allows passing but not stopping on an ally', () => {
  const row = { cols: 3, rows: 1 };
  const ally = { ...hero, id: 'ally', x: 1 };
  const options = { ground: { difficult: '6' }, waypoints: [cell(1)] };
  const move = (actor: Token, other: Token) =>
    planMove([actor, other], actor, actor.id, cell(2), false, row, undefined, options);
  const walk = move(hero, ally);
  expect(walk.path?.cost).toBe(20);
  expect(walk.paths.has('B1')).toBe(false);
  expect(planMove([hero, ally], hero, hero.id, cell(1), false, row, undefined, options).reason).toBe('occupied');
  const prone = { ...hero, effects: fromFlags(hero.id, { prone: true }) };
  expect(move(prone, ally).path?.cost).toBe(30);
  expect(move(hero, { ...ally, kind: 'mob' }).reason).toBe('blocked');
  expect(move(hero, { ...ally, kind: 'mob', hidden: true }).path?.cells).toEqual(walk.path?.cells);
});

it('Преследование · XGE RU, с. 59. Предмет стоит как трудная клетка, силовая стена преграждает путь', () => {
  const row = { cols: 5, rows: 1 }, prey: Token = { ...hero, kind: 'mob', id: 'prey', x: 4 };
  const hunter: Token = { ...hero, id: 'hunter', master: { id: 'owner', rule: 'hunt', own: true, pursuit: { target: prey.id, saveFeet: 5 } },
    movement: { ...hero.movement!, incorporeal: true, objects: true } };
  const plan = (material: boolean) => planMove([hunter, prey], hunter, hunter.id, cell(3), false, row, undefined,
    { field: [{ uid: 'object', name: 'Предмет', kind: 'thing', at: cell(2), art: '', cells: [cell(2)], closed: true, material: material || undefined }] });
  expect(plan(true).path?.cost).toBe(20);
  expect(plan(false).reason).toBe('blocked');
  const leaves = (who: string) => {
    const guard = { ...hunter, x: 2 }, from = { ...prey, id: who, x: 1 };
    return planMove([guard, from], from, who, cell(0), false, row).exits.map(exit => exit.id);
  };
  expect(leaves('other')).toEqual([]);
  expect(leaves('prey')).toEqual(['hunter']);
});

it('Бестелесное перемещение · TCE RU, с. 112. Стена и враг вместе стоят как одна трудная клетка, удар вслед остаётся', () => {
  const row = { cols: 4, rows: 1 }, blocked = compileWalls([{ kind: 'wall', from: cell(1), to: cell(1, 1) }], row);
  const spirit: Token = { ...hero, movement: { ...hero.movement!, incorporeal: true } };
  const enemy: Token = { ...hero, id: 'guard', kind: 'mob', x: 1 };
  const plan = (actor: Token, other: Token, dest = cell(3), field?: RouteOptions['field']) =>
    planMove([actor, other], actor, actor.id, dest, false, row, undefined, { ground: { blocked, difficult: '4' }, field });
  expect(plan(hero, enemy).reason).toBe('blocked');
  expect(plan(spirit, enemy, cell(1)).reason).toBe('occupied');
  expect(plan(spirit, { ...enemy, defeated: true }).reason).toBe('blocked');
  const path = plan(spirit, enemy);
  expect(path.path?.cost).toBe(20);
  expect(path.exits).toEqual([{ id: enemy.id, from: cell(2), to: cell(3) }]);
  const force = { uid: 'wall', kind: 'wall' as const, name: 'Силовая стена', art: '', cells: [cell(2)], at: cell(2), closed: true as const, ethereal: true as const };
  expect(plan(spirit, enemy, cell(3), [force]).reason).toBe('blocked');
});

it('Полёт · PHB RU, с. 190–191. Смотрим на выбранный способ и высоту области, а не на наличие крыльев', () => {
  const flyer: Token = { ...hero, movement: { ...hero.movement!, speeds: { fly: 30 } } };
  const row = { cols: 4, rows: 1 }, ground = { difficult: 'f' };
  const path = (mode: 'walk' | 'fly', height: number) => planMove([flyer], flyer, flyer.id, cell(3), false, row, undefined,
    { ground, mode, field: [{ uid: 'cloud', kind: 'zone', name: 'Облако', art: '', cells: [cell(2)], at: cell(2), height, difficult: true, hurts: true }] });
  expect(path('walk', 5).path?.cost).toBe(30);
  expect(path('fly', 5).path?.cost).toBe(15);
  expect(path('fly', 5).hazards).toEqual([]);
  expect(path('fly', 10).path?.cost).toBe(20);
  expect(path('fly', 10).hazards).toMatchObject([{ uid: 'cloud', count: 1 }]);
  const blocked = compileWalls([{ kind: 'wall', from: cell(1), to: cell(1, 1) }], row);
  expect(planMove([flyer], flyer, flyer.id, cell(3), false, row, undefined, { mode: 'fly', ground: { blocked } }).reason).toBe('blocked');
});

// DMG 2014 pp. 251–252. C2, B3 and C3 are difficult. B2 costs 5 via
// a diagonal, but reaching it for 10 with even parity saves 10 on entry to C3.
it('retains a costlier prefix when it minimizes the whole route, with and without a waypoint', () => {
  for (const waypoints of [[], [cell(1, 1)]]) {
    const options = { alternating: true, ground: { difficult: '058' }, waypoints };
    const plan = planMove([hero], hero, hero.id, cell(2, 2), false, grid, undefined, options);
    expect(plan.path).toMatchObject({ cost: 20, diagonals: 1 });
    expect(plan.path?.previous).toMatchObject({ at: cell(1, 1), cost: 10, diagonals: 0 });
    expect(plan.reachable.get('B2')?.cost).toBe(5);
    expect(plan.reachable.get('C3')).toBe(plan.path);
    expect(plan.paths.get('C3')).toBe(plan.path);
    const overlay = planMove([hero], hero, hero.id, undefined, false, grid, undefined, options);
    expect(overlay.reachable.get('C3')?.cells).toEqual(plan.path?.cells);
    expect(overlay.paths.get('C3')).toBe(overlay.reachable.get('C3'));
  }
});

// PHB 2014 p. 192. A diagonal cannot cut the corner of a wall.
it('routes around a wall tip and blocks a closed passage both in and out of combat', () => {
  const board = { cols: 2, rows: 2 };
  for (const turn of [hero.id, null]) {
    const route = (height: number) => {
      const blocked = compileWalls([{ kind: 'wall', from: cell(1), to: cell(1, height) }], board);
      return planMove([hero], hero, turn, cell(1, 1), false, board, undefined, { ground: { blocked } });
    };
    expect(route(1).path?.cells).toEqual([cell(0), cell(0, 1), cell(1, 1)]);
    const closed = route(2);
    expect(closed.reason).toBe('blocked');
    expect(closed.paths.has('B2')).toBe(false);
  }
});

// PHB 2014 pp. 192, 195 and DMG 2014 pp. 251–252. Two diagonal squares
// put C3 outside the guard's 10 ft reach only with alternating diagonals.
it('uses the selected distance rule for exits, including warned overruns and overlay cells', () => {
  const guard: Token = { ...hero, id: 'guard', kind: 'mob', reach: 10 };
  const actor = { ...hero, ...cell(1, 1), movement: { speed: 30, spent: 30 } };
  const target = cell(2, 2);
  const route = (options: RouteOptions, mover = actor) =>
    planMove([mover, guard], mover, mover.id, target, false, grid, undefined, options);
  const block = route({ alternating: true, strictness: 'block' });
  const warn = route({ alternating: true, strictness: 'warn' });
  expect(block.reason).toBe('range');
  expect(block.exits).toEqual([]);
  expect(warn.reason).toBe('range');
  expect(warn.path?.cells).toEqual(block.path?.cells);
  expect(warn.exits).toEqual([{ id: guard.id, from: cell(1, 1), to: target }]);
  expect(warn.reachable.size).toBe(0);
  expect(route({ strictness: 'warn' }).exits).toEqual([]);
  const fresh = { ...actor, movement: { speed: 30, spent: 0 } };
  expect(riskyDestinations([guard], fresh, route({ alternating: true }, fresh))).toContain('C3');
  expect(riskyDestinations([guard], fresh, route({}, fresh))).not.toContain('C3');
});

it('ignores restrictions in off mode but respects fog, occupancy, turn ownership and diagonal cost', () => {
  const actor = { ...hero, movement: { speed: 30, spent: 30 } };
  const guard: Token = { ...hero, id: 'guard', kind: 'mob', ...cell(1, 1) };
  const blocked = compileWalls([{ kind: 'wall', from: cell(1), to: cell(1, 3) }], grid);
  const options: RouteOptions = {
    alternating: true, ground: { blocked, difficult: 'ff8' }, waypoints: [cell(1, 1)], strictness: 'off',
  };
  const route = (target = cell(2, 2), fog?: string, turn = actor.id) =>
    planMove([actor, guard], actor, turn, target, false, grid, fog, options);
  const free = route();
  expect(free.reason).toBeUndefined();
  expect(free.path).toMatchObject({ cost: 15, diagonals: 2 });
  expect(free.exits).toEqual([]);
  expect(riskyDestinations([guard], actor, free)).toEqual([]);
  expect(free.reachable.get('C3')).toBe(free.path);
  expect(route(guard).reason).toBe('occupied');
  expect(route(guard, 'f78').reason).toBe('blocked');
  expect(route(undefined, 'f78').paths.size).toBe(0);
  expect(route(undefined, undefined, guard.id).reason).toBe('access');
});

it('requires all waypoints in order even when the route doubles back or the destination is the origin', () => {
  const waypoints = [cell(2), cell(1), cell(1), cell(2)];
  const plan = planMove([hero], hero, hero.id, cell(0), false, grid, undefined, { waypoints });
  expect(plan.path?.cells).toEqual([cell(0), cell(1), cell(2), cell(1), cell(2), cell(1), cell(0)]);
  expect(plan.reachable.get('A1')).toBe(plan.path);
  for (const points of [[cell(3)], [cell(0, -1)], Array(13).fill(cell(1))]) {
    const invalid = planMove([hero], hero, hero.id, cell(2), false, grid, undefined,
      { waypoints: points, strictness: 'off' });
    expect(invalid.reason).toBe('blocked');
    expect(invalid.paths.size).toBe(0);
  }
});

it('keeps both parities across twelve long legs on a 200 × 200 board', () => {
  const board = { cols: 200, rows: 200 };
  const corner = cell(199, 199);
  const waypoints = Array.from({ length: 12 }, (_, i) => i % 2 ? cell(0) : corner);
  const plan = planMove([hero], hero, hero.id, cell(1, 1), false, board, undefined,
    { waypoints, alternating: true });
  const diagonals = 12 * 199 + 1;
  expect(plan.reason).toBe('range');
  expect(plan.path).toMatchObject({ diagonals, cost: 5 * (diagonals + Math.floor(diagonals / 2)) });
  expect(plan.path?.cells).toHaveLength(diagonals + 1);
  expect(plan.reachable.size).toBe(0);
});

// PHB 2014 pp. 190–192 / DMG 2014 pp. 251–252. The second diagonal
// costs 10 ft before crawling doubles it. A step needs its full cost.
it('charges 20 ft for a second diagonal while crawling and rejects a one-foot shortfall', () => {
  const target = cell(1, 1);
  for (const remaining of [20, 19]) {
    const actor = { ...hero, effects: fromFlags(hero.id, { prone: true }),
      movement: { speed: 30, spent: 30 - remaining, odd: true } };
    const plan = planMove([actor], actor, actor.id, target, false, grid, undefined, { alternating: true });
    expect(plan.path?.cells).toEqual([cell(0), target]);
    expect(plan.path?.cost).toBe(20);
    expect(plan.remaining).toBe(remaining);
    expect(plan.reason).toBe(remaining === 20 ? undefined : 'range');
    expect(plan.reachable.has('B2')).toBe(remaining === 20);
  }
});

// PHB RU pp. 191, 193, 224: crawling on difficult ground costs three feet for one, and Dash adds the speed
// as it is after every change, halved by «Духовные стражи».
it('crawls through difficult ground for 15 ft a square and dashes for the speed of the moment', () => {
  const lying: Token = { ...hero, effects: fromFlags(hero.id, { prone: true }) };
  expect(planMove([lying], lying, hero.id, cell(1), false, grid, undefined, { ground: { difficult: '400' } }).path?.cost).toBe(15);
  const slowed: Token = { ...hero, effects: [{ ...fromFlags(hero.id, { prone: true })[0]!, key: 'spirit-guardians', conditions: [], mods: [{ stat: 'speed', times: .5 }] }] };
  expect(movementBudget(slowed)).toBe(15);
  expect(movementBudget({ ...slowed, actions: { ...actionsOf(slowed), action: 'dash' } })).toBe(30);
});
