import { cellSize, type Box, type Size } from './battle-camera.ts';

export type { Box };

/* Where the signs of an event stand beside their figures: the die of a save, a word, the damage. Everything is in points
 * of the frame. Two lines of signs never cover each other, none covers another figure the event is about, none goes under
 * the queue, and none goes under another panel further than its own figure. A line that finds no such place lies over the
 * figure, no larger than its cell. A figure under the queue has its line below the edge of the queue. */

type Side = 'above' | 'right' | 'left' | 'below';
/** fit: the share of the usual size. slide: how far the line has moved along its side to stay in sight. */
export type Place = { at: Side | 'over'; fit: number; slide: number };
/** figure is the cell or the cells of the creature. sign: how large the line wants to be. was: where it stands already.
 * crown: how high the states over its head are. */
export type Signed = { id: string; figure: Box; sign: Size; was?: Place; crown?: number };

/** The hit points lie under a figure, in shares of a cell. field.css keeps the same distance. */
const strip = 9 / cellSize;
/** Neighbouring cells touch each other, and a scaled size is not a round number. */
const least = .5;

/** Small enough to stand between two neighbours, large enough to be read. */
const tight = .72;

const meet = (a: Box, b: Box) => a.x + a.width > b.x + least && b.x + b.width > a.x + least && a.y + a.height > b.y + least && b.y + b.height > a.y + least;
const inside = (a: Box, b: Box) => a.x >= b.x - least && a.y >= b.y - least && a.x + a.width <= b.x + b.width + least && a.y + a.height <= b.y + b.height + least;

/** Moves a line back into the room, but no further than most. */
function slideIn(at: number, size: number, from: number, long: number, most: number) {
  const wanted = Math.max(from - at, Math.min(0, from + long - at - size));
  return Math.max(-most, Math.min(most, wanted));
}
/** Above and below, a line keeps the whole figure beside it. Aside, it goes no further than the middle of the figure. */
function stand({ figure, sign, crown = 0 }: Signed, at: Side, fit: number, room: Box, cell: number): { box: Box; place: Place } {
  const width = sign.width * fit, height = sign.height * fit;
  const x = at === 'right' ? figure.x + figure.width : at === 'left' ? figure.x - width : figure.x + (figure.width - width) / 2;
  const y = at === 'above' ? figure.y - crown - height : at === 'below' ? figure.y + figure.height + strip * cell : figure.y + (figure.height - height) / 2;
  if (at === 'above' || at === 'below') {
    const slide = slideIn(x, width, room.x, room.width, Math.max(0, (width - figure.width) / 2));
    return { box: { x: x + slide, y, width, height }, place: { at, fit, slide } };
  }
  const slide = slideIn(y, height, room.y, room.height, height / 2);
  return { box: { x, y: y + slide, width, height }, place: { at, fit, slide } };
}

/** For a figure that is itself half under a panel. The edge of the queue stays where it is. */
function withFigure({ x, y, width, height }: Box, figure: Box): Box {
  const left = Math.min(x, figure.x);
  return { x: left, y, width: Math.max(x + width, figure.x + figure.width) - left, height: Math.max(y + height, figure.y + figure.height) - y };
}

/** A figure right above or below this one: their lines go aside, each into its own row. */
const stacked = (a: Box, b: Box) => a.x + a.width > b.x + least && b.x + b.width > a.x + least
  && Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height) < Math.min(a.height, b.height);

/** others: figures the event is not about. They may be covered for a moment, if there is no better side. room: what the
 * panels leave of the frame. cell: how many points a cell takes. plates: what lies over the map only now, a question or an aim. */
export function placeSigns(signed: readonly Signed[], others: readonly Box[], room: Box, cell: number, plates: readonly Box[] = []): Map<string, Place> {
  const places = new Map<string, Place>(), taken: Box[] = [];
  // Whoever stands already goes first: a new neighbour must not move a line that is being read.
  for (const one of [...signed].sort((a, b) => Number(!a.was) - Number(!b.was))) {
    const { id, figure, sign, was } = one, rest = signed.flatMap(two => two === one ? [] : [two.figure]);
    // Nobody sees a figure above the frame, and a number alone at the edge would be read as that of a neighbour.
    if (figure.y + figure.height <= least) {
      places.set(id, { at: 'above', fit: 1, slide: 0 });
      continue;
    }
    const wide = withFigure(room, figure), busy = [...taken, ...rest];
    const under = (box: Box) => plates.some(plate => meet(plate, box));
    // Under a plate nobody reads it at all, on a neighbour it is read for a moment.
    const covered = (box: Box) => others.filter(other => meet(other, box)).length + (under(box) ? others.length + 1 : 0);
    /** lean: above and below, a line may keep to one side of its figure, away from the neighbour. */
    const stands = (at: Side, fit: number, free = room, lean = 0) => {
      const { box, place } = stand(one, at, fit, free, cell);
      if (lean && (at === 'above' || at === 'below')) {
        const slide = lean * Math.max(0, (box.width - figure.width) / 2);
        box.x += slide - place.slide;
        place.slide = slide;
      }
      return inside(box, free) && !busy.some(other => meet(other, box)) ? { box, place, over: covered(box) } : undefined;
    };
    /** From the edge of the queue down along the side of the figure, to the first free place. */
    const hangs = (at: Side, fit: number, busy: readonly Box[]) => {
      const { box, place } = stand(one, at, fit, wide, cell), from = box.y - place.slide;
      for (const y of [wide.y, ...busy.map(other => other.y + other.height).filter(y => y > wide.y).sort((a, b) => a - b)]) {
        const next = { ...box, y };
        if (inside(next, wide) && !busy.some(other => meet(other, next))) return { box: next, place: { at, fit, slide: y - from }, over: covered(next) };
      }
      return undefined;
    };
    const small = Math.min(1, figure.width / sign.width, figure.height / sign.height);
    /** Even a small line over the figure would be under the queue. */
    const hidden = figure.y + (figure.height - sign.height * small) / 2 < room.y - least;
    const sides: readonly Side[] = rest.some(other => stacked(figure, other)) ? ['right', 'left', 'above', 'below'] : ['above', 'right', 'left', 'below'];
    // On a small map a line is taller than a cell. As tall as the row it leaves the rows beside it free.
    const low = Math.min(1, figure.height / sign.height), fits = low < 1 ? [1, low] : [1];
    const stay = (at: Side, fit: number) => stands(at, fit, room, fit === tight ? Math.sign(was!.slide) : 0) ?? (hidden && (at === 'right' || at === 'left') ? hangs(at, fit, busy) : undefined);
    let best = was && was.at !== 'over' && (was.fit === 1 || was.fit === tight || low < 1) ? stay(was.at, was.fit === 1 || was.fit === tight ? was.fit : low) : undefined;
    if (best && under(best.box)) best = undefined;
    for (const free of [room, wide]) for (const fit of fits) {
      if (best) break;
      for (const at of sides) {
        const next = stands(at, fit, free);
        if (next && (!best || next.over < best.over)) best = next;
      }
    }
    // A smaller line beside its own figure is better than a large one on somebody else.
    if (best?.over && best.place.fit > tight) for (const at of sides) {
      for (const lean of [0, -1, 1]) {
        const next = stands(at, tight, room, lean);
        if (next && next.over < best.over) best = next;
      }
    }
    // In a crowd with no free place at all, what is under the queue is still worse than what lies on a neighbour.
    if (hidden) for (const among of [busy, []]) for (const fit of fits) {
      if (best) break;
      for (const at of ['right', 'left'] as const) {
        const next = hangs(at, fit, among);
        if (next && (!best || next.box.y < best.box.y || next.box.y === best.box.y && next.over < best.over)) best = next;
      }
    }
    if (best) taken.push(best.box);
    places.set(id, best?.place ?? { at: 'over', fit: small, slide: 0 });
  }
  return places;
}
