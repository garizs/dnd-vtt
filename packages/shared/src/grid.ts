/**
 * Map grid model (ТЗ, раздел 4 «Модель сетки»).
 * Scene coordinates are stored in cells, never in pixels: recalibrating the grid
 * must not move tokens, walls or fog (ТЗ, раздел 10).
 */
export type GridType = 'square' | 'hex-vertical' | 'hex-horizontal';

export interface GridSpec {
  type: GridType;
  /** Pixels per cell in the original image, fractional. */
  cellPx: number;
  /** Pixel position of the top-left corner of cell (0, 0) in the original image. */
  offsetX: number;
  offsetY: number;
  cols: number;
  rows: number;
  feetPerCell: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Cell coordinates (fractional) -> image pixels. Square grids only for now. */
export function cellToPx(grid: GridSpec, cell: Point): Point {
  return { x: grid.offsetX + cell.x * grid.cellPx, y: grid.offsetY + cell.y * grid.cellPx };
}

/** Image pixels -> cell coordinates (fractional). */
export function pxToCell(grid: GridSpec, px: Point): Point {
  return { x: (px.x - grid.offsetX) / grid.cellPx, y: (px.y - grid.offsetY) / grid.cellPx };
}

/**
 * Universal VTT stores everything in grid units; pixels = (p − map_origin) × pixels_per_grid
 * (ТЗ, раздел 4 «Разбор Universal VTT»).
 */
export function uvttToPx(p: Point, mapOrigin: Point, pixelsPerGrid: number): Point {
  return { x: (p.x - mapOrigin.x) * pixelsPerGrid, y: (p.y - mapOrigin.y) * pixelsPerGrid };
}
