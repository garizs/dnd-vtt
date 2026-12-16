import { expect, it } from 'vitest';
import { loadCampaign, type Scene } from '../src/locations.ts';
import { checkRoute, moveToken, playerMovement, resolveMove } from '../src/opportunities.ts';
import { compileWalls } from '@vtt/shared/table/barriers.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { canPlace, span, type Side, type Size } from '@vtt/shared/table/footprint.ts';
import { startInitiative } from '@vtt/shared/table/initiative.ts';
import { planMove, reachExits, riskyDestinations, spansWall } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, type Cell, type Token } from '@vtt/shared/table/protocol.ts';

// Synthetic creatures. Movement and size categories per PHB 2014 pp. 190–192.
const at = (x: number, y = 0) => ({ x, y });
function piece(id: string, x: number, y = 0, size: Size = 'medium', side: Side = 'party'): Token {
  return {
    id, name: id, x, y, kind: id === 'actor' ? 'hero' : 'mob', color: colors[0], portrait: null,
    movement: { speed: 120, spent: 0 }, figure: { size, side, facing: 0 },
  };
}
function room(actor: Token, ...others: Token[]): Scene {
  const tokens = [actor, ...others];
  return {
    id: 'room', name: 'Зал', map: null, music: null, blank: true, revision: 0, tokens, turn: actor.id,
    initiative: startInitiative(tokens.map(t => t.id), actor.id), grid: { ...defaultGrid, cols: 8, rows: 3 },
  };
}
function move(actor: Token, target: Cell) {
  return {
    type: 'move', from: at(actor.x, actor.y), at: target, turn: actor.id, id: actor.id,
    revision: 0, initiativeRevision: 0,
  } as const;
}

it('checks all size pairs, in both directions, by category rather than width in cells', () => {
  const sizes: Size[] = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
  for (const [a, left] of sizes.entries()) for (const [b, right] of sizes.entries()) {
    const mover = piece('actor', 0, 0, left);
    const guard = piece('guard', span(mover), 0, right, 'enemy');
    const steps = span(mover) + span(guard);
    const grid = { cols: steps + span(mover), rows: Math.max(span(mover), span(guard)) };
    const plan = planMove([mover, guard], mover, mover.id, at(steps), false, grid);
    if (Math.abs(a - b) < 2) expect(plan.reason).toBe('blocked');
    else {
      expect(plan.path?.cost).toBe((steps - 1) * 10 + 5);
      expect(plan.path?.cells).toHaveLength(steps + 1);
    }
  }
});

it('uses declared sides even when token kinds disagree and applies the rough surcharge only once per step', () => {
  const actor = piece('actor', 0, 0, 'large');
  const grid = { cols: 5, rows: 2 };
  const lower = piece('lower', 2, 1, 'medium', 'neutral');
  const upper = piece('upper', 2);
  const difficult = paintFog(fillFog(grid, false), grid, { kind: 'brush', radius: 0, points: [at(2, 1)] }, true);
  const tokens = [actor, lower, upper];
  const plan = planMove(tokens, actor, actor.id, at(3), false, grid, undefined, { ground: { difficult } });
  expect(plan.path?.cost).toBe(25);
  expect(plan.exits).toEqual([]);
  expect(plan.reachable.has('B1')).toBe(false);
  expect(plan.reachable.has('C1')).toBe(false);
  expect(planMove([actor], actor, actor.id, at(3), false, grid, undefined, { ground: { difficult } }).path?.cost).toBe(25);
  const opponent = { ...piece('foe', 2, 1, 'medium', 'enemy'), kind: 'hero' as const };
  expect(planMove([actor, opponent], actor, actor.id, at(3), false, grid).reason).toBe('blocked');
  expect(planMove([actor, opponent], actor, null, at(3), false, grid).path?.cost).toBe(15);
  expect(planMove([actor, opponent], actor, null, at(1), false, grid).reason).toBe('occupied');
});

// Table convention, spec §6. Tiny creatures share a square with up to three other Tiny creatures.
it('agrees with placement at every tiny capacity, ignoring the moving token and the other visibility layer', () => {
  const actor = piece('actor', 0, 0, 'tiny');
  const tokens = [actor, { ...piece('secret', 1), hidden: true }];
  for (let count = 0; count <= 4; count++) {
    const plan = planMove(tokens, actor, actor.id, at(1), false, { cols: 3, rows: 1 });
    expect(canPlace(tokens, actor, at(1))).toBe(count < 4);
    expect(plan.reachable.has('B1')).toBe(count < 4);
    expect(plan.reason).toBe(count < 4 ? undefined : 'occupied');
    expect(plan.reachable.get('C1')?.cost).toBe(count ? 15 : 10);
    tokens.push(piece('tiny' + count, 1, 0, 'tiny'));
  }
  const bigger = piece('small', 2, 0, 'small');
  expect(planMove([actor, bigger], actor, actor.id, at(2)).reason).toBe('occupied');
  expect(planMove([...tokens, bigger], bigger, bigger.id, at(1)).reason).toBe('occupied');
});

it('requires every square at the origin, each waypoint and the destination to be on the board and revealed', () => {
  const actor = piece('actor', 0, 0, 'gargantuan');
  actor.figure!.space = 8;
  const grid = { cols: 10, rows: 9 };
  const fog = paintFog(undefined, grid, { kind: 'brush', radius: 0, points: [at(9, 8)] }, false);
  for (const strictness of ['block', 'warn', 'off'] as const) {
    const plan = (target: Cell, waypoints?: Cell[]) => planMove([actor], actor, actor.id, target, false, grid, fog,
      { waypoints, strictness });
    expect(plan(at(2)).paths.size).toBe(4);
    expect(plan(at(2, 1)).reason).toBe('blocked');
    expect(plan(at(3)).reason).toBe('blocked');
    expect(plan(at(1), [at(2, 1)]).paths.size).toBe(0);
    expect(plan(at(1), [at(3)]).paths.size).toBe(0);
  }
  const covered = { ...actor, ...at(2, 1) };
  expect(planMove([covered], covered, null, at(2), false, grid, fog).paths.size).toBe(0);
});

it('checks the swept corners in both directions and rejects walls inside the destination', () => {
  const grid = { cols: 4, rows: 3 };
  const wall = (from: Cell, to: Cell) => ({ blocked: compileWalls([{ kind: 'wall', from, to }], grid) });
  const tip = wall(at(2), at(2, 1));
  const actor = piece('actor', 0, 0, 'large');
  for (const [start, end] of [[at(0), at(1, 1)], [at(1, 1), at(0)]] as const) {
    const mover = { ...actor, ...start };
    expect(spansWall(mover, end, grid, tip)).toBe(false);
    const route = planMove([mover], mover, mover.id, end, false, grid, undefined, { ground: tip });
    expect(route.path?.cells).toEqual([start, at(0, 1), end]);
  }
  for (const ground of [wall(at(2, 1), at(2, 3)), wall(at(2, 1), at(4, 1))]) {
    expect(spansWall(actor, at(1), grid, ground)).toBe(true);
    expect(planMove([actor], actor, actor.id, at(1), false, grid, undefined, { ground }).reason).toBe('blocked');
    expect(planMove([actor], actor, actor.id, at(1), false, grid, undefined,
      { ground, strictness: 'off' }).path?.cost).toBe(5);
  }
});

// PHB 2014 pp. 192, 195 and DMG 2014 pp. 251–252.
it('measures reach between the nearest occupied cells of both creatures, independent of the mover’s parity', () => {
  const actor = piece('actor', 1, 0, 'large');
  const enemy = piece('enemy', 3, 0, 'large', 'enemy');
  const tokens = [actor, enemy];
  const plan = planMove(tokens, actor, actor.id, at(0));
  expect(plan.exits).toEqual([{ id: enemy.id, from: at(1), to: at(0) }]);
  expect(riskyDestinations(tokens, actor, plan)).toContain('A1');
  const guard = { ...piece('guard', 0, 0, 'huge', 'enemy'), reach: 10 };
  const cells = [at(3, 3), at(4, 4)];
  expect(reachExits([guard], actor, cells)).toEqual([]);
  expect(reachExits([guard], actor, cells, true)).toEqual([{ id: guard.id, from: at(3, 3), to: at(4, 4) }]);
});

it('keeps partially covered figures out of previews and rejects a final overlap without identifying the occupant', () => {
  const actor = piece('actor', 0);
  const enemy = piece('enemy', 1, 0, 'large', 'enemy');
  const scene = room(actor, enemy);
  scene.fog = 'ffdfff'; // Only the lower right square of the enemy is hidden.
  const plan = planMove(scene.tokens, actor, actor.id, at(4), false, scene.grid, scene.fog);
  expect(plan.path?.cost).toBe(20);
  expect(plan.exits).toEqual([]);
  expect(playerMovement(scene, actor.id)).toEqual({ riskyCells: [] });
  const preview = { cost: 5, path: [at(0), at(1)] };
  const cmd = move(actor, at(1));
  const stale = { ...preview, cost: 10, risk: false };
  expect(checkRoute(scene, loadCampaign(), { ...cmd, type: 'checkRoute', preview: stale, waypoints: [] })).toBe('stale');
  expect(moveToken(scene, actor, { ...cmd, preview: stale }, false, true)).toBe('stale');
  expect(checkRoute(scene, loadCampaign(), { ...cmd, type: 'checkRoute', preview, waypoints: [] })).toBe('blocked');
  expect(moveToken(scene, actor, cmd, false, true)).toBe('blocked');
  expect(moveToken(scene, actor, cmd, false, true, { strictness: 'off' })).toBe('blocked');
  expect(actor).toMatchObject({ x: 0, movement: { spent: 0 } });
  delete scene.fog;
  expect(moveToken(scene, actor, cmd, false, true)).toBe('occupied');
});

it('cancels an interrupted move if any part of the final footprint becomes occupied, even under partial fog', () => {
  const actor = piece('actor', 0, 0, 'large');
  const guard = piece('guard', 0, 2, 'medium', 'enemy');
  const scene = room(actor, guard);
  scene.fog = 'fffffb';
  expect(moveToken(scene, actor, move(actor, at(3)), false, true)).toBeUndefined();
  const request = scene.pendingMove!.request;
  scene.tokens.push(piece('late', 4, 1, 'large', 'neutral'));
  expect(resolveMove(scene, { type: 'resolveMove', request, reactions: [guard.id] })).toBe('stale');
  expect(scene.pendingMove).toBeUndefined();
  expect(guard.actions?.reaction).toBeFalsy();
  expect(actor).toMatchObject({ x: 0, movement: { spent: 0 } });
});

it('rejects clipping, overlap and split figures on GM overrides and manual relocations', () => {
  const actor = piece('actor', 0, 0, 'large');
  const scene = room(actor, piece('ally', 5, 1));
  scene.terrain = { walls: [{ kind: 'wall', from: at(2, 1), to: at(2, 2) }] };
  for (const bypass of [{ override: true }, { relocate: true }]) {
    const attempt = (x: number) => moveToken(scene, actor, { ...move(actor, at(x)), ...bypass }, true, true);
    expect(attempt(1)).toBe('blocked');
    expect(attempt(4)).toBe('occupied');
    expect(attempt(7)).toBe('blocked');
    expect(actor.x).toBe(0);
  }
});
