import { expect, it } from 'vitest';
import { canPlace, clearPath, coveredTargets, effectCells, lineOfSight } from './effect-path.ts';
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
      expect(canPlace(scene, hero, { ...sphere, origin: { x: 5, y: 4 } })).toBe(open);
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

it('excludes a self-origin caster, counts each occupied figure once and takes the roster of the respective role', () => {
  const cone: Area = { ...sphere, kind: 'cone', origin: { x: 2, y: 4 }, size: 15, angle: 35 };
  const large: Token = { ...enemy, x: 3, y: 5, figure: { size: 'large', side: 'enemy', facing: 0 } };
  const secret = { ...enemy, id: 'hidden', x: 2, y: 5, hidden: true };
  expect(coveredTargets({ tokens: [hero, large, secret] }, hero, cone, true)).toEqual([large, secret]);
  expect(coveredTargets({ tokens: [hero, large] }, hero, cone, true)).toEqual([large]);
});
