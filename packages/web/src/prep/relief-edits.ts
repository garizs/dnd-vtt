import { coord, defaultGrid, inBounds, type Cell, type Grid, type View } from '@vtt/shared/table/protocol.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { edgeKey, hasRelief, reliefUnder, spansExcluded, type Relief, type ReliefKind } from '@vtt/shared/table/relief.ts';
import { terrainCommand } from '../gm/map-tool.ts';
import { msg } from '../table/i18n.ts';
import { assignEdges, atHeight, neighbours, paintHeight, type Edit, type EdgeBrush } from '../table/relief-draft.ts';
import { withTerrain } from './map-edits.ts';
import type { Step } from './queue.ts';

/* Heights and their edges in the editor of a scene. The rules of a step over them are in Core, here is only what the hand draws. */

const flat: Relief = { heights: {}, edges: {} };
export const reliefOf = ({ terrain }: Pick<View, 'terrain'>): Relief => terrain?.relief ?? flat;
export const levelsOf = ({ heights }: Relief): number[] => [...new Set(Object.values(heights))].sort((a, b) => a - b);

/** Cells at another height. A border that appears with them takes the edge the GM has chosen, one drawn before keeps its own. */
export function raised(value: Relief, cells: Cell[], height: number, edge: EdgeBrush, grid: Pick<Grid, 'cols' | 'rows'>): Edit {
  const edit = paintHeight(value, cells, height), next = edit.value, fresh = new Set<string>();
  if (next === value || edge === 'clear') return edit;
  for (const a of cells) for (const b of neighbours(a)) {
    if (!inBounds(b, grid) || atHeight(next, a) === atHeight(next, b)) continue;
    const key = edgeKey(a, b);
    if (!next.edges[key] && atHeight(value, a) === atHeight(value, b)) fresh.add(key);
  }
  return { ...edit, value: assignEdges(next, [...fresh], edge).value };
}
/** Every border between two heights, wherever it is. */
export function bordersOf(value: Relief, grid: Pick<Grid, 'cols' | 'rows'>): string[] {
  const found = new Set<string>();
  for (const key of Object.keys(value.heights)) {
    const [x, y] = key.split(',').map(Number), a = { x: x!, y: y! };
    for (const b of neighbours(a)) if (inBounds(b, grid) && atHeight(value, a) !== atHeight(value, b)) found.add(edgeKey(a, b));
  }
  return [...found];
}
const ways: ReadonlySet<ReliefKind | undefined> = new Set(['stairs', 'pass', 'forward', 'back', 'ask']);
/** The ways through an edge that go together with it. A ledge under a new hill is no loss. */
export const lostWays = (value: Relief, removed: readonly string[] = []) => removed.filter(key => ways.has(value.edges[key]));

/** An edge cannot run right under somebody, and nobody is left outside of the field: the table refuses it too.
 * A mob of a wave is not on the map yet, so the GM hears where to look for it. */
export function underWhom(view: Pick<View, 'tokens' | 'waves'>, value: Relief): string | undefined {
  const { token, wave } = reliefUnder(value, view) ?? {};
  if (!token) return;
  const { name } = token, cell = coord(token);
  if (spansExcluded(value, token, span(token))) return wave === undefined ? msg`За границей поля осталась бы фигура «${name}», ${cell}. Сначала передвиньте её.`
    : msg`За границей поля осталась бы фигура «${name}», ${cell}, из волны ${wave}. Сначала передвиньте её.`;
  return wave === undefined ? msg`Край прошёл бы прямо под фигурой «${name}», ${cell}. Сначала передвиньте её.`
    : msg`Край прошёл бы прямо под фигурой «${name}», ${cell}, из волны ${wave}. Сначала передвиньте её.`;
}
/** change goes on from the relief there is by then. The same object back: there is nothing to do. */
export function reliefStep(scene: string, change: (value: Relief, view: View) => Relief): Step {
  const made = (view: View) => { const now = reliefOf(view), next = change(now, view); return next === now ? undefined : next; };
  return {
    scene,
    ask(view) {
      const relief = made(view);
      return relief && (underWhom(view, relief) ?? terrainCommand(view, { kind: 'relief', relief }));
    },
    paint(view) {
      const relief = made(view);
      return !relief || underWhom(view, relief) ? view : withTerrain(view, { ...view.terrain ?? { walls: [] }, relief: hasRelief(relief) ? relief : undefined });
    },
  };
}
export const boardOf = (view: Pick<View, 'grid'>): Grid => view.grid ?? defaultGrid;
