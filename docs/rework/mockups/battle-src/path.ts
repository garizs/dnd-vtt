export type Cell = [number, number];
export interface Step { steps: number; danger: number; prev?: string }
export const key = (p: Cell) => p[0] + "," + p[1];
/** Кратчайший путь по клеткам. Из равных выбирается тот, где меньше ударов вслед, затем более прямой. */
export function routes(from: Cell, max: number, wall: (p: Cell) => boolean, danger: (a: Cell, b: Cell) => number, land: { cols: number; rows: number; weight: (p: Cell, from: Cell) => number; barred: (a: Cell, b: Cell) => boolean } = { cols: 16, rows: 9, weight: () => 1, barred: () => false }) {
  const best = new Map<string, Step & { cost: number; done?: boolean }>([[key(from), { steps: 0, danger: 0, cost: 0 }]]);
  for (;;) {
    let at = "", low = Infinity; for (const [k, v] of best) if (!v.done && v.cost < low) { low = v.cost; at = k; } if (!at) return best as Map<string, Step>;
    const node = best.get(at)!; node.done = true; if (node.steps >= max) continue; const a = at.split(",").map(Number) as Cell;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const b: Cell = [a[0] + dx, a[1] + dy]; if (!dx && !dy || b[0] < 0 || b[1] < 0 || b[0] >= land.cols || b[1] >= land.rows || wall(b) || land.barred(a, b)) continue;
      const step = land.weight(b, a); if (node.steps + step > max) continue;
      const hit = danger(a, b), cost = node.cost + 1000 * step + hit * 20 + (dx && dy ? 1 : 0), old = best.get(key(b)); if (!old || cost < old.cost) best.set(key(b), { steps: node.steps + step, danger: node.danger + hit, prev: at, cost });
    }
  }
}
export function pathTo(map: Map<string, Step>, to: Cell): Cell[] { const list: Cell[] = []; for (let k: string | undefined = key(to); k && map.get(k)?.prev !== undefined; k = map.get(k)!.prev) list.unshift(k.split(",").map(Number) as Cell); return list; }
