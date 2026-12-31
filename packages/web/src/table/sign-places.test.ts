import { expect, it } from 'vitest';
import { signEdges as tvEdges, tvCamera } from '../tv/tv-camera.ts';
import { aim, cellSize, fitted, phoneEdges, placed, signEdges, type Edges, type Eye } from './battle-camera.ts';
import { placeSigns, type Box, type Place, type Signed } from './sign-places.ts';

/** The breath of the hound at Мира (3, 4) and Лев (3, 5): a die with its total, then the damage. */
const save = { width: 84, height: 44 }, wide = { x: 0, y: 0, width: 1920, height: 1080 };
type Spot = [name: string, x: number, y: number, span?: number];
const boxAt = ([, x, y, span = 1]: Spot, cell: number, left = 0, top = 0): Box => ({ x: left + x * cell, y: top + y * cell, width: span * cell, height: span * cell });
const signed = (spots: readonly Spot[], cell: number, sign = save, was?: ReadonlyMap<string, Place>): Signed[] =>
  spots.map(spot => ({ id: spot[0], figure: boxAt(spot, cell), sign, ...(was?.get(spot[0]) && { was: was.get(spot[0])! }) }));
/** Where a line really lies, by the same rules as field.css: 9 points under a figure are for its hit points. */
function lies({ figure, sign }: Signed, { at, fit, slide }: Place, cell = cellSize): Box {
  const width = sign.width * fit, height = sign.height * fit, middle = { x: figure.x + (figure.width - width) / 2, y: figure.y + (figure.height - height) / 2 };
  return { width, height, x: at === 'right' ? figure.x + figure.width : at === 'left' ? figure.x - width : middle.x + (at === 'over' ? 0 : slide),
    y: at === 'above' ? figure.y - height : at === 'below' ? figure.y + figure.height + 9 * cell / cellSize : middle.y + (at === 'over' ? 0 : slide) };
}
const cover = (a: Box, b: Box) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;
/** No line on another one, none on a figure of somebody else. */
function readable(list: readonly Signed[], places: ReadonlyMap<string, Place>, cell = cellSize) {
  const lines = list.map(one => ({ id: one.id, figure: one.figure, line: lies(one, places.get(one.id)!, cell) }));
  for (const a of lines) for (const b of lines) if (a !== b) {
    expect(cover(a.line, b.line), a.id + ' × ' + b.id).toBe(false);
    expect(cover(a.line, b.figure), a.id + ' over ' + b.id).toBe(false);
  }
}
const column: Spot[] = [['Мира', 3, 4], ['Лев', 3, 5]];

it('puts the lines of two neighbours one above another aside, each into its own row', () => {
  const list = signed(column, cellSize), places = placeSigns(list, [], wide, cellSize);
  expect(Object.fromEntries(places)).toEqual({ Мира: { at: 'right', fit: 1, slide: 0 }, Лев: { at: 'right', fit: 1, slide: 0 } });
  readable(list, places);
  // A third figure on the right is not a part of the event, but the left side is free.
  expect(placeSigns(list, [boxAt(['Гончая', 4, 4], cellSize)], wide, cellSize).get('Мира')).toMatchObject({ at: 'left' });
  // Alone, a figure is told about above it.
  expect(placeSigns(list.slice(0, 1), [], wide, cellSize).get('Мира')).toMatchObject({ at: 'above' });
});

it('keeps any crowd readable, also on a small map of the shared screen where a die is taller than a cell', () => {
  const crowd: Spot[] = [0, 1, 2].flatMap(x => [0, 1, 2].map((y): Spot => [`${x}:${y}`, 5 + x, 5 + y]));
  for (const cell of [34, 40, cellSize, 90]) for (const spots of [column, [...column, ['Тор', 3, 6] as Spot], [...column, ['Тор', 4, 4] as Spot, ['Норин', 4, 5] as Spot], crowd, [...column, ['Огр', 4, 4, 2] as Spot]]) {
    const list = signed(spots, cell, { width: 105, height: 65 });
    readable(list, placeSigns(list, [], wide, cell), cell);
  }
});

it('stands smaller rather than on a figure the event is not about', () => {
  // Огр is struck, his friends stand at both corners above him, on both sides and below.
  const ogre = signed([['Огр', 3, 3, 2]], cellSize, { width: 130, height: 36 }), others = ([['Лев', 1, 4], ['Тор', 6, 3], ['Мира', 2, 2], ['Рем', 5, 2], ['Норин', 4, 5]] as Spot[]).map(spot => boxAt(spot, cellSize));
  const place = placeSigns(ogre, others, wide, cellSize).get('Огр')!, line = lies(ogre[0]!, place);
  expect(place.fit).toBeLessThan(1);
  expect(others.some(other => cover(line, other))).toBe(false);
});

const phone = { width: 844, height: 390 }, tv = { width: 1920, height: 1080 }, board = { cols: 24, rows: 24 };
const roomOf = (frame: { width: number; height: number }, { top, right, bottom, left }: Edges): Box => ({ x: left, y: top, width: frame.width - left - right, height: frame.height - top - bottom });
const seen = (eye: Eye, spots: readonly Spot[], sign = save) => spots.map((spot): Signed => ({ id: spot[0], figure: boxAt(spot, cellSize * eye.scale, eye.x, eye.y), sign }));
/** Readable, and nobody's line is higher than the edge of the queue. */
function below(list: readonly Signed[], room: Box, cell: number) {
  const places = placeSigns(list, [], room, cell);
  readable(list, places, cell);
  for (const one of list) expect(lies(one, places.get(one.id)!, cell).y, one.id).toBeGreaterThanOrEqual(room.y - 1);
  return places;
}

it('never goes under the queue, wherever the figure stands', () => {
  const edges = signEdges('right', [{}]), room = roomOf(phone, edges);
  for (let top = 1 - cellSize; top < 330; top += 3) for (const height of [32, save.height, 65]) {
    const one: Signed = { id: 'Мира', figure: { x: 400, y: top, width: cellSize, height: cellSize }, sign: { ...save, height } };
    expect(lies(one, below([one], room, cellSize).get('Мира')!).width).toBe(save.width);
  }
  // Nobody sees a figure above the frame: its number does not stand at the edge of the queue without it.
  const away: Signed = { id: 'Мира', figure: { x: 400, y: -cellSize - 5, width: cellSize, height: cellSize }, sign: save }, line = lies(away, placeSigns([away], [], room, cellSize).get('Мира')!);
  expect(line.y + line.height).toBeLessThanOrEqual(0);
  // The states of a creature hang under its portrait.
  expect(signEdges('right', [{ marks: ['condition:prone'] }]).top).toBeGreaterThan(edges.top);
});

it('keeps the lines of neighbours under the queue readable on a phone', () => {
  // The hero is at 10:10, the map has been brought to him.
  const eye = placed({ x: 10.5, y: 10.5 }, 1, board, phone, phoneEdges.right);
  for (const marks of [[], ['condition:prone']]) {
    const room = roomOf(phone, signEdges('right', [{ marks }]));
    for (const sign of [save, { width: 40, height: 32 }]) for (const spots of [
      [['Мира', 10, 7], ['Лев', 10, 8]], [['Лев', 10, 8], ['Мира', 10, 7]], [['Мира', 10, 6]],
      [['Мира', 10, 6], ['Лев', 10, 7], ['Тор', 10, 8]], [6, 7, 8].flatMap(y => [9, 10, 11].map((x): Spot => [`${x}:${y}`, x, y])),
    ] satisfies Spot[][]) {
      const list = seen(eye, spots, sign), places = below(list, room, cellSize);
      // The same lines a moment later: nothing jumps.
      expect(placeSigns(list.map(one => ({ ...one, was: places.get(one.id)! })), [], room, cellSize)).toEqual(places);
    }
  }
});

it('keeps them in sight on the shared screen with a camera saved by the GM', () => {
  const whole = fitted('contain', board, tv, { top: 0, right: 0, bottom: 0, left: 0 }), cell = cellSize * whole.scale, room = roomOf(tv, { right: 0, left: 0, ...tvEdges(tv) });
  for (const zoom of [1, 1.5, 2]) for (const y of [.3, .5]) {
    const camera = tvCamera({ ...board, cell, frame: tv, visible: [], focus: [], saved: { x: .5, y, zoom } });
    const eye = aim({ x: camera.x * board.cols, y: camera.y * board.rows }, whole.scale * camera.zoom, tv, { top: 0, right: 0, bottom: 0, left: 0 });
    for (let row = 0; row < 14; row++) below(seen(eye, [['Мира', 11, row], ['Лев', 11, row + 1], ['Тор', 12, row + 1]], { width: 105, height: 65 }).filter(({ figure }) => figure.y + figure.height > 1), room, cell * zoom);
  }
});

it('does not move a line that is being read when the neighbour gets its own', () => {
  const before = placeSigns(signed(column.slice(0, 1), cellSize), [], wide, cellSize), list = signed(column, cellSize, save, before);
  const places = placeSigns(list, [], wide, cellSize);
  expect(places.get('Мира')).toEqual(before.get('Мира'));
  readable(list, places);
});

it('keeps off a question that lies below, and off the states over the head', () => {
  const ogre = signed([['Огр', 3, 3, 2]], cellSize, { width: 60, height: 36 })[0]!, room = { ...wide, y: ogre.figure.y - 60 };
  const plate = { x: 0, y: ogre.figure.y + ogre.figure.height + 4, width: 2000, height: 60 };
  const above = placeSigns([{ ...ogre, was: { at: 'below', fit: 1, slide: 0 } }], [], room, cellSize, [plate]).get('Огр')!;
  expect(above.at).toBe('above');
  expect(placeSigns([{ ...ogre, crown: 30 }], [], room, cellSize, [plate]).get('Огр')!.at).toBe('right');
});
