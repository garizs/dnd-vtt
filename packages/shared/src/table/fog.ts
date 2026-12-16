import type { Cell, Grid, Token } from './protocol.ts';
import { fits, span } from './footprint.ts';

type Bounds = Pick<Grid, 'cols' | 'rows'>;
export type FogShape = { kind: 'brush' | 'rect' | 'polygon'; points: Cell[]; radius: number };

// Row-major, no gaps between rows. The first cell is the high bit (8) of
// the first hex digit. One means revealed. Unused low bits must stay zero.
const bit = (index: number) => 8 >> (index % 4);
const revealed = (mask: string, index: number) =>
  (Number.parseInt(mask[index >> 2]!, 16) & bit(index)) !== 0;

export function validateFog(mask: string, grid: Bounds): boolean {
  const size = grid.cols * grid.rows;
  if (typeof mask !== 'string' || mask.length !== Math.ceil(size / 4) || /[^0-9a-f]/i.test(mask)) return false;
  const padding = 4 * mask.length - size;
  return (Number.parseInt(mask.at(-1)!, 16) & ((1 << padding) - 1)) === 0;
}

export function fillFog(grid: Bounds, open: boolean): string {
  const size = grid.cols * grid.rows;
  if (!open) return '0'.repeat(Math.ceil(size / 4));
  return 'f'.repeat(Math.floor(size / 4)) + ['', '8', 'c', 'e'][size % 4];
}

function onBoard({ x, y }: Cell, grid: Bounds, crossing = false) {
  const edge = crossing ? 1 : 0;
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < grid.cols + edge && y >= 0 && y < grid.rows + edge;
}

export function visibleCell(mask: string | undefined, grid: Bounds, at: Cell): boolean {
  if (!onBoard(at, grid)) return false;
  return mask === undefined || (validateFog(mask, grid) && revealed(mask, at.y * grid.cols + at.x));
}

// Check one token without decoding the whole map for a single tile request.
export function visibleToken(mask: string | undefined, grid: Bounds, token: Token): boolean {
  if (token.hidden || !fits(token, grid)) return false;
  if (mask === undefined) return true;
  if (!validateFog(mask, grid)) return false;
  const n = span(token);
  for (let y = token.y; y < token.y + n; y++) {
    for (let x = token.x; x < token.x + n; x++) if (!revealed(mask, y * grid.cols + x)) return false;
  }
  return true;
}

// Only absent fog means unrestricted access. Corrupt masks grant no cells.
export function revealedCells(mask: string | undefined, grid: Bounds): Set<number> | undefined {
  if (mask === undefined) return;
  const cells = new Set<number>();
  if (validateFog(mask, grid)) {
    for (let i = 0; i < grid.cols * grid.rows; i++) if (revealed(mask, i)) cells.add(i);
  }
  return cells;
}

type Span = (y: number, left: number, right: number) => void;

function brush(points: Cell[], radius: number, span: Span) {
  function stamp(x: number, y: number) {
    for (let dy = -radius; dy <= radius; dy++) {
      const dx = Math.floor(Math.sqrt(radius * radius - dy * dy));
      span(y + dy, x - dx, x + dx);
    }
  }
  const first = points[0]!;
  stamp(first.x, first.y);
  // One stamp per step along the longer axis, even for sparse pointer events.
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    for (let j = 1; j <= steps; j++) {
      stamp(Math.round(a.x + dx * j / steps), Math.round(a.y + dy * j / steps));
    }
  }
}

function polygon(points: Cell[], rows: number, span: Span) {
  if (points.length < 3) return;
  const a = points[0]!;
  const b = points.find(p => p.x !== a.x || p.y !== a.y);
  if (!b || points.every(p => (p.x - a.x) * (b.y - a.y) === (p.y - a.y) * (b.x - a.x))) return;
  // Even-odd fill at cell centers, including centers on the contour.
  // Integer vertices never lie on a scanline through y + 0.5.
  for (let y = 0; y < rows; y++) {
    const crossings: number[] = [];
    let prev = points.at(-1)!;
    for (const next of points) {
      if ((prev.y > y) !== (next.y > y)) {
        crossings.push(prev.x + (next.x - prev.x) * (y + 0.5 - prev.y) / (next.y - prev.y));
      }
      prev = next;
    }
    crossings.sort((x, z) => x - z);
    for (let i = 0; i < crossings.length; i += 2) {
      span(y, Math.ceil(crossings[i]! - 0.5), Math.floor(crossings[i + 1]! - 0.5));
    }
  }
}

export function paintFog(mask: string | undefined, grid: Bounds, shape: FogShape, open: boolean): string {
  const { cols, rows } = grid;
  const { kind, points, radius } = shape;
  const base = mask !== undefined && validateFog(mask, grid) ? mask : fillFog(grid, mask === undefined);
  if (!points.length || !points.every(p => onBoard(p, grid, kind === 'polygon'))) return base;
  if (kind === 'brush' && (!Number.isInteger(radius) || radius < 0)) return base;
  const digits = Array.from(base, digit => Number.parseInt(digit, 16));
  function span(y: number, left: number, right: number) {
    if (y < 0 || y >= rows) return;
    for (let x = Math.max(0, left); x <= Math.min(cols - 1, right); x++) {
      const index = y * cols + x;
      const digit = index >> 2;
      digits[digit] = open ? digits[digit]! | bit(index) : digits[digit]! & ~bit(index);
    }
  }
  if (kind === 'brush') {
    if (radius >= Math.hypot(cols - 1, rows - 1)) return fillFog(grid, open);
    brush(points, radius, span);
  }
  if (kind === 'rect' && points.length === 2) {
    const a = points[0]!, b = points[1]!;
    for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) {
      span(y, Math.min(a.x, b.x), Math.max(a.x, b.x));
    }
  }
  if (kind === 'polygon') polygon(points, rows, span);
  return digits.map(n => n.toString(16)).join('');
}

// A single SVG path in grid units, with one rectangle per hidden run.
export function fogPath(mask: string | undefined, grid: Bounds): string {
  if (mask === undefined) return '';
  const { cols, rows } = grid;
  if (!validateFog(mask, grid) || /^0+$/.test(mask)) return `M0 0H${cols}V${rows}H0Z`;
  let path = '';
  for (let y = 0; y < rows; y++) {
    let start = 0;
    for (let x = 0; x <= cols; x++) {
      if (x < cols && !revealed(mask, y * cols + x)) continue;
      if (start < x) path += `M${start} ${y}H${x}v1H${start}Z`;
      start = x + 1;
    }
  }
  return path;
}
