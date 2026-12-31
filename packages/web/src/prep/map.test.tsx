import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { spansWall } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Wall } from '@vtt/shared/table/terrain.ts';
import { cellsOf } from '../gm/map-tool.ts';
import { GmUi } from '../table/Ui.tsx';
import { drawStep, eraseStep, fogStep, gridStep, lookStep, mapLoss, removeWallStep, unevenOf, wallStep, zoneStep } from './map-edits.ts';
import { typing } from './keys.ts';
import { arrived, gridFor } from './map-file.ts';
import { Page } from './Prep.tsx';
import { PrepQueue } from './queue.ts';
import { bordersOf, lostWays, raised, reliefStep, underWhom } from './relief-edits.ts';
import { roomIn } from './tools/brushes.tsx';
import { touched } from './tools/erase.tsx';
import { framed, reframed } from './tools/fit.tsx';

const guess = vi.hoisted(() => ({ now: {} as object }));
vi.mock('../table/find-grid.ts', () => ({ findGrid: async () => guess.now }));
vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {}, MapReadError: class extends Error {}, uploadMap() {}, currentMap() {} }));

const at = (x: number, y: number) => ({ x, y }), wall = (from: Wall['from'], to: Wall['to']): Wall => ({ kind: 'wall', from, to });
const view = (more: Partial<View> = {}): View => ({ tokens: [], map: null, turn: null, locationId: 'a', activeId: 'home', prep: true, grid: defaultGrid, terrainRevision: 3, mapRevision: 2, fogRevision: 1, ...more });
function table(now: View) {
  const sent: Command[] = [], queue = new PrepQueue(() => {});
  let done: (() => void) | undefined, fail: ((reason: string, words?: string) => void) | undefined;
  const update = () => queue.update({ view: now, ready: true, send(cmd, yes, no) { sent.push(cmd); done = yes; fail = no; } });
  update();
  return { queue, sent, get view() { return now; }, answer(next: Partial<View>) { done!(); now = { ...now, ...next }; update(); }, refuse(reason: string, words?: string) { fail!(reason, words); } };
}

it('стена, дверь и туман видны до ответа стола, а отрезок ищется по месту, а не по номеру', () => {
  const t = table(view({ terrain: { walls: [wall(at(2, 0), at(2, 6))] } })), { queue } = t;
  queue.push(drawStep('a', { kind: 'draw', material: 'door', points: [at(2, 2), at(2, 3)], closed: true, secret: true }), drawStep('a', { kind: 'draw', material: 'wall', points: [at(0, 6), at(2, 6)] }));
  const drawn = queue.drawn(t.view, 'a');
  expect(drawn.terrain!.walls).toHaveLength(4);
  expect(queue.drawn(t.view, 'a')).toBe(drawn);
  // A large figure does not stand across the wall that has only just been drawn.
  const ogre: Token = { id: 'o', kind: 'mob', name: 'Огр', color: colors[1], portrait: null, x: 0, y: 5, figure: { size: 'large', side: 'enemy', facing: 0 } };
  expect([spansWall(ogre, at(0, 5), defaultGrid, t.view.ground), spansWall(ogre, at(0, 5), defaultGrid, drawn.ground)]).toEqual([false, true]);
  // Another window has taken the first wall away meanwhile: the number of the door is another one.
  const door: Wall = { kind: 'door', from: at(2, 2), to: at(2, 3), closed: true, secret: true };
  queue.push(wallStep('a', door, { material: 'door', closed: false }), removeWallStep('a', wall(at(7, 7), at(8, 7))));
  t.answer({ terrain: { walls: [wall(at(2, 0), at(2, 2)), wall(at(2, 3), at(2, 6)), door] } });
  t.answer({ terrain: { walls: [door, wall(at(0, 6), at(2, 6))] }, terrainRevision: 9 });
  expect(t.sent.at(-1)).toEqual({ type: 'terrain', revision: 9, mapRevision: 2, change: { kind: 'edit', index: 0, material: 'door', closed: false } });
  t.answer({});
  expect([t.sent.length, queue.size]).toEqual([3, 0]);
});

it('туман ложится на тот, что есть сейчас, пустой мазок ничего не шлёт', () => {
  const closed = fillFog(defaultGrid, false), dab = (x: number) => ({ kind: 'brush' as const, points: [at(x, 1)], radius: 0 }), t = table(view({ fog: closed }));
  t.queue.push(fogStep('a', [{ on: true, shape: dab(1) }, { on: true, shape: dab(2) }, { on: false, shape: dab(1) }]), fogStep('a', [{ on: true, shape: 'all' }]), fogStep('a', [{ on: true, shape: 'all' }]));
  expect(cellsOf(t.view, (t.sent[0] as { mask: string }).mask)).toEqual([at(2, 1)]);
  t.answer({ fog: paintFog(closed, defaultGrid, dab(9), true), fogRevision: 5 });
  expect(t.sent[1]).toEqual({ type: 'fog', mask: null, revision: 5, mapRevision: 2 });
  t.answer({ fog: undefined });
  expect([t.sent.length, t.queue.size]).toEqual([2, 0]);
});

it('поле меньше: стол спросил о стенах, ГМ отвечает в окне, а не читает отказ', () => {
  const t = table(view()), asked: string[] = [];
  t.queue.push(gridStep('a', 'pic', { ...defaultGrid, cols: 4 }, {}, reason => { asked.push(reason); return reason === 'edge'; }));
  t.refuse('edge', 'За новым краем…');
  expect([asked, t.queue.notice, t.queue.size]).toEqual([['edge'], '', 0]);
  t.queue.push(gridStep('a', 'pic', { ...defaultGrid, cols: 4 }, { trim: true }, () => false));
  expect(t.sent.at(-1)).toMatchObject({ type: 'calibrate', trim: true, revision: 2 });
  t.refuse('fit', 'Не хватает места: Огр.');
  expect(t.queue.notice).toBe('Не хватает места: Огр.');
  // A slider pulled across goes once.
  for (const opacity of [.3, .4, .5]) t.queue.push(lookStep('a', 'pic', { opacity }));
  expect(t.queue.drawn(t.view, 'a').grid!.opacity).toBe(.5);
});

it('другие футы: названо то, что не ляжет ровно, а сдвиг и размер клетки — это про край поля', () => {
  const ten = { ...defaultGrid, cellPx: 50, cols: 32, rows: 18, printedFeet: 10 }, dab = (x: number, to: number) => paintFog(fillFog(ten, false), ten, { kind: 'rect', points: [at(x, 2), at(to, 3)], radius: 0 }, true);
  const drawn = view({ grid: ten, terrain: { walls: [wall(at(2, 2), at(8, 2))] }, entry: dab(4, 5), cover: dab(4, 6), fog: dab(5, 9) });
  expect(unevenOf(drawn, defaultGrid)).toEqual({ painted: ['укрытия', 'открытый туман'], walls: false, cut: false, fog: true });
  expect(unevenOf({ ...drawn, terrain: { walls: [wall(at(2, 2), at(7, 2))] }, cover: undefined, fog: undefined }, defaultGrid)).toEqual({ painted: [], walls: true, cut: false, fog: false });
  expect([unevenOf(drawn, { ...defaultGrid, offsetX: 3 }), unevenOf(drawn, { ...ten, cellPx: 48 })]).toEqual([undefined, undefined]);
});

it('вид линий: пока стол молчит, цвет не отнимает непрозрачность, ползунок уходит одной командой', () => {
  const t = table(view()), { queue } = t;
  queue.push(lookStep('a', 'pic', { opacity: .3 }));
  for (const opacity of [.5, .6, .8]) queue.push(lookStep('a', 'pic', { opacity }));
  queue.push(lookStep('a', 'pic', { color: '#ff8869' }));
  expect(queue.drawn(t.view, 'a').grid).toMatchObject({ opacity: .8, color: '#ff8869' });
  t.answer({ grid: { ...defaultGrid, opacity: .3 } });
  t.answer({ grid: { ...defaultGrid, opacity: .8 } });
  expect(t.sent).toHaveLength(3);
  expect(t.sent.at(-1)).toMatchObject({ grid: { opacity: .8, color: '#ff8869' } });
});

it('клавиши редактора: молчит только поле, где печатают, ползунок и выбор файла — нет', () => {
  const field = (localName: string, type = '') => ({ closest: () => ({ localName, type }) }) as unknown as Element;
  expect([field('input', 'text'), field('input', 'number'), field('input', 'search'), field('textarea'), field('select')].map(typing)).toEqual([true, true, true, true, true]);
  expect([field('input', 'range'), field('input', 'file'), { closest: () => null } as unknown as Element, undefined].map(typing)).toEqual([false, false, false, false]);
});

it('ластик: задевает стену и быстрым мазком, пустое место — не правка', () => {
  const room = [wall(at(5, 0), at(5, 9)), wall(at(0, 4), at(3, 4)), wall(at(9, 9), at(12, 9))];
  expect(touched(room, [at(3.5, 6.5), at(8.5, 6.5)], .3)).toEqual([room[0]]);
  expect(touched(room, [at(1.5, 4.2)], .3)).toEqual([room[1]]);
  expect(touched(room, [at(1.5, 4.5)], .3)).toEqual([]);
  const t = table(view({ terrain: { walls: room }, entry: paintFog(fillFog(defaultGrid, false), defaultGrid, { kind: 'brush', points: [at(1, 1)], radius: 0 }, true) }));
  t.queue.push(eraseStep('a', { points: [at(8, 8)], radius: 0, walls: [], fog: true }), eraseStep('a', { points: [at(1, 1)], radius: 0, walls: [room[2]!], fog: true }));
  expect(t.sent).toEqual([{ type: 'erase', revision: 3, mapRevision: 2, points: [at(1, 1)], radius: 0, walls: [2], fog: true }]);
  expect(t.queue.drawn(t.view, 'a')).toMatchObject({ entry: undefined, terrain: { walls: room.slice(0, 2) } });
});

it('рамка 3 × 3 стоит на клетках рисунка, тянется за угол и не уходит с картинки', () => {
  const picture = { width: 1000, height: 600 }, print = { cellPx: 50, offsetX: 10, offsetY: 0 };
  expect(framed(print, picture)).toEqual(at(410, 250));
  expect(framed(print, picture, at(5000, -40))).toEqual(at(810, 0));
  const moved = reframed(print, picture, at(410, 250), at(7, -3), false);
  expect(moved).toEqual({ corner: at(417, 247), print: { cellPx: 50, offsetX: 17, offsetY: 47 } });
  expect(framed(moved.print, picture, moved.corner)).toEqual(moved.corner);
  // Two points for every cell: three of them are six longer, and the first corner has not moved.
  const sized = reframed(print, picture, at(410, 250), at(6, 6), true);
  expect(sized.print).toEqual({ cellPx: 52, offsetX: 46, offsetY: 42 });
  expect(framed(sized.print, picture, sized.corner)).toEqual(at(410, 250));
  expect(reframed(print, picture, at(410, 250), at(9000, 9000), true).print.cellPx).toBeCloseTo(350 / 3, 2);
});

it('новая карта: названо всё, что пропадёт, у потерянной картинки — ничего', () => {
  const some = paintFog(fillFog(defaultGrid, false), defaultGrid, { kind: 'brush', points: [at(1, 1)], radius: 0 }, true);
  const full = view({ map: 'x', terrain: { walls: [wall(at(0, 0), at(1, 0))], difficult: some }, entry: some, cover: some, fog: some, lighting: { ambient: 'dark', sources: [{ at: at(1, 1), bright: 20, dim: 20 }], darkvision: {} } });
  expect(mapLoss(full)).toEqual(['стены, двери и окна', 'трудная местность', 'источники света', 'зона входа', 'укрытия', 'открытый туман']);
  expect([mapLoss(view()), mapLoss({ ...full, map: null })]).toEqual([[], []]);
  // The map of another scene brings its own walls even there.
  expect([mapLoss(view(), 'scene'), mapLoss({ ...full, map: null }, 'scene')]).toEqual([[], mapLoss(full)]);
  expect(roomIn({ grid: defaultGrid, entry: some, partySize: 4 })).toContain('Клеток в зоне: 1, героев: 4.');
  const t = table(view());
  t.queue.push(zoneStep('a', 'entry', true, { kind: 'rect', points: [at(0, 0), at(1, 1)], radius: 0 }));
  expect(cellsOf(t.view, t.queue.drawn(t.view, 'a').entry)).toHaveLength(4);
});

it('масштаб рисунка предположен — о нём сказано, найден в имени файла — ни слова', async () => {
  const picture = { name: 'cave.png', width: 2000, height: 1500 } as Parameters<typeof gridFor>[0], { signal } = new AbortController();
  const found = (method: string) => { guess.now = { method, cellPx: 100, offsetX: 0, offsetY: 0, notes: [] }; return gridFor(picture, signal); };
  const image = await found('image'), divisor = await found('divisor'), none = await found('none'), named = await found('filename');
  expect(image).toMatchObject({ grid: { cols: 40, rows: 30, printedFeet: 10 }, note: 'Клетка рисунка принята за 10 футов, это 2 × 2 игровые. Если на карте 5 футов, поменяйте.' });
  // Делитель размера картинки — не клетка, которую на ней увидели.
  for (const { grid, note } of [divisor, none]) expect([grid.cols, grid.printedFeet, note]).toEqual([20, undefined, expect.stringMatching(/^Клеток на картинке не нашлось.*одна клетка — 5 футов/)]);
  expect([named.grid.printedFeet, named.note]).toEqual([undefined, undefined]);
});

it('редактор: рейка по порядку, рамки сетки нет, карта с подобранной наугад сеткой открывает её настройку', () => {
  const show = () => renderToStaticMarkup(<GmUi><Page at={{ page: 'scene', scene: 'a' }} view={view({ locations: [{ id: 'a', name: 'Склеп', music: null }, { id: 'home', name: 'Дом', music: null }] })}
    disabled={false} images={new Map()} queue={new PrepQueue(() => {})} /></GmUi>);
  const plain = show(), names = ['Двигать фигуры', 'Стена', 'Дверь', 'Трудная местность', 'Туман', 'Зона входа', 'Кусты и укрытия', 'Свет и темнота', 'Опасные места', 'Метки', 'Музыка и заметка', 'Линейка', 'Стереть', 'Карта и сетка'];
  const places = names.map(name => plain.indexOf(`aria-label="${name}`));
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(places[0]).toBeGreaterThan(0);
  expect(plain).not.toContain('data-part="frame"');
  arrived.set('a', 'Клеток на картинке не нашлось.');
  const guessed = show();
  expect(guessed).toContain('Клеток на картинке не нашлось.');
  expect(guessed).toContain('Поле без карты');
  arrived.clear();
});

it('новый край берёт выбранный вид, прежний остаётся, лестница без вопроса не пропадёт', () => {
  const flat = { heights: {}, edges: {} }, board = { cols: 8, rows: 4 };
  const hill = raised(flat, [at(2, 1)], 10, 'ledge', board).value;
  expect(hill).toMatchObject({ heights: { '2,1': 10 }, edges: { '2,0,S': 'ledge', '1,1,E': 'ledge', '2,1,E': 'ledge', '2,1,S': 'ledge' } });
  const stairs = { ...hill, edges: { ...hill.edges, '2,1,E': 'stairs' as const } }, wide = raised(stairs, [at(3, 1)], 10, 'gentle', board);
  // Внутри холма края больше нет, снаружи у новой клетки пологий, у старой прежний уступ.
  expect([wide.value.edges['2,1,E'], wide.value.edges['3,1,E'], wide.value.edges['1,1,E'], lostWays(stairs, wide.removed)]).toEqual([undefined, 'gentle', 'ledge', ['2,1,E']]);
  expect([lostWays(hill, raised(hill, [at(3, 1)], 10, 'ledge', board).removed), Object.keys(raised(flat, [at(0, 0)], 5, 'clear', board).value.edges), bordersOf(hill, board).length]).toEqual([[], [], 4]);
});
it('под крупной фигурой край не проходит, и видно, под кем', () => {
  const ogre: Token = { id: 'o', kind: 'mob', name: 'Огр', color: colors[1], portrait: null, x: 2, y: 1, figure: { size: 'large', side: 'enemy', facing: 0 } };
  const lift = (x: number) => reliefStep('a', now => raised(now, [at(x, 1)], 10, 'ledge', defaultGrid).value), t = table(view({ tokens: [ogre] })), { queue } = t;
  queue.push(lift(2));
  expect([t.sent, queue.notice, queue.drawn(t.view, 'a').terrain]).toEqual([[], 'Край прошёл бы прямо под фигурой «Огр», C2. Сначала передвиньте её.', undefined]);
  expect(underWhom({ tokens: [{ ...ogre, away: true }] }, raised({ heights: {}, edges: {} }, [at(2, 1)], 10, 'ledge', defaultGrid).value)).toBeUndefined();
  queue.push(lift(5), lift(6));
  expect(Object.keys(queue.drawn(t.view, 'a').terrain!.relief!.heights)).toEqual(['5,1', '6,1']);
  expect(t.sent).toMatchObject([{ type: 'terrain', revision: 3, change: { kind: 'relief', relief: { heights: { '5,1': 10 } } } }]);
});
it('под мобом волны тоже: отказ называет волну, и половину холма из-под него не убрать', () => {
  const ogre: Token = { id: 'o', kind: 'mob', name: 'Огр', color: colors[1], portrait: null, x: 5, y: 3, figure: { size: 'large', side: 'enemy', facing: 0 } };
  const waves = [{ id: 'w1', number: 1, round: 2, tokens: [] }, { id: 'w2', number: 3, round: null, tokens: [ogre] }], flat = { heights: {}, edges: {} };
  const t = table(view({ waves })), { queue } = t, words = 'Край прошёл бы прямо под фигурой «Огр», F4, из волны 3. Сначала передвиньте её.';
  queue.push(reliefStep('a', now => raised(now, [at(5, 3)], 10, 'ledge', defaultGrid).value));
  expect([t.sent, queue.notice, queue.drawn(t.view, 'a').terrain]).toEqual([[], words, undefined]);
  expect(underWhom({ tokens: [], waves }, { ...flat, excluded: { '6,4': true } })).toBe('За границей поля осталась бы фигура «Огр», F4, из волны 3. Сначала передвиньте её.');
  // A hill under the whole of it is no obstacle, and it cannot be taken from under one half.
  const hill = raised(flat, [at(5, 3), at(6, 3), at(5, 4), at(6, 4)], 10, 'ledge', defaultGrid).value, up = table(view({ waves, terrain: { walls: [], relief: hill } }));
  expect(underWhom({ tokens: [], waves }, hill)).toBeUndefined();
  up.queue.push(reliefStep('a', now => raised(now, [at(5, 3)], 0, 'ledge', defaultGrid).value));
  expect([up.sent, up.queue.notice]).toEqual([[], words]);
});
