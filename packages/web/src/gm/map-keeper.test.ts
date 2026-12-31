import { expect, it } from 'vitest';
import { aim, cellSize, cleared, settle, type Box, type Eye } from '../table/battle-camera.ts';
import { mapKeeper } from './map-keeper.ts';

const board = { cols: 16, rows: 10 }, usual = { top: 118, bottom: 116 }, edges = { ...usual, right: 0, left: 62 };
const cell = (x: number, y: number): Box => ({ x, y, width: 1, height: 1.15 });
const hero = cell(2, 3), friend = cell(3, 3), low = cell(8, 6);
const queue = { x: 480, y: 10, width: 420, height: 90 }, bench = { x: 160, y: 660, width: 790, height: 98 }, question = { x: 75, y: 112, width: 332, height: 260 };

/** The field as BattleField keeps it for the GM. */
function table() {
  let eye: Eye = { x: 0, y: -42, scale: 1366 / 16 / cellSize }, frame = { width: 1366, height: 768 };
  const stage = {
    place: (p: { x: number; y: number }) => ({ x: eye.x + p.x * cellSize * eye.scale, y: eye.y + p.y * cellSize * eye.scale }),
    get scale() { return eye.scale; },
    show(p: { x: number; y: number }, zoom = eye.scale) { eye = settle(aim(p, zoom, frame, edges), board, frame, edges); },
    clear(wanted: readonly Box[], panels: readonly Box[], least?: number) { eye = cleared(eye, wanted, panels, board, frame, edges, least); },
  };
  const keeper = mapKeeper(() => stage, () => frame);
  const ask = (...ids: string[]) => {
    keeper.begin('застава', board);
    keeper.make({ ids, main: [hero], others: [friend], living: [hero, friend, low], panels: [queue, question, bench], bench });
  };
  const under = (panel: Box, { x, y, width, height }: Box) => {
    const from = stage.place({ x, y }), unit = cellSize * eye.scale, by = .11 * unit;
    return from.x + width * unit > panel.x + by && from.x < panel.x + panel.width - by && from.y + height * unit > panel.y + by && from.y < panel.y + panel.height - by;
  };
  return { stage, keeper, ask, under, answer: () => keeper.end(62, usual), eye: () => eye, put(next: Eye) { eye = next; }, turn(width: number, height: number) { frame = { width, height }; } };
}
const near = (a: Eye, b: Eye) => { for (const key of ['x', 'y', 'scale'] as const) expect(a[key], key).toBeCloseTo(b[key], 3); };

it('после ответа карта там же, где до вопроса, и после второго подряд тоже', () => {
  const { ask, under, answer, eye } = table(), before = eye();
  expect(under(question, hero)).toBe(true);
  for (const id of ['первый', 'второй']) {
    ask(id);
    expect([under(question, hero), under(bench, hero), under(bench, low)], id).toEqual([false, false, false]);
    expect(eye().y + (low.y + 1) * cellSize * eye().scale, 'живой враг не ушёл за нижний край').toBeLessThan(768);
    answer();
    near(eye(), before);
  }
  // One question after another without a moment between them.
  ask('третий', 'четвёртый');
  ask('четвёртый');
  answer();
  near(eye(), before);
});

it('карта возвращается, даже если ответ пришёл сразу за новым размером окна', () => {
  const { ask, answer, eye, put, turn } = table(), before = eye();
  ask('вопрос');
  turn(1600, 900);
  put({ ...eye(), x: eye().x + 117, y: eye().y + 66 });
  answer();
  expect(eye().scale / before.scale).toBeCloseTo(1600 / 1366, 3);
  turn(1366, 768);
});

it('положение, которое мастер выбрал сам, остаётся за ним', () => {
  const { keeper, ask, answer, eye, put } = table(), own = { x: -200, y: -150, scale: 2 };
  ask('первый', 'второй');
  put(own);
  keeper.moved(['первый', 'второй']);
  ask('второй');
  near(eye(), own);
  answer();
  near(eye(), own);
  // The next question makes way again and gives his place back.
  ask('первый');
  put(own);
  keeper.moved(['первый']);
  ask('первый', 'новый');
  expect(eye()).not.toEqual(own);
  answer();
  near(eye(), own);
});
