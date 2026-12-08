import { describe, expect, it } from 'vitest';
import { buildLevels, chooseLevel, levelForCap, visibleTiles, type PyramidInfo } from './pyramid.ts';

const info: PyramidInfo = {
  name: 't',
  width: 8192,
  height: 6144,
  tileSize: 1024,
  format: 'webp',
  levels: buildLevels(8192, 6144, 1024),
};

describe('tile pyramid', () => {
  it('halves until one tile', () => {
    expect(info.levels.map((l) => [l.width, l.height, l.cols, l.rows])).toEqual([
      [8192, 6144, 8, 6],
      [4096, 3072, 4, 3],
      [2048, 1536, 2, 2],
      [1024, 768, 1, 1],
    ]);
  });

  it('picks the coarsest level with ≥ 1 texel per device pixel', () => {
    expect(chooseLevel(info, 2)).toBe(0);
    expect(chooseLevel(info, 1)).toBe(0);
    expect(chooseLevel(info, 0.6)).toBe(0);
    expect(chooseLevel(info, 0.5)).toBe(1);
    expect(chooseLevel(info, 0.3)).toBe(1);
    expect(chooseLevel(info, 0.01)).toBe(3);
    expect(chooseLevel(info, 2, 1)).toBe(1);
  });

  it('caps a phone at a 4096 px map', () => {
    expect(levelForCap(info, 4096)).toBe(1);
    expect(levelForCap(info, 0)).toBe(0);
  });

  it('lists visible tiles', () => {
    expect(visibleTiles(info, 0, { x: 100, y: 100, width: 800, height: 800 })).toEqual([{ col: 0, row: 0 }]);
    expect(visibleTiles(info, 1, { x: 0, y: 0, width: 8192, height: 6144 })).toHaveLength(12);
    expect(visibleTiles(info, 0, { x: 2100, y: 0, width: 10, height: 10 }, 1)).toHaveLength(6);
  });
});
