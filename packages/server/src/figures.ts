import { canPlace, figureOf, fits, footprint, sizeOf, span, tinyCapacity, type Figure } from '@vtt/shared/table/footprint.ts';
import { spansWall } from '@vtt/shared/table/movement.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import { defaultGrid, type Cell, type Token } from '@vtt/shared/table/protocol.ts';
import type { Scene } from './locations.ts';
import { terrainFor } from './terrain.ts';

// The draft is discarded as a whole on failure. Only the anchor is stored.
export function setFigure(scene: Scene, token: Token, figure: Figure, strict: boolean) {
  const grid = scene.grid ?? defaultGrid;
  if (scene.pendingMove) return 'pending';
  const before = span(token);
  token.figure = figure;
  if (!fits(token, grid)) return 'fit';
  if (before !== span(token) && scene.terrain?.relief && spansRelief(scene.terrain.relief, token, span(token))) return 'blocked';
  if (!canPlace(scene.tokens, token)) return 'occupied';
  if (strict && before !== span(token) && spansWall(token, token, grid, terrainFor(scene, true).ground)) return 'blocked';
  if (token.stats?.creature) token.stats.creature = { ...token.stats.creature, size: figure.size };
  token.figureRevision = (token.figureRevision ?? 0) + 1;
}

export function resizeTemplate(scene: Scene, token: Token, size: Figure['size'], strict: boolean) {
  if (sizeOf(token) === size) return;
  const { side, facing, emblem } = figureOf(token);
  return setFigure(scene, token, { size, side, facing, emblem }, strict);
}

// Reserve complete footprints before creating any copies. A small occupancy
// grid avoids rescanning every token for each candidate in a crowded room.
export function deployment(scene: Scene, token: Token, count: number, strict: boolean) {
  const grid = scene.grid ?? defaultGrid;
  if (!fits(token, grid)) return 'fit';
  const { cols, rows } = grid;
  const ground = strict && span(token) > 1 ? terrainFor(scene, true).ground : undefined;
  const occupied = new Uint8Array(cols * rows);
  const opposite = new Set<number>();
  const index = ({ x, y }: Cell) => y * cols + x;
  function reserve(piece: Token, at: Cell) {
    const cost = sizeOf(piece) === 'tiny' ? 1 : tinyCapacity;
    for (const p of footprint(piece, at)) {
      const i = index(p);
      if (!!piece.hidden !== !!token.hidden) opposite.add(i);
      else occupied[i] = occupied[i]! + cost;
    }
  }
  for (const other of scene.tokens) reserve(other, other);
  const cost = sizeOf(token) === 'tiny' ? 1 : tinyCapacity;
  function reason(at: Cell, automatic: boolean) {
    if (scene.terrain?.relief && spansRelief(scene.terrain.relief, at, span(token))) return 'blocked';
    for (const p of footprint(token, at)) {
      const i = index(p);
      if (occupied[i]! + cost > tinyCapacity || (automatic && opposite.has(i))) return 'occupied';
    }
    if (spansWall(token, at, grid, ground)) return 'blocked';
  }
  const error = reason(token, false);
  if (error) return error;
  const result: Cell[] = [{ x: token.x, y: token.y }];
  if (count === 1) return result;
  reserve(token, token);
  const distance = (p: Cell) => Math.max(Math.abs(p.x - token.x), Math.abs(p.y - token.y));
  const candidates = Array.from({ length: cols * rows }, (_, i) => ({ x: i % cols, y: Math.floor(i / cols) }))
    .filter(p => fits(token, grid, p)).sort((a, b) => distance(a) - distance(b));
  for (const p of candidates) {
    while (!reason(p, true)) {
      result.push(p);
      if (result.length === count) return result;
      reserve(token, p);
    }
  }
  return 'full';
}
