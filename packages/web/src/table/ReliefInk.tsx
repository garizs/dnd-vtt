import { memo, useId, useMemo } from 'react';
import { defaultGrid, inBounds, type Cell, type Grid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { edgeKey, heightKey, spansExcluded, type Relief, type ReliefKind } from '@vtt/shared/table/relief.ts';
import { msg } from './i18n.ts';
import { atHeight, edgeCells, neighbours, obstacle } from './relief-draft.ts';
import './relief-ink.css';

export const edgeNames = {
  ledge: msg('Уступ'), cliff: msg('Отвесная скала'), gentle: msg('Плавный склон'),
  steep: msg('Крутой склон'), stairs: msg('Лестница'), ask: msg('С разрешения мастера'),
  pass: msg('Проход'), forward: msg('Только вправо или вниз'), back: msg('Только влево или вверх'),
} satisfies Record<ReliefKind, string>;
export const signedFeet = (height: number) => msg`${height > 0 ? '+' : ''}${height} фт`;

export function routeNote(value: Relief, start: Cell, at: Cell, side: number, grid: Grid, fog?: string, path?: Cell[]) {
  if (spansExcluded(value, at, side)) return msg('Здесь нет места для фигуры в границах поля.');
  const hit = obstacle(value, start, at, side, grid, fog);
  const transitions = new Set<ReliefKind>();
  for (let i = 1; path && i < path.length; i++) {
    const from = path[i - 1]!, to = path[i]!;
    // Name an exact cardinal crossing only. A diagonal may touch two
    // different edges at a corner and has no unique passage label.
    if (from.x !== to.x && from.y !== to.y) continue;
    const kind = value.edges[edgeKey(from, to)];
    if (kind) transitions.add(kind);
  }
  if (hit) {
    const name = edgeNames[hit.kind];
    const edge = hit.difference ? msg`${name} · перепад ${hit.difference} фт` : name;
    if (transitions.has('stairs')) return msg`${edge}. Путь по лестнице.`;
    return path ? msg`${edge}. Путь в обход.` : msg`${edge}. Прямой шаг закрыт.`;
  }
  const height = atHeight(value, at);
  if (transitions.has('steep')) return msg('Крутой склон · трудная местность');
  if (transitions.has('stairs')) return msg`Лестница · высота у цели ${signedFeet(height)}`;
  if (height || atHeight(value, start)) return msg`Высота у цели ${signedFeet(height)}`;
}

export function ReliefNote({ actor, view, at, path }: { actor: Token; view: View; at: Cell; path?: Cell[] }) {
  const relief = view.ground?.relief ?? view.terrain?.relief;
  if (!relief) return null;
  const note = routeNote(relief, actor, at, span(actor), view.grid ?? defaultGrid, view.self ? view.fog : undefined, path);
  return note ? <small className="relief-note" data-testid="relief-note">{note}</small> : null;
}

function seam(key: string, kind: ReliefKind, value: Relief) {
  const [a, b] = edgeCells(key);
  const dx = b.x - a.x, dy = b.y - a.y;
  const x = b.x, y = b.y;
  const point = (t: number, v = 0) => (x + dy * t + dx * v).toFixed(2) + ' ' + (y + dx * t + dy * v).toFixed(2);
  const line = (start: number, end: number, offset = 0) => 'M' + point(start, offset) + 'L' + point(end, offset);
  const tooth = (t: number, length: number) => 'M' + point(t) + 'L' + point(t, length);
  const down = atHeight(value, a) >= atHeight(value, b) ? 1 : -1;
  const arrow = (dir: number) => 'M' + point(.36) + 'L' + point(.5, dir * .15) + 'L' + point(.64);
  switch (kind) {
    case 'cliff': return line(0, 1) + line(0, 1, .09 * down) + tooth(.22, down * .24) + tooth(.5, down * .24) + tooth(.78, down * .24);
    case 'ledge': return line(0, 1) + tooth(.22, down * .17) + tooth(.78, down * .17);
    case 'steep': return line(0, 1) + arrow(down);
    case 'gentle': return line(0, .38) + line(.62, 1);
    case 'stairs': return line(.2, .8) + line(.2, .8, .16) + line(.2, .8, -.16);
    case 'ask': return line(.3, .7, .2) + 'L' + point(.7, -.2) + 'L' + point(.3, -.2) + 'Z';
    case 'pass': return arrow(1) + arrow(-1);
    case 'forward': return arrow(1);
    case 'back': return arrow(-1);
  }
}

function contours(value: Relief, grid: Grid, avoid?: Cell, side = 1) {
  const completed = new Set<string>();
  const labels: { cell: Cell; height: number }[] = [];
  let above = '', below = '', outline = '';
  for (const [key, height] of Object.entries(value.heights)) {
    if (completed.has(key)) continue;
    const [x, y] = key.split(',').map(Number);
    const zone = [{ x: x!, y: y! }];
    let totalX = 0, totalY = 0;
    completed.add(key);
    for (const p of zone) {
      totalX += p.x;
      totalY += p.y;
      const square = 'M' + p.x + ' ' + p.y + 'h1v1h-1Z';
      if (height > 0) above += square;
      else below += square;
      for (const q of neighbours(p)) {
        if (height !== atHeight(value, q) || !inBounds(q, grid)) {
          outline += 'M' + Math.max(p.x, q.x) + ' ' + Math.max(p.y, q.y) + (p.x === q.x ? 'h1' : 'v1');
        } else if (!completed.has(heightKey(q))) {
          completed.add(heightKey(q));
          zone.push(q);
        }
      }
    }
    // A centroid alone can fall into a hollow zone. Pick its nearest member.
    const distance = (p: Cell) => {
      const overlaps = avoid && p.x >= avoid.x - 1 && p.x <= avoid.x + side
        && p.y >= avoid.y && p.y < avoid.y + side;
      return (p.x - totalX / zone.length) ** 2 + (p.y - totalY / zone.length) ** 2 + (overlaps ? 100 : 0);
    };
    if (labels.length < 128) labels.push({ cell: zone.reduce((a, b) => distance(a) <= distance(b) ? a : b), height });
  }
  return { above, below, outline, labels };
}

export const ReliefInk = memo(function ReliefInk({ value, grid, editing, highlight, avoid, side }: {
  value: Relief; grid: Grid; editing?: boolean; highlight?: string; avoid?: Cell; side?: number;
}) {
  const paths = useMemo(() => {
    const groups = new Map<ReliefKind, string>();
    for (const [key, kind] of Object.entries(value.edges)) {
      groups.set(kind, (groups.get(kind) ?? '') + seam(key, kind, value));
    }
    return Array.from(groups);
  }, [value]);
  const { above, below, outline, labels } = useMemo(() => contours(value, grid, avoid, side), [value, grid, avoid, side]);
  const stripes = useId();
  const holes = useMemo(() => {
    let path = '';
    if (value.bounds || value.excluded) {
      for (let y = 0; y < grid.rows; y++) {
        let start = 0;
        for (let x = 0; x <= grid.cols; x++) {
          if (x < grid.cols && spansExcluded(value, { x, y })) continue;
          if (start < x) path += 'M' + start + ' ' + y + 'H' + x + 'v1H' + start + 'Z';
          start = x + 1;
        }
      }
    }
    return path;
  }, [value, grid]);
  return <svg className={'relief-ink' + (editing ? ' editing' : '')} viewBox={'0 0 ' + grid.cols + ' ' + grid.rows}
    preserveAspectRatio="none" aria-hidden="true" data-testid="relief-ink">
    {above && <path d={above} fill="#ffc14b" opacity={editing ? .36 : .18} />}
    {below && <path d={below} fill="#5294ff" opacity={editing ? .42 : .22} />}
    {outline && <path d={outline} stroke="#ffedb1" strokeWidth=".03" opacity=".85" />}
    {holes && <>
      <defs><pattern id={stripes} width=".6" height=".6" patternUnits="userSpaceOnUse">
        <rect width=".6" height=".6" fill="#081114" fillOpacity=".63" />
        <path d="M0 .6L.6 0" stroke="#f7cdae" strokeOpacity=".55" strokeWidth=".05" />
      </pattern></defs>
      <path d={holes} fill={'url(#' + stripes + ')'} data-testid="relief-excluded" />
    </>}
    {value.bounds && <rect {...value.bounds} stroke="#95fcdc" strokeWidth=".07" fill="none" />}
    <g className="relief-seams">
      {highlight && value.edges[highlight] && <path className="hit" d={seam(highlight, value.edges[highlight], value)} />}
      {paths.map(([kind, d]) => <g key={kind} data-edge={kind}>
        <path className="backing" d={d} /><path d={d} />
      </g>)}
    </g>
    {labels.map(({ cell: p, height }) => {
      const label = signedFeet(height);
      const width = label.length * .19 + .3;
      const x = Math.max(width / 2, Math.min(grid.cols - width / 2, p.x + .5));
      return <g key={heightKey(p)} transform={'translate(' + x + ' ' + (p.y + .5) + ')'}>
        <rect x={-width / 2} y="-.28" rx=".1" width={width} height=".56" fill="#101917" fillOpacity=".93"
          stroke={height < 0 ? '#96d6ff' : '#ffcf77'} strokeWidth=".03" />
        <text textAnchor="middle" y=".115" fill="#fff5de" fontSize=".32" fontWeight="700">{label}</text>
      </g>;
    })}
  </svg>;
});
