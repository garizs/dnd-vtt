import type { Cell } from "../battle/path";
export interface Wall { a: Cell; b: Cell; door?: boolean; open?: boolean }
/** Поле в клетках. Картинка положена под сетку: x, y — её угол, w, h — размер, всё в клетках. */
export interface Field { cols: number; rows: number; map: string; src?: string; x: number; y: number; w: number; h: number; walls: Wall[]; rough: string[]; fog: string[]; cover?: string[]; heights: Record<string, number>; edges: Record<string, Edge> }
/** Край зоны высоты, правила из docs/terrain.md: уступ не пускает, крутой склон вдвое дороже, плавный и лестница пускают. */
export type Edge = "ledge" | "steep" | "gentle" | "stairs";
export const MEADOW: Field = { cols: 16, rows: 9, map: "bridge", x: 0, y: 0, w: 16, h: 9, walls: [], rough: [], fog: [], heights: {}, edges: {} };
type P = [number, number];
const side = (p: P, q: P, r: P) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
const cross = (a: P, b: P, c: P, d: P) => { const e = 1e-9, p = side(a, b, c), q = side(a, b, d), r = side(c, d, a), s = side(c, d, b); return (p > e && q > e || p < -e && q < -e || r > e && s > e || r < -e && s < -e) ? false : Math.abs(p) > e || Math.abs(q) > e || Math.abs(r) > e || Math.abs(s) > e; };
/** Стена или закрытая дверь между двумя точками. */
export const walled = (f: Field, a: P, b: P) => f.walls.some(w => !w.open && cross(a, b, w.a, w.b));
type Body = { p: Cell; span?: number };
export const mid = (u: Body): P => [u.p[0] + (u.span ?? 1) / 2, u.p[1] + (u.span ?? 1) / 2];
/** Расстояние между краями фигур в футах: у крупных считается от ближайшей клетки. */
export const gap = (a: Body, b: Body) => 5 * Math.max(0, ...[0, 1].map(i => Math.max(b.p[i] - (a.p[i] + (a.span ?? 1) - 1), a.p[i] - (b.p[i] + (b.span ?? 1) - 1))));
export const overlaps = (a: Body, b: Body) => gap(a, b) === 0;
export const cellsOf = (u: Body): Cell[] => Array.from({ length: (u.span ?? 1) ** 2 }, (_, i) => [u.p[0] + i % (u.span ?? 1), u.p[1] + Math.floor(i / (u.span ?? 1))]);

export const edgeKey = (a: Cell, b: Cell) => a[0] === b[0] ? a[0] + "," + Math.min(a[1], b[1]) + ",S" : Math.min(a[0], b[0]) + "," + a[1] + ",E";
const edgesOf = (f: Field, a: Cell, b: Cell): (Edge | undefined)[] => { if (a[0] === b[0] || a[1] === b[1]) return [f.edges[edgeKey(a, b)]]; const p: Cell = [a[0], b[1]], q: Cell = [b[0], a[1]]; return [f.edges[edgeKey(a, p)], f.edges[edgeKey(p, b)], f.edges[edgeKey(a, q)], f.edges[edgeKey(q, b)]]; };
/** Уступ закрывает шаг. Наискосок угол уступа не срезать. */
export const ledged = (f: Field, a: Cell, b: Cell) => edgesOf(f, a, b).includes("ledge");
export const steep = (f: Field, a: Cell, b: Cell) => edgesOf(f, a, b).includes("steep");
/** Крупная фигура не встаёт поперёк уступа. */
export const straddles = (f: Field, u: Body) => { const l = cellsOf(u); return l.some(a => l.some(b => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1 && f.edges[edgeKey(a, b)] === "ledge")); };
export const heightAt = (f: Field, p: Cell) => f.heights[p[0] + "," + p[1]] ?? 0;
