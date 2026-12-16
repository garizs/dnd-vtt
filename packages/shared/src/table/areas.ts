import { feetPerCell } from './movement.ts';
import { defaultGrid, type Area, type Cell, type Grid } from './protocol.ts';

// Tolerance for floating-point error at a shared edge or vertex.
const epsilon = 1e-10;

// PHB 2014 pp. 204–205 / SRD 5.1 p. 103. A cone's far width equals its
// length. The near midpoint for cubes and lines is our editor convention.
export function areaPolygon({ kind, origin, angle, size, width }: Area): Cell[] {
  if (kind === 'sphere' || kind === 'cylinder') return [];
  const length = size / feetPerCell;
  const half = (kind === 'line' ? width / feetPerCell : length) / 2;
  const radians = angle * Math.PI / 180;
  const dx = angle === 90 || angle === 270 ? 0 : Math.cos(radians);
  const dy = angle === 0 || angle === 180 ? 0 : Math.sin(radians);
  const point = (forward: number, side: number) => ({
    x: origin.x + forward * dx - side * dy,
    y: origin.y + forward * dy + side * dx,
  });
  const far = [point(length, -half), point(length, half)];
  return kind === 'cone' ? [{ ...origin }, ...far] : [point(0, -half), ...far, point(0, half)];
}

// DMG 2014 p. 250. The origin is a grid intersection, so each square lies
// in one quadrant. Reflect it into the first and integrate the disk over it.
function circleTest({ origin, size }: Area) {
  const r = size / feetPerCell;
  const arc = (t: number) => Math.sqrt(Math.max(0, r * r - t * t));
  const integral = (t: number) => (t * arc(t) + r * r * Math.asin(t / r)) / 2;
  return (col: number, row: number) => {
    const x = Math.abs(col + 0.5 - origin.x) - 0.5;
    const y = Math.abs(row + 0.5 - origin.y) - 0.5;
    if (x * x + y * y >= r * r) return false;
    if ((x + 1) ** 2 + (y + 1) ** 2 <= r * r) return true;
    // From x to a the square is full, from a to b the arc cuts through it.
    const a = Math.max(x, arc(y + 1));
    const b = Math.min(x + 1, arc(y));
    const covered = a - x + integral(b) - integral(a) - y * (b - a);
    return covered >= 0.5 - epsilon; // DMG 2014 p. 250, circular areas only.
  };
}

// The table counts any positive overlap for noncircular shapes. DMG 2014
// p. 250 gives the half-square threshold only for circular areas.
// Separating axes are the normals of the square and the convex template.
function polygonTest(vertices: Cell[]) {
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }];
  for (const [i, a] of vertices.entries()) {
    const b = vertices[(i + 1) % vertices.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    axes.push({ x: (a.y - b.y) / length, y: (b.x - a.x) / length });
  }
  const bands = axes.map(({ x, y }) => {
    const projections = vertices.map(v => x * v.x + y * v.y);
    // Expand by the projected half-width of a unit square to test its center.
    const half = (Math.abs(x) + Math.abs(y)) / 2;
    return { x, y, min: Math.min(...projections) - half, max: Math.max(...projections) + half };
  });
  return (col: number, row: number) => bands.every(({ x, y, min, max }) => {
    const center = (col + 0.5) * x + (row + 0.5) * y;
    return center > min + epsilon && center < max - epsilon;
  });
}

export function areaCells(area: Area, { cols, rows }: Pick<Grid, 'cols' | 'rows'> = defaultGrid): Cell[] {
  const vertices = areaPolygon(area);
  const intersects = vertices.length ? polygonTest(vertices) : circleTest(area);
  const cells: Cell[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (intersects(x, y)) cells.push({ x, y });
  }
  return cells;
}
