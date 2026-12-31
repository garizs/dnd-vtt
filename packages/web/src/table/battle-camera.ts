import type { Spot } from '@garizs/dnd-ui/play';

/* Where the shared field looks. Points are those of the frame, one map cell takes cellSize points at scale 1. */

export const cellSize = 52.75;
const closest = 3.6;

export type Size = { width: number; height: number };
/** Edges of the frame covered by panels, in points. */
export type Edges = { top: number; right: number; bottom: number; left: number };
/** The corner of the map in the frame, and the scale. */
export type Eye = { x: number; y: number; scale: number };
/** A rectangle: of the map in cells, of the frame in points. */
export type Box = { x: number; y: number } & Size;
/** What the panels of a phone cover, by the hand that holds the arc of actions. It is the same in every mode, so that the map stays still.
 * Along the bottom lie the line of the way and the plate of a question or of an action: without room for them nobody could see the last row.
 * The plate of an aim may be higher, see useAimRoom. */
export const phoneEdges: Record<'right' | 'left', Edges> = {
  right: { top: 58, right: 204, bottom: 76, left: 64 }, left: { top: 58, right: 64, bottom: 76, left: 204 },
};
/** An upright phone keeps the whole width for the map: the buttons outside a fight and the answers of a question lie along the bottom. */
const uprightEdges: Edges = { top: 66, right: 12, bottom: 188, left: 12 };
export const edgesOf = (hand: 'right' | 'left', upright: boolean): Edges => upright ? uprightEdges : phoneEdges[hand];
/** What the signs over the figures keep away from. The states of a creature hang under its portrait in the queue.
 * The plate comes and goes, so a sign may stand where it lies. */
export const signEdges = (hand: 'right' | 'left', seats: readonly { marks?: readonly unknown[] }[], upright = false): Edges =>
  upright ? { ...uprightEdges, top: seats.length ? 142 : uprightEdges.top }
    : { ...phoneEdges[hand], bottom: 8, top: seats.some(({ marks }) => marks?.length) ? 78 : phoneEdges[hand].top };
/** The arc of actions is a circle around a point of the corner: Arc.tsx of the library puts it 58 points from both edges, and its
 * outer signs reach 216. By the lower rows it comes out further than phoneEdges, which are for the middle of the map.
 * How far from the edge of the frame a strip from one height to another has to end. Both count from the bottom. */
export function arcReach(from: number, to: number) {
  const centre = 58, radius = 218, off = Math.max(0, from - centre, centre - to);
  return off < radius ? centre + Math.sqrt(radius ** 2 - off ** 2) : 0;
}
/** Two columns of the pages of actions, across from the arc. */
export const pagesReach = 108;
export type Fit = 'cover' | 'contain';
type Board = { cols: number; rows: number };

const free = (frame: Size, { top, right, bottom, left }: Edges) =>
  ({ x: left, y: top, width: Math.max(1, frame.width - left - right), height: Math.max(1, frame.height - top - bottom) });

/** The scale that shows the whole map between the panels. */
function whole({ cols, rows }: Board, frame: Size, edges: Edges) {
  const room = free(frame, edges);
  return Math.min(room.width / cols, room.height / rows) / cellSize;
}
/** The whole map may need more than the closest look: a tiny map on a large screen. */
export function within(scale: number, board: Board, frame: Size, edges: Edges) {
  const least = whole(board, frame, edges);
  return Math.max(least, Math.min(Math.max(least, closest), scale));
}

/** Along each axis the map fills the room or stands in the middle of it. */
const hold = (at: number, size: number, from: number, room: number) =>
  size <= room ? from + (room - size) / 2 : Math.min(from, Math.max(from + room - size, at));

/** Every corner of the map can be taken out from under the panels, but no further. */
export function settle(eye: Eye, { cols, rows }: Board, frame: Size, edges: Edges): Eye {
  const room = free(frame, edges), unit = cellSize * eye.scale;
  return { scale: eye.scale, x: hold(eye.x, cols * unit, room.x, room.width), y: hold(eye.y, rows * unit, room.y, room.height) };
}

const nowhere: Edges = { top: 0, right: 0, bottom: 0, left: 0 };
/** Puts a point of the map into the middle of the free part, exactly. */
export function aim(p: Spot, scale: number, frame: Size, edges: Edges): Eye {
  const room = free(frame, edges), unit = cellSize * scale;
  return { scale, x: room.x + room.width / 2 - p.x * unit, y: room.y + room.height / 2 - p.y * unit };
}

/** The least scale at which the map leaves no gap in the frame. */
const covering = ({ cols, rows }: Board, frame: Size) => Math.max(frame.width / cols, frame.height / rows) / cellSize;

export function fitted(fit: Fit, board: Board, frame: Size, edges: Edges): Eye {
  const { cols, rows } = board, middle = { x: cols / 2, y: rows / 2 };
  if (fit === 'contain') return aim(middle, whole(board, frame, edges), frame, edges);
  // The panels lie over the map, so it is the whole frame that has to be covered.
  const scale = within(covering(board, frame), board, frame, edges);
  return settle(settle(aim(middle, scale, frame, edges), board, frame, nowhere), board, frame, edges);
}

/** The point of the map under x, y stays there. */
export function zoomed(eye: Eye, scale: number, x: number, y: number): Eye {
  const by = scale / eye.scale;
  return { scale, x: x - (x - eye.x) * by, y: y - (y - eye.y) * by };
}

/* A map under the panels: it takes the whole frame, and the edges only tell where a figure is seen. */

const fills = (at: number, size: number, frame: number) => at <= .5 && at + size >= frame - .5;
export const covers = ({ x, y, scale }: Eye, { cols, rows }: Board, frame: Size) =>
  fills(x, cols * cellSize * scale, frame.width) && fills(y, rows * cellSize * scale, frame.height);

/** The nearest look without a gap. */
export function covered(eye: Eye, board: Board, frame: Size): Eye {
  const scale = Math.max(eye.scale, covering(board, frame));
  return settle(zoomed(eye, scale, frame.width / 2, frame.height / 2), board, frame, nowhere);
}

/** How far a figure must go to leave a panel. Nothing while its middle is in sight. */
const escape = (at: number, half: number, from: number, room: number) =>
  at < from ? from + half - at : at > from + room ? from + room - half - at : 0;
/** A figure in the free part of a map that covers the frame. Near the end of the map it would stand under a panel:
 * only then the map leaves the edge of the frame, no further than needed. */
export function placed(p: Spot, scale: number, board: Board, frame: Size, edges: Edges): Eye {
  const eye = covered(aim(p, within(Math.max(scale, covering(board, frame)), board, frame, edges), frame, edges), board, frame);
  const room = free(frame, edges), unit = cellSize * eye.scale;
  return settle({ ...eye, x: eye.x + escape(eye.x + p.x * unit, unit / 2, room.x, room.width),
    y: eye.y + escape(eye.y + p.y * unit, unit / 2, room.y, room.height) }, board, frame, edges);
}

/** How far the map can still go along an axis, from where it is. */
function slack(at: number, size: number, from: number, room: number): readonly [number, number] {
  const least = hold(-Infinity, size, from, room), most = hold(Infinity, size, from, room);
  return [Math.min(0, least - at), Math.max(0, most - at)];
}
const byLength = (a: number, b: number) => Math.abs(a) - Math.abs(b);

/** Whether every box is in the frame and out from under the panels once the map has moved. gap: how far from them, and below zero
 * it is how much of a box may stay under. */
const apart = (boxes: readonly Box[], panels: readonly Box[], gap: number, frame: Size, dx = 0, dy = 0) => boxes.every(({ x, y, width, height }) => {
  const left = x + dx, top = y + dy, right = left + width, bottom = top + height, edge = Math.min(0, gap) - .01, near = gap - .01;
  return left >= edge && top >= edge && right <= frame.width - edge && bottom <= frame.height - edge
    && !panels.some(p => right > p.x - near && left < p.x + p.width + near && bottom > p.y - near && top < p.y + p.height + near);
});
/** The shortest way of the map after which all of them are apart. The nearest free place always touches something along each axis it has moved. */
function wayOut(boxes: readonly Box[], panels: readonly Box[], gap: number, frame: Size, [across, down]: readonly (readonly [number, number])[]) {
  const steps = (at: 'x' | 'y', long: 'width' | 'height', [low, high]: readonly [number, number]) =>
    [...new Set([0, low, high, ...boxes.flatMap(box => [-box[at], frame[long] - box[at] - box[long],
      ...panels.flatMap(p => [p[at] - gap - box[at] - box[long], p[at] + p[long] + gap - box[at]])])])]
      .filter(step => step >= low && step <= high).sort(byLength);
  const rows = steps('y', 'height', down!);
  let best: { dx: number; dy: number } | undefined, length = Infinity;
  for (const dx of steps('x', 'width', across!)) {
    if (Math.abs(dx) >= length) break;
    for (const dy of rows) {
      if (Math.hypot(dx, dy) >= length) break;
      if (!apart(boxes, panels, gap, frame, dx, dy)) continue;
      best = { dx, dy };
      length = Math.hypot(dx, dy);
      break;
    }
  }
  return best;
}

/** Brings the cells out from under the panels, no further than needed. While all of them are in sight the map stays.
 * When there is no room for all, the map goes further away, but not beyond the scale of least; without it the scale stays the same
 * and the first ones matter more. The panels are what really lies over the map just now. */
export function cleared(eye: Eye, wanted: readonly Box[], panels: readonly Box[], board: Board, frame: Size, edges: Edges, least = eye.scale): Eye {
  const near = brought(eye, wanted, panels, board, frame, edges);
  if (near.all || least >= eye.scale) return near.eye;
  for (let scale = eye.scale * .94; ; scale *= .94) {
    const at = Math.max(least, scale), far = brought(settle(zoomed(eye, at, frame.width / 2, frame.height / 2), board, frame, edges), wanted, panels, board, frame, edges);
    if (far.all || at === least) return far.all || far.shown > near.shown ? far.eye : near.eye;
  }
}
/** The same at one scale. shown: how many of them are in sight, all: whether nobody is left. */
function brought(eye: Eye, wanted: readonly Box[], panels: readonly Box[], board: Board, frame: Size, edges: Edges): { eye: Eye; shown: number; all: boolean } {
  const [first] = wanted, unit = cellSize * eye.scale, room = free(frame, edges);
  if (!first) return { eye, shown: 0, all: true };
  const boxes = wanted.map(({ x, y, width, height }) => ({ x: eye.x + x * unit, y: eye.y + y * unit, width: width * unit, height: height * unit }));
  // A portrait is narrower than its cell, and the sign of a target is wider.
  const seen = (boxes: readonly Box[]) => apart(boxes, panels, -.1 * unit, frame);
  if (seen(boxes)) return { eye, shown: boxes.length, all: true };
  const limits = [slack(eye.x, board.cols * unit, room.x, room.width), slack(eye.y, board.rows * unit, room.y, room.height)];
  const out = (boxes: readonly Box[], gap: number) => wayOut(boxes, panels, gap * unit, frame, limits);
  let shown: Box[] = [], way: { dx: number; dy: number } | undefined;
  for (const box of boxes) {
    const more = [...shown, box], next = seen(more) ? { dx: 0, dy: 0 } : out(more, .2) ?? out(more, 0);
    if (next) [shown, way] = [more, next];
    // Not even the first one has room: a giant on a map brought near.
    else if (!way) return { eye: placed({ x: first.x + first.width / 2, y: first.y + first.height / 2 }, eye.scale, board, frame, edges), shown: 0, all: false };
  }
  return { eye: way!.dx || way!.dy ? { ...eye, x: eye.x + way!.dx, y: eye.y + way!.dy } : eye, shown: shown.length, all: shown.length === boxes.length };
}
