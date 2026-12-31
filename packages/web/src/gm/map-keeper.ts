import type { StageHandle } from '../table/BattleField.tsx';
import { cellSize, type Box, type Eye, type Size } from '../table/battle-camera.ts';

/* The map of the GM while a question waits. It makes way for whoever is asked, and with the answer goes back to where it stood. */

type Stage = Pick<StageHandle, 'place' | 'scale' | 'show' | 'clear'>;
type Board = { cols: number; rows: number };
/** What the panels of the screen cover. */
type Usual = { top: number; bottom: number };
export type Asked = {
  /** Every question by its id. */
  ids: readonly string[];
  /** Whom it is about, the most important first, and who stands beside them. */
  main: readonly Box[]; others: readonly Box[];
  /** Everybody still up. */
  living: readonly Box[];
  panels: readonly Box[];
  /** The panel of the turn at the bottom. */
  bench?: Box;
};

/** How far the map may go away when all of them do not fit: a figure is still told by its picture. */
const least = .6;
const same = (a: Eye, b: Eye) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.scale - b.scale) < .001;
const covering = ({ cols, rows }: Board, { width, height }: Size) => Math.max(width / cols, height / rows) / cellSize;
const over = (a: Box, b: Box, by: number) => a.x + a.width > b.x + by && a.x < b.x + b.width - by && a.y + a.height > b.y + by && a.y < b.y + b.height - by;

export function mapKeeper(stage: () => Stage | null, frame: () => Size) {
  /** from: where the map goes back to, in a frame of that size. to: where it has been put here. left: the questions the GM has moved it at. */
  let was: { scene: string; board: Board; from: Eye; frame: Size; to: Eye; left?: ReadonlySet<string> } | undefined;
  const eye = (): Eye => ({ ...stage()!.place({ x: 0, y: 0 }), scale: stage()!.scale });
  const at = ({ x, y, scale }: Eye, box: Box): Box => {
    const unit = scale * cellSize;
    return { x: x + box.x * unit, y: y + box.y * unit, width: box.width * unit, height: box.height * unit };
  };
  /** The same place in the window as it is now: its middle stays in the middle. */
  function home(): Eye {
    const { from, frame: old, board } = was!, now = frame();
    if (now.width === old.width && now.height === old.height) return from;
    const scale = from.scale / covering(board, old) * covering(board, now), by = scale / from.scale;
    return { scale, x: now.width / 2 - (old.width / 2 - from.x) * by, y: now.height / 2 - (old.height / 2 - from.y) * by };
  }
  /** The handle moves a point into the middle of the free part, so the way back is told by the point that stood there. */
  function back(left: number, { top, bottom }: Usual) {
    const next = home(), { width, height } = frame(), unit = next.scale * cellSize;
    if (!same(eye(), next)) stage()!.show({ x: ((left + width) / 2 - next.x) / unit, y: ((top + height - bottom) / 2 - next.y) / unit }, next.scale);
  }
  return {
    eye,
    /** The first question of a row, or another map. fitted: the window the map stands in, when a new size has not reached it yet. */
    begin(scene: string, board: Board, fitted = frame()) {
      if (was?.scene !== scene) was = { scene, board, from: eye(), frame: fitted, to: eye() };
    },
    make({ ids, main, others, living, panels, bench }: Asked) {
      if (!was) return;
      const map = stage()!, start = home(), floor = start.scale * least, { height } = frame();
      // The questions the GM has moved the map at leave it alone, a new one does not.
      if (was.left && ids.every(id => was!.left!.has(id)) || !main.length) { was.to = eye(); return; }
      was.left = undefined;
      const low = (one: Box, from: Eye) => { const { y, height: tall } = at(from, one); return y + tall > height + .1 * from.scale * cellSize; };
      // Under the panel of the turn, or pushed below the frame from where it was in sight.
      const lost = (one: Box) => { const now = eye(); return !!bench && over(at(now, one), bench, .1 * now.scale * cellSize) || low(one, now) && !low(one, start); };
      const seen = (one: Box) => { const now = eye(); return !low(one, now) && !panels.some(panel => over(at(now, one), panel, .1 * now.scale * cellSize)); };
      map.clear(main, panels, floor);
      // Of the others whoever stands near, as long as the scale stays the same.
      if (others.length) map.clear([...main, ...others], panels);
      const up: Box[] = [];
      for (let n = 0; n < 4; n++) {
        const more = living.filter(one => lost(one) && !up.includes(one));
        if (!more.length) break;
        up.push(...more);
        map.clear([...main, ...up, ...others.filter(one => !up.includes(one) && seen(one))], panels, floor);
      }
      was.to = eye();
    },
    /** The GM has moved the map: now this is where it stands. */
    moved(ids: readonly string[]) {
      if (was) Object.assign(was, { from: eye(), frame: frame(), to: eye(), left: new Set(ids) });
    },
    /** Whether the map has been moved past this keeper since that look. */
    strange: (before: Eye) => !!was && !same(eye(), before) && !same(eye(), was.to),
    waiting: () => !!was,
    back,
    end(left: number, usual: Usual) {
      if (was) back(left, usual);
      was = undefined;
    },
  };
}
