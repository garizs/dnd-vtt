import { panCamera } from '@vtt/shared/table/camera.ts';
import type { Camera } from '@vtt/shared/table/protocol.ts';

/* Where the shared screen looks. The answer is that of camera.ts: the middle of the frame as shares
 * of the map, and the scale, where 1 shows the whole map. */

export type Frame = { width: number; height: number };
/** A figure in cells, by its top left corner. */
export type Box = { x: number; y: number; width: number };

/** What lies over the map at its upper or lower edge: from where to where across the frame and how deep, in shares of the frame. */
export type Cover = { from: number; to: number; depth: number };

/** How much closer the camera comes to an action. */
const closer = 1.14;
/** Until the screen has measured them: the queue, and the room of the panel with dice, whatever stands in it.
 * The camera must not move when the damage is added to the roll. */
export const queue = .16, panel = .3;
/** Free room between a figure and the edge of the screen, as a share of its width. */
const margin = .02;
/** For those the action is not about the camera steps back no further than this. */
const softest = .8;
/** Between actions nobody is left under the name: the figures become smaller, but every one is seen. */
const farthest = .55;

/** What the signs over the figures keep away from while an action is shown. */
export const signEdges = ({ height }: Frame, top = queue, bottom = panel) => ({ top: height * top, bottom: height * Math.max(panel, bottom) });

const middle = (boxes: readonly Box[], axis: 'x' | 'y') =>
  boxes.reduce((sum, box) => sum + box[axis] + box.width / 2, 0) / boxes.length;
/** From and to along one axis, in cells. */
function reach(boxes: readonly Box[], axis: 'x' | 'y') {
  return { from: Math.min(...boxes.map(box => box[axis])), to: Math.max(...boxes.map(box => box[axis] + box.width)) };
}
/** The map fills the frame or stands in the middle of it. */
const hold = (at: number, size: number, room: number) => size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, at));

/** cell is how many points of the frame a cell takes while the whole map is shown. The camera saved by the
 * GM keeps its scale and leaves its place only when a panel covers those who act. Otherwise the whole map is shown,
 * and an action brings the camera a little closer: those who act stand between the queue and the panel, everybody
 * visible stays in the frame. Between actions the map leaves its place only as far as somebody is covered.
 * stay: who has the turn or throws now. Nobody ever stands under the queue. */
export function tvCamera({ cols, rows, cell, frame, visible, focus, stay = [], top, bottom, saved }: {
  cols: number; rows: number; cell: number; frame: Frame; visible: readonly Box[]; focus: readonly Box[];
  stay?: readonly Box[]; top?: Cover; bottom?: Cover; saved?: Camera;
}): { x: number; y: number; zoom: number } {
  const { width, height } = frame, ceiling = height * (top?.depth ?? 0), floor = height * (1 - (bottom?.depth ?? 0));
  if (saved) return aside(panCamera(saved, frame, { width: cols * cell * saved.zoom, height: rows * cell * saved.zoom }), rows * cell * saved.zoom, cell * saved.zoom);

  const action = focus.length > 0, shown = action ? focus : stay, everybody = [...visible, ...shown];
  // The whole map reaches the edges of the screen, so a margin would move it on every turn.
  const pad = action ? width * margin : 0;
  type Place = { unit: number; x: number; y: number };

  /** high, low: who has to stand below the queue and above the panel. */
  function place(high: readonly Box[], low: readonly Box[]): Place {
    if (!shown.length && !high.length && !low.length) return { unit: cell, x: (width - cols * cell) / 2, y: (height - rows * cell) / 2 };
    const around = everybody.length ? everybody : [...high, ...low], across = reach(around, 'x'), down = reach(around, 'y');
    // Every pair of an upper and a lower limit has to fit between them, otherwise the camera steps back.
    const above = [{ at: down.from, limit: pad }, ...high.length ? [{ at: reach(high, 'y').from, limit: ceiling }] : []];
    const below = [{ at: down.to, limit: height - pad }, ...low.length ? [{ at: reach(low, 'y').to, limit: floor }] : []];
    const unit = Math.min(cell * (action ? closer : 1), (width - pad * 2) / (across.to - across.from),
      ...above.flatMap(a => below.filter(b => b.at > a.at).map(b => (b.limit - a.limit) / (b.at - a.at))));
    // At the scale of the whole map both start from its middle, whoever is shown.
    const centre = shown.length ? shown : around;
    let x = hold(width / 2 - middle(centre, 'x') * unit, cols * unit, width);
    x = Math.min(width - pad - across.to * unit, Math.max(pad - across.from * unit, x));
    let y = hold(height / 2 - middle(centre, 'y') * unit, rows * unit, height);
    y = Math.min(...below.map(b => b.limit - b.at * unit), Math.max(...above.map(a => a.limit - a.at * unit), y));
    return { unit, x, y };
  }
  const under = ({ from, to }: Cover, { unit, x }: Place, box: Box) => x + box.x * unit < to * width - 1 && x + (box.x + box.width) * unit > from * width + 1;
  /** Whoever turns out to be covered joins those who have to be seen, until nobody is. */
  function settle(gentle: boolean): Place {
    const high = new Set(top ? shown : []), low = new Set(bottom ? shown : []);
    for (;;) {
      const at = place([...high], [...low]), before = high.size + low.size;
      for (const box of everybody) {
        if (top && !high.has(box) && under(top, at, box) && at.y + box.y * at.unit < ceiling - 1) high.add(box);
        if (gentle && bottom && !low.has(box) && under(bottom, at, box) && at.y + (box.y + box.width) * at.unit > floor + 1) low.add(box);
      }
      if (high.size + low.size === before) return at;
    }
  }
  const kind = settle(true), { unit, x, y } = kind.unit >= cell * (action ? softest : farthest) ? kind : settle(false);
  return { x: (width / 2 - x) / (cols * unit), y: (height / 2 - y) / (rows * unit), zoom: unit / cell };

  function aside(at: { x: number; y: number; zoom: number }, tall: number, unit: number) {
    const from = height / 2 - at.y * tall;
    // Somebody outside of what the GM has chosen to show stays there.
    const seen = focus.filter(box => from + box.y * unit < height && from + (box.y + box.width) * unit > 0);
    if (!seen.length) return at;
    const { from: first, to: last } = reach(seen, 'y'), up = ceiling - from - first * unit, down = floor - from - last * unit;
    const by = up > down ? 0 : Math.min(down, Math.max(up, 0));
    return by ? { ...at, y: (height / 2 - from - by) / tall } : at;
  }
}
