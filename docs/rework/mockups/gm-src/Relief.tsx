import type { Field } from "./field";
const CELL = 52.75;
/** Возвышения золотистые, углубления синие. Штрихи уступа смотрят в сторону спуска. */
export function Relief({ f, numbers }: { f: Field; numbers?: boolean }) {
  const list = Object.entries(f.heights).filter(([, h]) => h), seen = new Set<string>(); if (!list.length && !Object.keys(f.edges).length) return null;
  // Одно число на сплошную площадку, при правке высоты число в каждой клетке.
  const label = list.filter(([k, h]) => { if (numbers) return true; if (seen.has(k)) return false; const go = [k]; while (go.length) { const c = go.pop()!; if (seen.has(c)) continue; seen.add(c); const [x, y] = c.split(",").map(Number); for (const n of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (f.heights[n.join()] === h) go.push(n.join()); } return true; });
  return <>{list.map(([k, h]) => { const [x, y] = k.split(",").map(Number); return <u key={k} className="high" style={{ left: x * CELL, top: y * CELL, background: h > 0 ? `rgba(240,190,90,${Math.min(.42, .1 + h / 110)})` : `rgba(60,140,220,${Math.min(.45, .12 - h / 110)})` }} />; })}
    <svg className="relief" width={f.cols * CELL} height={f.rows * CELL}>{Object.entries(f.edges).map(([k, kind]) => { const [xs, ys, d] = k.split(","), x = +xs, y = +ys, e = d === "E", x1 = (e ? x + 1 : x) * CELL, y1 = (e ? y : y + 1) * CELL, x2 = (x + 1) * CELL, y2 = (y + 1) * CELL, a = f.heights[k.slice(0, -2)] ?? 0, b = f.heights[(e ? x + 1 : x) + "," + (e ? y : y + 1)] ?? 0, down = a >= b ? 9 : -9;
      return <g key={k}><line className={kind} x1={x1} y1={y1} x2={x2} y2={y2} />{kind === "ledge" && [.2, .5, .8].map(t => e ? <line key={t} className="tick" x1={x1} y1={y1 + CELL * t} x2={x1 + down} y2={y1 + CELL * t} /> : <line key={t} className="tick" x1={x1 + CELL * t} y1={y1} x2={x1 + CELL * t} y2={y1 + down} />)}</g>; })}
      {label.map(([k, h]) => { const [x, y] = k.split(",").map(Number); return <text key={k} x={(x + .5) * CELL} y={(y + .5) * CELL}>{h > 0 ? "+" : ""}{h}</text>; })}</svg></>;
}
