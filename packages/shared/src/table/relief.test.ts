import { fromFlags } from '@garizs/dnd-core/legacy';
import { expect, it } from 'vitest';
import { compileWalls } from './barriers.ts';
import { fillFog, paintFog } from './fog.ts';
import { planMove, spansWall } from './movement.ts';
import { colors, type Cell, type Token } from './protocol.ts';
import {
  compileRelief, edgeKey, excludedCell, heightKey, reliefFits, reliefSchema, reliefStep, spansRelief,
  visibleRelief, type Relief, type ReliefKind,
} from './relief.ts';

const at = (x: number, y: number) => ({ x, y });
const board = { cols: 6, rows: 5 };
const actor: Token = {
  id: 'hero', kind: 'hero', name: 'Мира', portrait: null, color: colors[0],
  x: 2, y: 2, movement: { speed: 30, spent: 0 },
};
function layer(edges: Relief['edges']): Relief {
  return { heights: { '3,2': 10, '3,3': 10, '3,1': 10, '0,0': -5 }, edges };
}
const cliff = layer({ '2,1,E': 'cliff', '2,2,E': 'cliff', '2,3,E': 'cliff' });
const target = at(3, 2);
function route(relief?: Relief, who = actor, end = target, waypoints?: Cell[], fog?: string) {
  return planMove([who], who, who.id, end, false, board, fog, { ground: { relief }, waypoints });
}

// Horizontal 5 ft steps and diagonal costs: PHB 2014 p. 192. The GM
// defines the height, pass and slope types (docs/rules/terrain.md).
it('routes around the marked face of a raised clearing and prefers stairs when they are shorter', () => {
  const detour = route(cliff);
  expect(detour.path?.cost).toBe(25);
  expect(detour.path?.cells.some(p => p.y === 0 || p.y === 4)).toBe(true);
  const stairs = layer({ ...cliff.edges, '2,1,E': 'stairs' });
  const path = route(stairs).path;
  expect(path?.cells).toEqual([at(2, 2), at(2, 1), at(3, 1), at(3, 2)]);
  expect(path?.cost).toBe(15);
  expect(route(stairs, actor, target, [at(2, 4)]).path?.cost).toBe(25);
  expect(route(stairs, { ...actor, ...target }, at(2, 2)).path?.cells).toEqual(path?.cells.reverse());
  expect(route(layer({ '2,2,E': 'gentle' })).path?.cost).toBe(5);
  expect(route(layer({})).path?.cells).toEqual(route().path?.cells);
  expect(route(layer({})).path?.cost).toBe(route().path?.cost);
});

it('makes ledges and GM approval gates impassable and never opens an independent wall', () => {
  const ground = layer({ '2,0,E': 'ask', '2,4,E': 'ledge', ...cliff.edges });
  expect(route(ground).reason).toBe('blocked');
  expect(route(ground, actor, at(1, 1), [target]).path).toBeUndefined();
  const pass = layer({ ...ground.edges, '2,2,E': 'pass' });
  expect(route(pass).path?.cost).toBe(5);
  for (const kind of ['wall', 'door'] as const) {
    const blocked = compileWalls([{ from: at(3, 2), to: at(3, 3), kind, closed: true }], board);
    expect(planMove([actor], actor, actor.id, target, false, board, undefined,
      { ground: { relief: pass, blocked } }).reason).toBe('blocked');
  }
  expect(planMove([actor], actor, actor.id, target, false, board, undefined,
    { ground: { relief: ground }, strictness: 'off' }).reason).toBe('blocked');
});

// PHB 2014 pp. 190–192. Multiple difficult sources cost only one
// additional foot per foot. Crawling adds its own independent debit.
it('charges steep crossings in either direction once per step without doubling difficult terrain', () => {
  const relief = layer({ '2,2,E': 'steep' });
  const difficult = paintFog(fillFog(board, false), board, { kind: 'brush', radius: 0, points: [target] }, true);
  expect(route(relief).path?.cost).toBe(10);
  expect(route(relief, { ...actor, ...target }, at(2, 2)).path?.cost).toBe(10);
  const options = { ground: { relief, difficult } };
  expect(planMove([actor], actor, actor.id, target, false, board, undefined, options).path?.cost).toBe(10);
  const crawling = { ...actor, effects: fromFlags(actor.id, { prone: true }) };
  expect(planMove([crawling], crawling, actor.id, target, false, board, undefined, options).path?.cost).toBe(15);
});

it('uses the chosen direction for E and S, including diagonal steps touching the end of a cliff', () => {
  for (const [key, end] of [['2,2,E', target], ['2,2,S', at(2, 3)]] as const) {
    expect(edgeKey(actor, end)).toBe(key);
    expect(edgeKey(end, actor)).toBe(key);
    for (const direction of ['forward', 'back'] as const) {
      const relief = layer({ [key]: direction });
      expect(reliefStep(relief, actor, end)).toBe(direction === 'forward' ? 'open' : 'blocked');
      expect(reliefStep(relief, end, actor)).toBe(direction === 'forward' ? 'blocked' : 'open');
    }
  }
  for (const edge of ['2,2,E', '2,2,S', '3,2,S', '2,3,E']) {
    const quick = { ...layer({ [edge]: 'ledge' }), quick: { [edge]: true as const } };
    const corner = at(3, 3);
    expect(reliefStep(quick, actor, corner)).toBe('blocked');
    expect(reliefStep(quick, corner, actor)).toBe('blocked');
    expect(route(quick, actor, corner).path?.cost).toBe(10);
  }
});

it('checks the whole swept footprint and the interior of a large figure beside a narrow stair', () => {
  const large: Token = { ...actor, x: 1, figure: { size: 'large', side: 'party', facing: 0 } };
  const narrow = layer({ '2,0,E': 'cliff', '2,4,E': 'cliff', ...cliff.edges, '2,2,E': 'stairs' });
  expect(route(narrow).path?.cost).toBe(5);
  expect(route(narrow, large).reason).toBe('blocked');
  expect(spansWall(large, at(2, 2), board, { relief: narrow })).toBe(true);
  const wide = layer({ ...narrow.edges, '2,3,E': 'stairs' });
  expect(route(wide, large).path?.cost).toBe(10);
  expect(route(wide, { ...large, ...target }, at(1, 2)).path?.cost).toBe(10);
  expect(reliefStep(layer({ '2,4,E': 'cliff' }), large, at(2, 3), 2)).toBe('blocked');
});

it('keeps trial, route and footprint checks equivalent for all eight directions', () => {
  const kinds: ReliefKind[] = ['ledge', 'forward', 'steep', 'back', 'ask', 'stairs', 'gentle', 'pass'];
  for (const [i, kind] of kinds.entries()) {
    const ground: Relief = {
      ...layer({ [i % 2 ? '2,1,E' : '2,2,S']: kind, '1,2,E': 'steep', '3,1,S': 'cliff' }),
      excluded: { '5,1': true },
    };
    for (const side of [1, 2, 3]) {
      const next = compileRelief(ground, board, side)!;
      for (let x = 0; x + side <= board.cols; x++) for (let y = 0; y + side <= board.rows; y++) {
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
          const from = at(x, y), to = at(x + i, y + j);
          if (to.x < 0 || to.y < 0 || to.x + side > board.cols || to.y + side > board.rows) continue;
          if (spansRelief(ground, from, side)) continue;
          const result = next.blocked(to.y * board.cols + to.x) ? 'blocked' : next.step(from, to);
          expect(result).toBe(reliefStep(ground, from, to, side));
        }
      }
    }
  }
});

it('respects frame and decorative islands without using them as waypoints or diagonal shortcuts', () => {
  const field: Relief = {
    ...layer({}), bounds: { x: 1, y: 1, width: 4, height: 3 }, excluded: { '3,2': true },
  };
  const publicField = visibleRelief(field, board)!;
  for (const layer of [field, publicField]) {
    expect(route(layer).reason).toBe('blocked');
    expect(route(layer, actor, at(5, 2)).reason).toBe('blocked');
    expect(route(layer, actor, at(4, 2), [target]).reason).toBe('blocked');
    expect(route(layer, actor, at(4, 2)).path?.cost).toBe(20);
    expect(route(layer, actor, at(3, 3)).path?.cost).toBe(10);
    expect(spansRelief(layer, at(2, 1), 2)).toBe(true);
    expect(excludedCell(layer, at(4, 3))).toBe(false);
  }
  expect(publicField.bounds).toBeUndefined();
});

it('omits even the existence of a fogged edge, hidden elevations or exclusions', () => {
  const fog = paintFog(fillFog(board, false), board, { kind: 'brush', radius: 0, points: [actor] }, true);
  const privateLayer: Relief = { ...cliff, show: true, quick: { '2,2,E': true }, excluded: { '4,1': true } };
  expect(visibleRelief(privateLayer, board, fog)).toBeUndefined();
  const open = paintFog(fog, board, { kind: 'brush', radius: 0, points: [target] }, true);
  expect(visibleRelief(privateLayer, board, open)).toEqual({ heights: { '3,2': 10 }, edges: { '2,2,E': 'cliff' }, show: true });
  const diagonal = paintFog(fog, board, { kind: 'brush', radius: 0, points: [at(3, 3)] }, true);
  // Hidden edits near a previously valid flat-map diagonal cannot be
  // detected through the public path or its price.
  const before = route(undefined, actor, at(3, 3), [], diagonal).path;
  const after = route(visibleRelief(privateLayer, board, diagonal), actor, at(3, 3), [], diagonal).path;
  expect(after?.cells).toEqual(before?.cells);
  expect(after?.cost).toBe(before?.cost);
});

it('validates canonical keys, extents and edge endpoints against the grid', () => {
  expect(heightKey(actor)).toBe('2,2');
  expect(reliefFits(reliefSchema.parse(cliff), board)).toBe(true);
  for (const key of ['05,2,E', '1.0,2,E', '0,2,N', '3,2', '__proto__']) {
    expect(reliefSchema.safeParse(layer({ [key]: 'ledge' })).success).toBe(false);
  }
  for (const invalid of [
    { heights: { '1,1': 1.5 } }, { heights: { '1,1': 100_001 } }, { edges: { '2,1,S': 'tower' } },
    { bounds: { x: 1, y: 1, width: 0, height: 1 } }, { quick: { '2,1,S': true } }, { note: 'private' },
  ]) expect(reliefSchema.safeParse({ ...cliff, ...invalid }).success).toBe(false);
  expect(reliefFits(layer({ '5,2,E': 'ledge' }), board)).toBe(false);
  expect(reliefFits(layer({ '1,4,S': 'stairs' }), board)).toBe(false);
  expect(reliefFits({ ...cliff, bounds: { x: 1, y: 1, width: 6, height: 5 } }, board)).toBe(false);
  expect(reliefFits({ ...cliff, excluded: { '1,5': true } }, board)).toBe(false);
});
