import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createScene, currentScene, loadCampaign, spawnCell, syncParty } from '../src/locations.ts';
import { fits, footprint, sizeOf, tinyCapacity, type Figure } from '@vtt/shared/table/footprint.ts';
import { applyGroup, groupCollision } from '@vtt/shared/table/groups.ts';
import { colors, defaultGrid, exampleSpeed, type Cell, type Token } from '@vtt/shared/table/protocol.ts';

// PHB 2014 pp. 191–192. Tiny sharing and custom spaces use the table convention in §6.
function piece(x: number, y: number, size: Figure['size'] = 'medium', space?: number): Token {
  return {
    id: randomUUID(), kind: 'hero', name: 'Ада', portrait: null, color: colors[0], x, y,
    figure: { size, side: 'neutral', facing: 90, space },
    movement: { speed: exampleSpeed, spent: 10, odd: true },
  };
}
function mob(x: number, y: number, size: Figure['size'], hidden = false): Token {
  return { ...piece(x, y, size), kind: 'mob', hidden };
}
const info = () => ({ id: randomUUID(), name: 'Привал', music: null });
const board = (cols: number, rows: number) => ({ ...defaultGrid, cols, rows });
const party = (...heroes: Token[]) => {
  const campaign = loadCampaign();
  currentScene(campaign).tokens = heroes;
  return campaign;
};
function verifyLayout(heroes: Token[]) {
  const cells = new Map<string, number>();
  for (const hero of heroes) {
    expect(fits(hero, defaultGrid)).toBe(true);
    for (const at of footprint(hero)) {
      const key = at.x + ',' + at.y;
      const count = (cells.get(key) ?? 0) + (sizeOf(hero) === 'tiny' ? 1 : tinyCapacity);
      expect(count).toBeLessThanOrEqual(tinyCapacity);
      cells.set(key, count);
    }
  }
}

it('keeps C5 for legacy joins unless another footprint covers that cell', () => {
  const hidden = mob(0, 2, 'huge', true);
  const tokens = [hidden];
  expect(spawnCell({ tokens })).toEqual({ x: 2, y: 4 });
  tokens.push(mob(0, 2, 'huge'));
  expect(spawnCell({ tokens })).toEqual({ x: 2, y: 5 });
  expect(spawnCell({ tokens }, hidden)).toEqual({ x: 2, y: 4 });
  const grid = board(3, 3);
  const middle = mob(1, 1, 'medium');
  expect(spawnCell({ grid, tokens: [middle] }, piece(0, 0, 'large'))).toBeUndefined();
  expect(spawnCell({ grid, tokens: [] }, piece(0, 0, 'gargantuan'))).toBeUndefined();
  expect(spawnCell({ grid, tokens: [] }, piece(0, 0, 'huge'))).toEqual({ x: 0, y: 0 });
});

it('reserves up to four tiny slots on a cell and keeps the two visibility layers independent', () => {
  const scene = { grid: board(1, 1), tokens: [mob(0, 0, 'medium', true)] };
  for (let i = 0; i < tinyCapacity; i++) {
    const tiny = piece(0, 0, 'tiny');
    expect(spawnCell(scene, tiny)).toEqual({ x: 0, y: 0 });
    scene.tokens.push(tiny);
    expect(spawnCell(scene)).toBeUndefined();
  }
  expect(spawnCell(scene, piece(0, 0, 'tiny'))).toBeUndefined();
  expect(spawnCell(scene, scene.tokens[2])).toEqual({ x: 0, y: 0 });
});

it('preserves valid positions, moves an overflowing square and keeps the figure local to its own scene', () => {
  const first = piece(2, 4, 'large'), second = piece(15, 7, 'large');
  const campaign = party(first, second);
  const active = currentScene(campaign);
  active.grid = board(18, 9);
  expect(createScene(campaign, info(), null)).toBe(true);
  const copy = currentScene(campaign, true);
  expect(copy.tokens[0]).toMatchObject({ x: 2, y: 4, figure: first.figure });
  expect(copy.tokens[1]).toMatchObject({ x: 2, y: 6, figure: second.figure });
  expect(copy.tokens[1]!.movement).toEqual({ speed: exampleSpeed, spent: 0 });
  verifyLayout(copy.tokens);
  copy.tokens[0]!.figure!.side = 'enemy';
  copy.tokens[0]!.figure!.size = 'tiny';
  copy.tokens[0]!.figure!.facing = 180;
  first.name = 'Элли';
  expect(syncParty(campaign, active)).toBe(true);
  expect(copy.tokens[0]).toMatchObject({ name: first.name, figure: { size: 'tiny', side: 'enemy', facing: 180 } });
  expect(first.figure).toMatchObject({ size: 'large', side: 'neutral', facing: 90 });
  expect(second).toMatchObject({ x: 15, y: 7, movement: { spent: 10, odd: true } });
});

function fromWiderScene(widths: number[]) {
  let x = 2;
  const campaign = party(...widths.map(width => {
    const size = width >= 4 ? 'gargantuan' : width === 3 ? 'huge' : width === 2 ? 'large' : 'small';
    const hero = piece(x, 0, size, width >= 4 ? width : undefined);
    x += width;
    return hero;
  }));
  currentScene(campaign).grid = board(x, 9);
  return campaign;
}

it('repacks the full party when preserving the first 8×8 footprint would split the remaining space', () => {
  const campaign = fromWiderScene([8, 8, 1, 1, 1, 1, 1, 1]);
  const before = structuredClone(currentScene(campaign));
  expect(createScene(campaign, info(), null)).toBe(true);
  expect(currentScene(campaign)).toEqual(before);
  expect(currentScene(campaign, true).tokens.map(t => t.id)).toEqual(before.tokens.map(t => t.id));
  verifyLayout(currentScene(campaign, true).tokens);
});

it('backtracks when neither a horizontal nor a vertical first-fit sweep places all figures', () => {
  const campaign = fromWiderScene([3, 5, 2, 3, 4, 7, 3, 2]);
  expect(createScene(campaign, info(), null)).toBe(true);
  verifyLayout(currentScene(campaign, true).tokens);
});

it('leaves the party and selected location untouched if there is no layout', () => {
  for (const widths of [[8, 8, 8], [6, 6, 6]]) {
    const campaign = fromWiderScene(widths);
    const before = structuredClone(campaign);
    expect(createScene(campaign, info(), null)).toBe(false);
    expect(campaign).toEqual(before);
  }
});

it('finds a full footprint for late arrivals on every other scene without displacing a resident', () => {
  const campaign = party();
  const active = currentScene(campaign);
  createScene(campaign, info(), null);
  const copy = currentScene(campaign, true);
  copy.grid = board(3, 3);
  const blocker = mob(1, 1, 'medium');
  copy.tokens.push(blocker);
  const hero = piece(12, 3, 'huge');
  active.tokens.push(hero);
  expect(syncParty(campaign, active)).toBe(false);
  expect(copy.tokens).toEqual([blocker]);
  blocker.hidden = true;
  expect(syncParty(campaign, active)).toBe(true);
  expect(copy.tokens[1]).toMatchObject({ id: hero.id, x: 0, y: 0, figure: hero.figure });
  expect(copy.tokens[1]!.figure).not.toBe(hero.figure);
});

it('checks all scenes before updating any and reserves larger footprints before smaller arrivals', () => {
  const campaign = party();
  const source = currentScene(campaign);
  createScene(campaign, info(), null);
  const room = currentScene(campaign, true);
  room.grid = board(4, 3);
  createScene(campaign, info(), null);
  const narrow = currentScene(campaign, true);
  narrow.grid = board(3, 3);
  source.tokens.push(piece(0, 0), piece(4, 0, 'huge'));
  const before = structuredClone(campaign);
  expect(syncParty(campaign, source)).toBe(false);
  expect(campaign).toEqual(before);
  narrow.grid = board(4, 3);
  expect(syncParty(campaign, source)).toBe(true);
  for (const scene of [room, narrow]) {
    expect(scene.tokens.map(t => t.id)).toEqual(source.tokens.map(t => t.id));
    expect(scene.tokens[0]!.x).toBe(3);
    expect(scene.tokens[1]).toMatchObject({ x: 0, y: 0 });
  }
});

it('keeps a free cell for a medium arrival when a tiny one can share with a resident', () => {
  const campaign = party();
  const source = currentScene(campaign);
  createScene(campaign, info(), null);
  const room = currentScene(campaign, true);
  room.grid = board(2, 1);
  room.tokens.push(mob(1, 0, 'tiny'));
  source.tokens.push(piece(0, 0, 'tiny'), piece(1, 0));
  expect(syncParty(campaign, source)).toBe(true);
  expect(room.tokens.map(t => t.x)).toEqual([1, 1, 0]);
});

it.each([true, false])('reports the actual intersection cell when switching to hidden=%s', hidden => {
  const pieces = [mob(0, 0, 'huge', hidden), mob(2, 2, 'large', !hidden)];
  const members = new Set(pieces.map(t => t.id));
  expect(groupCollision(pieces, new Set(), hidden)).toBeUndefined();
  const intersection: Cell = { x: 2, y: 2 };
  for (const tokens of [pieces, [...pieces].reverse()]) {
    expect(groupCollision(tokens, members, hidden)).toEqual(intersection);
    expect(applyGroup(tokens, {
      type: 'group', previous: null, name: 'Засада', hidden, expected: [], members: [...members],
    })).toBe('occupied');
  }
});

it('adds all tiny members before accepting a group reveal, including overlaps within a mixed group', () => {
  const tokens = Array.from({ length: 5 }, (_, i) => mob(3, 3, 'tiny', i > 1));
  const members = new Set(tokens.slice(0, 4).map(t => t.id));
  expect(groupCollision(tokens, members, false)).toBeUndefined();
  members.add(tokens[4]!.id);
  expect(groupCollision(tokens, members, false)).toEqual({ x: 3, y: 3 });
  const big = mob(2, 2, 'large');
  expect(groupCollision([big, tokens[2]!], members, false)).toEqual({ x: 3, y: 3 });
});

it('repacks a strip wider than a 32-bit mask without overlapping the first figure', () => {
  const campaign = fromWiderScene([8, 8, 8, 8, 8]);
  const target = board(40, 8);
  expect(createScene(campaign, info(), null, target)).toBe(true);
  const scene = currentScene(campaign, true);
  expect(scene.grid).toEqual(target);
  expect(scene.tokens.map(t => t.x).sort((a, b) => a - b)).toEqual([0, 8, 16, 24, 32]);
  expect(scene.tokens.every(t => t.y === 0)).toBe(true);
});
