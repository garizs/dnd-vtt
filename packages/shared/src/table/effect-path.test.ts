import { expect, it } from 'vitest';
import { clearPath, effectCells, lineOfSight, sharedArea } from './effect-path.ts';
import { colors, type Area, type Token } from './protocol.ts';
import { wallPaths, type Wall } from './terrain.ts';

const hero: Token = { id: 'h', name: 'Мира', x: 2, y: 4, kind: 'hero', color: colors[0], portrait: null };
const enemy = { ...hero, id: 'e', x: 5 };
const sphere: Area = { kind: 'sphere', origin: { x: 3, y: 4 }, size: 20, width: 5, angle: 0 };
const door: Wall = { kind: 'door', closed: true, from: { x: 4, y: 3 }, to: { x: 4, y: 6 } };

it('uses the same blocking segments for preview and resolution, treating glass as a solid path for a spell (PHB 2014 p. 204)', () => {
  for (const wall of [door, { ...door, closed: false }, { ...door, kind: 'window' as const, closed: false }]) {
    for (const scene of [{ terrain: { walls: [wall] } }, { ink: wallPaths([wall]) }]) {
      const open = wall.kind === 'door' && !wall.closed;
      expect(clearPath(scene, hero, enemy)).toBe(open);
      expect(lineOfSight(scene, hero, enemy)).toBe(!wall.closed);
    }
  }
});

it('allows Fireball around corners but not through a sealed edge, nor beyond its disk (SRD 5.1 p. 144)', () => {
  const reaches = (walls: Wall[], spread: boolean) =>
    effectCells({ terrain: { walls } }, sphere, spread).some(c => c.x === enemy.x && c.y === enemy.y);
  expect(reaches([door], false)).toBe(false);
  expect(reaches([door], true)).toBe(true);
  const sealed = { ...door, from: { x: 4, y: 0 }, to: { x: 4, y: 8 } };
  expect(reaches([sealed], true)).toBe(false);
  expect(reaches([{ ...sealed, closed: false }], true)).toBe(true);
});

// PHB 2014 p. 204. The origin lies on the obstacle, on the near side for whoever casts.
it('keeps an area placed on a wall on the side of its caster', () => {
  const walls: Wall[] = [{ kind: 'wall', from: { x: 5, y: 0 }, to: { x: 5, y: 9 } }];
  const burst: Area = { ...sphere, origin: { x: 5, y: 4 }, size: 10 }, scene = { terrain: { walls } };
  const cells = (x: number) => effectCells(scene, sharedArea(scene, { ...burst, by: { x, y: 4, width: 1 } })).map(c => c.x);
  expect(Math.max(...cells(2))).toBe(4);
  expect(Math.min(...cells(7))).toBe(5);
});

it('takes the same cells from the exact walls of the GM and the rounded strokes of a player', () => {
  for (const x of [4.99951, 5.00049]) {
    const walls: Wall[] = [{ kind: 'wall', from: { x, y: 0 }, to: { x, y: 9 } }];
    for (const caster of [hero, { ...hero, x: 7 }]) {
      const [exact, drawn] = [{ terrain: { walls } }, { ink: wallPaths(walls) }].map(scene => {
        const by = { x: caster.x, y: caster.y, width: 1 };
        const aimed = sharedArea(scene, { ...sphere, origin: { x: 5, y: 4 }, by });
        return { aimed, cells: effectCells(scene, aimed), bare: effectCells(scene, sphere) };
      });
      expect(exact!.cells).not.toHaveLength(0);
      expect(exact).toEqual(drawn);
    }
  }
  // Rounds to a single point on the line between the two cells, so there is nothing left to block it.
  const speck: Wall[] = [{ kind: 'wall', from: { x: 3.5, y: 3.5001 }, to: { x: 3.5, y: 3.5002 } }];
  for (const scene of [{ terrain: { walls: speck } }, { ink: wallPaths(speck) }]) {
    expect(lineOfSight(scene, { x: 2, y: 3 }, { x: 4, y: 3 })).toBe(true);
  }
});

it('tells players the figure and its cells, whoever has cast it and wherever he stood', () => {
  const walls: Wall[] = [{ kind: 'wall', from: { x: 6, y: 1 }, to: { x: 6, y: 8 } }], known = { ink: wallPaths(walls) }, at = (x: number, y: number) => ({ x, y, width: 1 });
  for (const kind of ['cone', 'cube', 'sphere', 'cylinder', 'line'] as const) {
    const figure: Area = { kind, origin: { x: 6, y: 4 }, size: 20, width: 5, angle: 0 };
    const [one, other, across] = [at(1, 4), at(2, 5), at(12, 4)].map(by => sharedArea(known, { ...figure, near: { x: 5, y: 4 }, from: { x: 6.1, y: 4 }, aroundCorners: true, by }));
    expect(Object.keys(one!).sort(), kind).toEqual(['angle', 'kind', 'origin', 'rows', 'size', 'width']);
    expect(JSON.stringify(one), kind).toBe(JSON.stringify(other));
    expect({ ...across, rows: 0 }, kind).toEqual({ ...one, rows: 0 });
    expect(effectCells({}, one!), kind).toEqual(effectCells(known, one!));
  }
  // An area shown before the caster was kept: a wall under the origin counts only for those who see it.
  const old = { ...sphere, origin: { x: 6, y: 4 }, near: { x: 5, y: 4 } };
  expect(effectCells({}, sharedArea(known, old))).toEqual(effectCells({ terrain: { walls } }, old));
  expect(effectCells({}, sharedArea({}, old))).toEqual(effectCells({}, { ...sphere, origin: old.origin }));
});

