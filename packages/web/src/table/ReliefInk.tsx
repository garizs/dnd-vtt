import { memo, useId, useMemo } from 'react';
import { defaultGrid, inBounds, type Cell, type Grid, type Token, type View } from '../../../shared/src/table/protocol.ts';
import { span } from '../../../shared/src/table/footprint.ts';
import { visibleCell } from '../../../shared/src/table/fog.ts';
import { edgeKey, heightKey, spansExcluded, type Relief, type ReliefKind } from '../../../shared/src/table/relief.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';
import { msg } from './i18n.ts';
import { atHeight, edgeCells, neighbours, obstacle } from './relief-draft.ts';


export const edgeNames = {
  ledge: msg('Уступ'), cliff: msg('Отвесная скала'), gentle: msg('Плавный склон'),
  steep: msg('Крутой склон'), stairs: msg('Лестница'), ask: msg('С разрешения мастера'),
  pass: msg('Проход'), forward: msg('Только вправо или вниз'), back: msg('Только влево или вверх'),
} satisfies Record<ReliefKind, string>;
export const signedFeet = (height: number) => msg`${height > 0 ? '+' : ''}${height} фт`;

/** The edge that stands in the way, or what the way leads over. */
function edgeNote(value: Relief, start: Cell, at: Cell, side: number, grid: Grid, fog?: string, path?: Cell[]) {
  if (spansExcluded(value, at, side)) return msg('Здесь не поместиться');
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
    const edge = hit.difference ? msg`${name} ${hit.difference} фт` : name;
    if (transitions.has('stairs')) return msg`${edge}, по лестнице`;
    return path ? msg`${edge}, в обход` : edge;
  }
  if (transitions.has('steep')) return msg('Крутой склон');
  if (transitions.has('stairs')) return msg`Лестница ${signedFeet(atHeight(value, at))}`;
}
/** The same for reading, before anything is refused: then the height of the place is told too, unless the fog hides it. */
export function routeNote(value: Relief, start: Cell, at: Cell, side: number, grid: Grid, fog?: string, path?: Cell[]) {
  const height = atHeight(value, at), known = !fog || visibleCell(fog, grid, at);
  return edgeNote(value, start, at, side, grid, fog, path) ?? (known && (height || atHeight(value, start)) ? msg`Высота ${signedFeet(height)}` : undefined);
}

const reliefOf = (view: View) => view.ground?.relief ?? view.terrain?.relief;
const told = (note: typeof edgeNote, view: View, actor: Token, at: Cell, path?: Cell[]) => {
  const relief = reliefOf(view);
  return relief && note(relief, actor, at, span(actor), view.grid ?? defaultGrid, view.self ? view.fog : undefined, path);
};
/** What of the relief is to blame for the refusal, in words. A height alone closes no way. The player hears only of what is open to him. */
export function reliefWords(view: View, actor: Token, at: Cell, path?: Cell[]): string | undefined {
  return told(edgeNote, view, actor, at, path);
}
/** A refusal and then the edge that stands in the way. */
export const withRelief = (refusal: string, words: string | undefined) => words ? refusal.replace(/\.?$/, '. ') + words : refusal;

function seam(key: string, kind: ReliefKind, value: Relief, editing?: boolean) {
  const [a, b] = edgeCells(key);
  const dx = b.x - a.x, dy = b.y - a.y;
  const x = b.x, y = b.y;
  const point = (t: number, v = 0) => (x + dy * t + dx * v).toFixed(2) + ' ' + (y + dx * t + dy * v).toFixed(2);
  const line = (start: number, end: number, offset = 0) => 'M' + point(start, offset) + 'L' + point(end, offset);
  const tooth = (t: number, length: number) => 'M' + point(t) + 'L' + point(t, length);
  const down = atHeight(value, a) >= atHeight(value, b) ? 1 : -1;
  const arrow = (dir: number) => 'M' + point(.36) + 'L' + point(.5, dir * .15) + 'L' + point(.64);
  if (editing) {
    // The break itself is meaningful. Do not draw the yellow perimeter
    // through a gate or stairway. Arrows always point across the edge.
    const gap = line(0, .2) + line(.8, 1);
    const tip = (d: number) => 'M' + point(.36, .06 * d) + 'L' + point(.5, .2 * d) + 'L' + point(.64, .06 * d);
    switch (kind) {
      case 'ledge':
      case 'cliff': {
        const cliff = kind === 'cliff';
        const marks = cliff ? [.08, .24, .4, .56, .72, .88] : [.13, .37, .63, .87];
        const lower = down === 1 ? b : a;
        const notch = (step: number) => {
          const turn = value.edges[edgeKey(lower, { x: lower.x + dy * step, y: lower.y + dx * step })];
          return turn === 'cliff' || turn === 'ledge';
        };
        const trimStart = notch(-1), trimEnd = notch(1);
        return line(0, 1) + (cliff ? line(0, 1, .075 * down) : '')
          + marks.map((p, i) => (trimStart && p < .25) || (trimEnd && p > .75) ? ''
            : tooth(p, down * ((cliff ? .30 : .21) - .055 * (i % 2)))).join('');
      }
      case 'steep': return line(0, 1) + arrow(down) + tooth(.19, .13 * down) + tooth(.81, .13 * down);
      case 'gentle': return gap + 'M' + point(.3, -.09 * down) + 'L' + point(.7, .09 * down);
      case 'stairs': return gap + line(.3, .7, -.16) + line(.3, .7) + line(.3, .7, .16)
        + 'M' + point(.3, -.24) + 'L' + point(.3, .24) + 'M' + point(.7, -.24) + 'L' + point(.7, .24);
      case 'ask': return gap + 'M' + point(.26) + 'L' + point(.5, .24) + 'L' + point(.74) + 'L' + point(.5, -.24) + 'Z';
      case 'pass': return gap + tip(1) + tip(-1);
      case 'forward': return gap + tip(1) + tooth(.5, -.18) + tooth(.5, .18);
      case 'back': return gap + tip(-1) + tooth(.5, .18) + tooth(.5, -.18);
    }
  }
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

type Region = { zone: Cell[]; height: number; cx: number; cy: number };
type EditorHints = { tokens?: Token[]; trail?: Cell[]; side?: number; cellPixels?: number; baseline?: boolean };
type Badge = { x: number; y: number; label: string; height: number; width: number; scale: number };

/** Keep the number inside its own patch when possible. On a small overview
 * prefer the largest regions and leave markers and the trial path clear.
 * Hovering a cell always gives the exact value, including tiny islands. */
function editorBadges(regions: Region[], relief: Relief, grid: Grid, { tokens, trail, side = 1, cellPixels = 65, baseline }: EditorHints) {
  const badges: Badge[] = [];
  if (!regions.length) return badges;
  const mask = new Set<string>();
  function reserve(p: Cell, size: number) {
    for (let x = p.x; x < p.x + size; x++) {
      for (let y = p.y; y < p.y + size; y++) mask.add(heightKey({ x, y }));
    }
  }
  for (const token of tokens ?? []) reserve(token, span(token));
  for (const p of trail ?? []) reserve(p, side);
  const natural = Math.max(36 / cellPixels, Math.min(1, 65 / cellPixels));
  function place({ zone, height, cx, cy }: Region) {
    const label = signedFeet(height);
    // A centred badge on a two-cell shelf must not cover its entrances.
    const extent = zone.reduce((b, p) => ({ left: Math.min(p.x, b.left), right: Math.max(p.x + 1, b.right) }),
      { left: grid.cols, right: 0 });
    const plate = .48 + label.length * .20 + (height ? .84 : 0);
    const scale = height ? Math.max(35 / cellPixels, Math.min(natural, (extent.right - extent.left - .38) / plate)) : natural;
    const width = plate * scale;
    const half = width / 2, h = .34 * scale;
    if (width > grid.cols || 2 * h > grid.rows) return;
    let best: Badge | undefined;
    let bestCost = Infinity;
    for (const cell of zone) {
      const middle = Math.max(cell.x, Math.min(cell.x + 1, cx));
      const x = Math.max(half, Math.min(grid.cols - half, height ? middle : cell.x + .5));
      const y = Math.max(h, Math.min(grid.rows - h, cell.y + .5));
      let cost = (x - cx) ** 2 + (y - cy) ** 2;
      if (cost >= bestCost) continue;
      if (badges.some(b => Math.abs(b.x - x) < (b.width + width) / 2 + .1 * scale && Math.abs(b.y - y) < .8 * scale)) continue;
      for (let i = Math.floor(x - half); i < x + half; i++) {
        for (let j = Math.floor(y - h); j < y + h; j++) {
          const p = { x: i, y: j };
          if (mask.has(heightKey(p)) || spansExcluded(relief, p)) cost = Infinity;
          else if (atHeight(relief, p) !== height) cost += 3;
        }
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = { x, y, label, height, width, scale };
      }
    }
    if (best) badges.push(best);
  }
  const largest = [...regions].sort((a, b) => b.zone.length - a.zone.length).slice(0, 128);
  for (const region of largest) place(region);
  // One unobtrusive reference grade for the largest plateau. Never guess a
  // zero in the masked projection used by the GM's player-view inspection.
  const main = largest[0]!;
  if (baseline && main.zone.length >= 4 && badges.length && badges.length < 24) {
    const zone: Cell[] = [];
    for (const { x, y } of main.zone) {
      const p = { x, y: y + 1 };
      if (!inBounds(p, grid) || atHeight(relief, p) !== 0) continue;
      const further = { x, y: y + 2 };
      zone.push(inBounds(further, grid) && !atHeight(relief, further) ? further : p);
    }
    place({ zone, height: 0, cx: main.cx, cy: main.cy + 2 });
  }
  return badges;
}

function HeightBadge({ x, y, label, height, width, scale }: Badge) {
  const half = width / scale / 2;
  const colour = height < 0 ? '#8dd5ff' : height > 0 ? '#ffd16c' : '#f7eeca';
  return <g className="elevation-badge" data-height={height}
    transform={'translate(' + x + ' ' + y + ') scale(' + scale + ')'}>
    <path d={'M' + (.10 - half) + ' -.33 H' + (half - .10) + ' l.10 .10 v.46 l-.10 .10 H' + (.10 - half) + ' l-.10 -.10 v-.46 Z'}
      fill="#091714" fillOpacity=".96" stroke={colour} strokeWidth=".025" />
    {height !== 0 && <path d="M0 .14 L.17 -.15 L.27 .02 L.36 -.09 L.52 .14" fill="none" stroke={colour}
      strokeWidth=".038" strokeLinejoin="round" strokeLinecap="round" transform={'translate(' + (.25 - half) + ' 0)'} />}
    <text textAnchor="middle" x={height ? .37 : 0} y=".125" fill="#fff6df" fontSize=".35" fontWeight="500">{label}</text>
  </g>;
}

function contours(value: Relief, grid: Grid, avoid?: Cell, side = 1, editing?: boolean, targetBadge?: boolean) {
  const regions: Region[] = [];
  let lowerRim = '';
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
          const segment = 'M' + Math.max(p.x, q.x) + ' ' + Math.max(p.y, q.y) + (p.x === q.x ? 'h1' : 'v1');
          if (editing && value.edges[edgeKey(p, q)]) continue;
          if (editing && height < 0) lowerRim += segment;
          else outline += segment;
        } else if (!completed.has(heightKey(q))) {
          completed.add(heightKey(q));
          zone.push(q);
        }
      }
    }
    if (editing) {
      regions.push({ zone, height, cx: totalX / zone.length + .5, cy: totalY / zone.length + .5 });
      continue;
    }
    // The route already labels the selected square. Retain other
    // disconnected areas even if they happen to share that height.
    if (targetBadge && avoid && zone.some(p => p.x === avoid.x && p.y === avoid.y)) continue;
    // A centroid alone can fall into a hollow zone. Pick its nearest member.
    const distance = (p: Cell) => {
      const overlaps = avoid && p.x >= avoid.x - 1 && p.x <= avoid.x + side
        && p.y >= avoid.y && p.y < avoid.y + side;
      return (p.x - totalX / zone.length) ** 2 + (p.y - totalY / zone.length) ** 2 + (overlaps ? 100 : 0);
    };
    if (labels.length < 128) labels.push({ cell: zone.reduce((a, b) => distance(a) <= distance(b) ? a : b), height });
  }
  return { above, below, outline, lowerRim, labels, regions };
}

export const ReliefInk = memo(function ReliefInk({ value, grid, editing, highlight, avoid, targetBadge, side, tokens, trail, cellPixels, baseline }: EditorHints & {
  value: Relief; grid: Grid; editing?: boolean; highlight?: string; avoid?: Cell; targetBadge?: boolean;
}) {
  const paths = useMemo(() => {
    const groups = new Map<ReliefKind, string>();
    for (const [key, kind] of Object.entries(value.edges)) {
      groups.set(kind, (groups.get(kind) ?? '') + seam(key, kind, value, editing));
    }
    return Array.from(groups);
  }, [value, editing]);
  const { above, below, outline, lowerRim, labels, regions } = useMemo(() =>
    contours(value, grid, avoid, side, editing, targetBadge), [value, grid, avoid, side, editing, targetBadge]);
  const badges = useMemo(() => editorBadges(regions, value, grid, { tokens, trail, side, cellPixels, baseline }),
    [regions, value, grid, tokens, trail, side, cellPixels, baseline]);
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
    preserveAspectRatio="none" aria-hidden="true" data-testid={testId('relief-ink')} data-editing={editing || undefined}>
    {above && <path d={above} fill={editing ? '#ffc13e' : '#ffc14b'} opacity={editing ? .44 : .18} />}
    {below && <path d={below} fill={editing ? '#4799fb' : '#5294ff'} opacity={editing ? .45 : .22} />}
    {lowerRim && <path d={lowerRim} className="zone-rim low" data-testid={testId('relief-low-rim')} />}
    {outline && (editing ? <path d={outline} className="zone-rim" /> :
      <path d={outline} stroke="#ffedb1" strokeWidth=".03" opacity=".85" />)}
    {holes && <>
      <defs><pattern id={stripes} width=".6" height=".6" patternUnits="userSpaceOnUse">
        <rect width=".6" height=".6" fill="#081114" fillOpacity=".63" />
        <path d="M0 .6L.6 0" stroke="#f7cdae" strokeOpacity=".55" strokeWidth=".05" />
      </pattern></defs>
      <path d={holes} fill={'url(#' + stripes + ')'} data-testid={testId('relief-excluded')} />
    </>}
    {value.bounds && <rect {...value.bounds} stroke="#95fcdc" strokeWidth=".07" fill="none" />}
    <g className="relief-seams">
      {highlight && value.edges[highlight] && <path className="hit" d={seam(highlight, value.edges[highlight], value, editing)} />}
      {paths.map(([kind, d]) => <g key={kind} data-edge={kind}>
        <path className="backing" d={d} /><path d={d} />
      </g>)}
    </g>
    {badges.map(b => <HeightBadge key={b.x + ',' + b.y} {...b} />)}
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

/** Somebody is led to this cell. */
export type ReliefWay = { actor: Token; at: Cell };
/** The relief of a map in play. Everybody sees it while a way is chosen, the television when the GM has said so. */
export function ReliefView({ view, way }: { view: View; way?: ReliefWay }) {
  const relief = reliefOf(view), grid = view.grid ?? defaultGrid, own = !!way && way.actor.id === view.self;
  if (!relief || !way && !(relief.show && !view.self && view.terrainRevision == null)) return null;
  const hit = way && obstacle(relief, way.actor, way.at, span(way.actor), grid, view.self ? view.fog : undefined);
  // Under the mouse of the GM the cell changes all the time, and the heights do not jump out of its way.
  return <ReliefInk value={relief} grid={grid} highlight={hit?.key} {...(own && { avoid: way.at, side: span(way.actor) })} />;
}
