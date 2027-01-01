import { places } from '@garizs/dnd-core/data/places';
import { Children, createElement, isValidElement, useState, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { maxPlaceCells, placeCommand as placeSchema, type CustomPlace, type PlaceView } from '@vtt/shared/table/field.ts';
import type { Cell, Command, View } from '@vtt/shared/table/protocol.ts';
import type { StagePoint } from '../table/BattleField.tsx';
import { GmUi } from '../table/Ui.tsx';
import {
  brushCells, customProblem, eraseChange, finished, moveChange, placeCommand, placeWith, placesAt, readShelf, strokeChange, tileNumber, tilesOf, withOwn, type Brush, type Fresh,
} from './places.ts';
import { CustomForm, usePlaces } from './PlacesTool.tsx';
import type { GmTool } from './tool.ts';
import { usePlaceEdits } from './usePlaceEdits.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, logPage() {} }));

const row = (y: number, ...xs: number[]): Cell[] => xs.map(x => ({ x, y }));
const lava: PlaceView = { uid: 'lava', kind: 'zone', name: 'Лава', art: 'damage:fire', at: { x: 3, y: 3 }, cells: row(3, 3, 4, 5), hurts: true };
const gas: PlaceView = { ...lava, uid: 'gas', name: 'Ядовитый газ', art: 'condition:poisoned', at: { x: 5, y: 3 }, cells: row(3, 5, 6) };
const weapon: PlaceView = { uid: 'weapon', kind: 'thing', name: 'Божественное оружие', art: 'spell:spiritual-weapon', at: { x: 4, y: 3 }, cells: row(3, 4), width: 1 };
const view = (field: PlaceView[] = [], more: Partial<View> = {}): View =>
  ({ tokens: [], map: null, turn: null, fogRevision: 0, locationId: 'cave', fieldRevision: 5, grid: { cols: 20, rows: 20 } as View['grid'], field, ...more });
const brush = (more: Partial<Brush> = {}): Brush => ({ what: { preset: 'lava' }, secret: false, shape: 'cell', size: 10, ...more });

it('covers the cells of a stroke, of a rectangle and of a circle', () => {
  expect(brushCells(view(), brush({ shape: 'rect' }), { x: 1, y: 1 }, { x: 2, y: 3 })).toHaveLength(6);
  expect(brushCells(view(), brush(), { x: 0, y: 0 }, { x: 3, y: 0 })).toEqual(row(0, 0, 1, 2, 3));
  // DMG RU p. 250: two cells around a crossing, without the corners.
  expect(brushCells(view(), brush({ shape: 'circle' }), { x: 0, y: 0 }, { x: 5, y: 5 })).toHaveLength(12);
  expect(brushCells(view(), brush({ shape: 'circle' }), { x: 0, y: 0 }, { x: 0, y: 0 })).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]);
});

it('goes on with what has just been put, and begins a new place with anything else', () => {
  const fresh: Fresh = { uid: 'lava', brush: brush() }, now = view([lava]);
  expect(strokeChange(now, brush(), row(3, 5, 6), fresh)).toEqual({ kind: 'cells', uid: 'lava', cells: row(3, 3, 4, 5, 6) });
  expect(strokeChange(now, brush({ shape: 'rect' }), row(4, 6), fresh)).toMatchObject({ kind: 'cells', cells: [...row(3, 3, 4, 5), ...row(4, 6)] });
  expect(strokeChange(now, brush(), row(3, 4), fresh)).toBeUndefined();
  const next = { cells: row(3, 6) };
  expect(strokeChange(now, brush({ what: { preset: 'gas' }, dc: 14 }), next.cells, fresh)).toEqual({ kind: 'put', what: { preset: 'gas' }, dc: 14, ...next });
  for (const other of [strokeChange(now, brush(), next.cells), strokeChange(view(), brush(), next.cells, fresh)]) expect(other).toEqual({ kind: 'put', what: { preset: 'lava' }, ...next });
  // A hidden pit beside the open lava is another place.
  expect(strokeChange(now, brush({ secret: true }), next.cells, fresh)).toMatchObject({ kind: 'put', secret: true });
  expect(strokeChange(now, brush(), row(9, 9), fresh)).toMatchObject({ kind: 'put' });
  expect(placeCommand(now, { kind: 'remove', uid: 'lava' })).toEqual({ type: 'place', context: 'cave', revision: 5, change: { kind: 'remove', uid: 'lava' } });
});

it('rubs out a part and moves by any cell within the board', () => {
  expect(eraseChange(lava, row(3, 4, 9))).toEqual({ kind: 'cells', uid: 'lava', cells: row(3, 3, 5) });
  expect(eraseChange(lava, row(8, 4))).toBeUndefined();
  expect(moveChange(view(), lava, { x: 4, y: 3 }, { x: 6, y: 5 })).toEqual({ kind: 'move', uid: 'lava', at: { x: 5, y: 5 } });
  expect(moveChange(view(), { ...weapon, width: 2 }, { x: 4, y: 3 }, { x: 19, y: 19 })).toMatchObject({ at: { x: 18, y: 18 } });
  expect(moveChange(view(), lava, { x: 4, y: 3 }, { x: 4, y: 3 })).toBeUndefined();
});

it('finds the upper place of a cell: a thing, then the later zone', () => {
  const now = view([weapon, lava, gas]);
  expect(placesAt(now, { x: 5, y: 3 }).map(p => p.uid)).toEqual(['gas', 'lava']);
  expect(placesAt(now, { x: 4, y: 3 })[0]?.uid).toBe('weapon');
  expect(placesAt(now, { x: 9, y: 9 })).toEqual([]);
});

it('writes the number of a ready place and tells the book', () => {
  expect(['lava', 'gas', 'smoke', 'green-slime'].map(id => tileNumber(places[id]!.what))).toEqual(['10к10', 'Сл 12', '', '1к10']);
  const [first, ...rest] = tilesOf([{ name: 'Пар', art: 'damage:fire', damage: { dice: '2к6+3', type: 'fire' } }]);
  expect(first).toMatchObject({ id: 'lava', hint: 'Каждая клетка и начало хода: 10к10 огнём. DMG RU, с. 248' });
  expect(rest.find(({ id }) => id === 'gas')!.hint).toMatch(/Сл 12, при провале «Отравлен газом»\. Сложность задаёт мастер$/);
  expect(rest.at(-1)).toMatchObject({ id: 'own:Пар', number: '2к6 + 3' });
  expect(rest.find(({ id }) => id === 'trap')).toMatchObject({ number: '2к10', secret: true, hint: expect.stringMatching(/^Каждая клетка: спасбросок ЛОВ, Сл 12, при провале 2к10 колющего урона\. SRD 5\.1, «Ловушки»/) });
});

it('does not let out a place that does nothing', () => {
  const bare: CustomPlace = { name: 'Пар', art: 'damage:fire', height: 5 };
  const form = (place: CustomPlace) => renderToStaticMarkup(createElement(GmUi, { screen: 'gm' }, createElement(CustomForm, { place, onChange() {}, onSave() {}, onClose() {} })));
  const save = (page: string) => /<button[^>]*data-part="place-save"[^>]*>/.exec(page)![0];
  expect(save(form(bare))).toContain('disabled');
  expect(form(bare)).toContain('Выберите, что место делает');
  expect(save(form({ ...bare, difficult: true }))).not.toContain('disabled');
  expect(customProblem({ ...bare, name: ' ', heavy: true })).toBe('Назовите место');
  expect(customProblem({ ...bare, damage: { dice: 'много', type: 'fire' } })).toMatch('костями');
  // An empty formula is no damage, and there is nothing to be saved from.
  expect(finished({ ...bare, damage: { dice: ' ', type: 'cold' }, save: { ability: 'dex', dc: 12, half: true }, heavy: true })).toEqual({ ...bare, heavy: true });
  expect(finished({ ...bare, condition: 'prone', save: { ability: 'dex', dc: 12, half: true } })).toEqual({ ...bare, condition: 'prone', save: { ability: 'dex', dc: 12 } });
  // Only what strikes can be a trap.
  expect(finished({ ...bare, heavy: true, trap: true })).toEqual({ ...bare, heavy: true });
  expect(form({ ...bare, heavy: true })).not.toContain('data-part="trap"');
  expect(form({ ...bare, condition: 'prone' })).toContain('data-part="trap"');
});

it('draws an own place by what it does, until the GM takes another drawing', () => {
  const blank: CustomPlace = { name: 'Заводь', art: 'damage:fire', height: 5 }, pond = placeWith(blank, { difficult: true });
  expect(pond.art).not.toContain('fire');
  expect(placeWith(pond, { damage: { dice: '1к6', type: 'cold' } }).art).toBe('damage:cold');
  expect(placeWith(placeWith(pond, { damage: { dice: '1к6', type: 'cold' } }), { damage: undefined })).toEqual(pond);
  expect(placeWith(blank, { condition: 'prone' }).art).toBe('condition:prone');
  const water = placeWith(pond, { art: 'spell:create-or-destroy-water' });
  expect(placeWith(placeWith(water, { heavy: true }), { damage: { dice: '1к6', type: 'cold' } }).art).toBe(water.art);
});

it('keeps up to twenty own places, the newest first, and forgets the broken ones', () => {
  const own = (name: string): CustomPlace => ({ name, art: 'damage:cold', heavy: true });
  const many = Array.from({ length: 20 }, (_, i) => own('Туман ' + i));
  expect(withOwn({ tile: 'lava', own: many }, own('Лёд'))).toMatchObject({ tile: 'own:Лёд', own: { length: 20, 0: own('Лёд') } });
  expect(withOwn({ tile: '', own: many.slice(0, 2) }, own('Лёд'), 'Туман 0').own.map(o => o.name)).toEqual(['Лёд', 'Туман 1']);
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ tile: 'own:Лёд', own: [own('Лёд'), { name: 'Пусто', art: 'damage:fire' }, 7] }) });
  expect(readShelf()).toEqual({ tile: 'own:Лёд', own: [own('Лёд')] });
  vi.unstubAllGlobals();
  expect(readShelf()).toEqual({ tile: '', own: [] });
});

/** One step at a time, as in tools.test.tsx: every step sees what the one before it has left. */
function play(scene: View, ...steps: ((tool: GmTool) => void)[]) {
  const sent: Command[] = [], said: string[] = [];
  let tool!: GmTool;
  function Screen() {
    const [step, go] = useState(0);
    tool = usePlaces({ view: scene, images: new Map(), disabled: false, on: true, stage: { current: null }, send: cmd => { sent.push(cmd); }, say: text => { said.push(text); } })!;
    if (step < steps.length) {
      steps[step]!(tool);
      go(step + 1);
    }
    return createElement('div', {}, tool.panel, tool.under);
  }
  const page = renderToStaticMarkup(createElement(GmUi, { screen: 'gm' }, createElement(Screen)));
  return { sent: sent.map(cmd => cmd.type === 'place' ? cmd.change : cmd), said, page, tool };
}
const at = (x: number, y: number, shift = false): StagePoint => ({ x: x + .5, y: y + .5, cell: { x, y }, shift });

/** Every element of what the tool has drawn, without going into the components. */
const all = (node: ReactNode): { props: Record<string, unknown> }[] => Children.toArray(node).flatMap(child =>
  isValidElement<Record<string, unknown>>(child) ? [child, ...all(child.props.children as ReactNode)] : []);
it('hides a trap by itself, and lava only when the GM says so', () => {
  const props = (tool: GmTool, part: string) => all(tool.panel).find(({ props }) => props['data-part'] === part || props['data-id'] === part)!.props as { onClick(): void; onChange(on: boolean): void };
  const pick = (id: string) => (tool: GmTool) => props(tool, id).onClick(), hide = (on: boolean) => (tool: GmTool) => props(tool, 'secret').onChange(on), put = (tool: GmTool) => void tool.point!(at(1, 1));
  const secret = (...steps: ((tool: GmTool) => void)[]) => (play(view(), ...steps, put).sent[0] as { secret?: true }).secret;
  expect([secret(pick('trap')), secret(pick('trap'), hide(false)), secret(pick('trap'), pick('lava')), secret(hide(true), pick('trap'), hide(false), pick('lava'))]).toEqual([true, undefined, undefined, true]);
  // Chosen anew it is hidden again.
  expect(secret(pick('trap'), hide(false), pick('lava'), pick('trap'))).toBe(true);
  const own = (name: string, more: Partial<CustomPlace>): CustomPlace => ({ name, art: 'damage:fire', damage: { dice: '4к10', type: 'fire' }, ...more });
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ tile: '', own: [own('Яма', { trap: true }), own('Пар', {})] }), setItem() {} });
  expect([secret(pick('own:Яма')), secret(pick('own:Яма'), hide(false)), secret(pick('own:Пар')), secret(pick('own:Яма'), pick('own:Пар'))]).toEqual([true, undefined, undefined, undefined]);
  const rule = (tool: GmTool) => props(tool, 'place-rule').onClick();
  expect(play(view(), pick('own:Яма'), rule).page).toContain('За каждую клетку. В начале хода нет');
  vi.unstubAllGlobals();
  const page = (id: string) => play(view(), pick(id), rule).page;
  expect(page('trap')).toContain('За каждую клетку. В начале хода нет');
  expect(page('lava')).toContain('За каждую клетку пути и в начале хода');
});

it('draws, rubs out, chooses and moves with the mouse', () => {
  const put = { kind: 'put', what: { preset: 'lava' } }, from = at(0, 0);
  // The mouse has gone round the corner, and the stroke remembers it.
  const drawn = play(view(), t => t.drag!(from, at(2, 0), false), t => t.drag!(from, at(2, 2), true));
  expect(drawn.sent).toEqual([{ ...put, cells: [...row(0, 0, 1, 2), { x: 2, y: 1 }, { x: 2, y: 2 }] }]);
  // Given up in the middle: neither the rest of the drag nor its end draws anything.
  expect(play(view(), t => t.drag!(from, at(2, 0), false), t => t.stop!(), t => t.drag!(from, at(3, 0), false), t => t.drag!(from, at(3, 0), true)).sent).toEqual([]);
  expect(play(view(), t => t.drag!(from, at(2, 0), false), t => t.drag!(from, from, true)).sent).toEqual([]);

  const shifted = at(4, 3, true);
  expect(play(view([lava]), t => t.point!(shifted)).sent).toEqual([{ kind: 'cells', uid: 'lava', cells: row(3, 3, 5) }]);
  expect(play(view([weapon]), t => t.point!(shifted))).toMatchObject({ sent: [], said: ['Здесь нечего стирать'] });

  const grip = at(4, 3), picked = play(view([lava]), t => t.point!(grip));
  expect([picked.tool.place, picked.sent]).toEqual(['lava', []]);
  expect(play(view([lava]), t => t.point!(grip), t => t.drag!(grip, at(6, 5), true)).sent).toEqual([{ kind: 'move', uid: 'lava', at: { x: 5, y: 5 } }]);
  // A press aside only lets it go, the one after it draws.
  const aside = play(view([lava]), t => t.point!(grip), t => t.point!(at(9, 9)), t => t.point!(at(9, 9)));
  expect([aside.tool.place, aside.sent]).toEqual([undefined, [{ ...put, cells: row(9, 9) }]]);
  // Another press on the same cell goes to the place under the first one.
  expect(play(view([lava, gas]), t => t.point!(at(5, 3)), t => t.point!(at(5, 3))).tool.place).toBe('lava');
  const aura: PlaceView = { ...lava, uid: 'aura', follows: true };
  expect(play(view([aura]), t => t.point!(grip), t => t.drag!(grip, at(6, 5), true))).toMatchObject({ sent: [], said: ['Это место идёт за хозяином'] });
});

it('tells in the menu how long a place will last', () => {
  function Menu({ place }: { place: PlaceView }) {
    const edits = usePlaceEdits({ view: view([place]), disabled: false, on: true, send() {}, say() {} });
    if (!edits.picked) edits.point(at(4, 3));
    return edits.menu({ x: 0, y: 0 }, 50);
  }
  const page = (place: PlaceView) => renderToStaticMarkup(createElement(GmUi, { screen: 'gm' }, createElement(Menu, { place })));
  // 7.8. Опору и огонь мастер указывает в выбранной клетке.
  const web = { ...lava, support: 'flat' as const, flammable: true as const };
  for (const text of ['На полу', 'Между опорами', 'Без опоры', 'Поджечь клетку']) expect(page(web)).toContain(text);
  expect(page({ ...web, burning: [{ x: 4, y: 3 }] })).toContain('Клетка горит');
  expect(page(lava)).not.toContain('Поджечь клетку');
  expect(page(lava)).not.toContain('Активировать');
  const manual = page({ ...lava, trigger: true });
  expect(manual).toContain('Кто активирует');
  expect(manual).toContain('Активировать');
  expect(page({ ...lava, left: 3 })).toContain('Осталось: 3 раунда');
  expect(page({ ...lava, left: 100 })).toContain('Осталось: 10 минут');
  expect(page(lava)).not.toContain('Осталось');
  for (const part of ['place-remove', 'place-secret', 'place-rub']) expect(page(lava)).toContain(part);
});

/** The form of the brush is chosen in the window of the tool. */
function shape(node: ReactNode, value: Brush['shape']) {
  for (const child of Children.toArray(node)) if (isValidElement<{ label?: string; children?: ReactNode; onChange?(value: string): void }>(child)) {
    if (child.props.label === 'Форма') child.props.onChange!(value);
    else shape(child.props.children, value);
  }
}

it('puts as many cells as the table takes, and tells of a stroke with more', () => {
  const scene = view([], { grid: { cols: 60, rows: 60 } as View['grid'] }), from = at(0, 0);
  const refused = { sent: [], said: [`Слишком большое место: не больше ${maxPlaceCells} клеток. Нарисуйте его частями`] };
  const rect = (to: StagePoint) => play(scene, t => shape(t.panel, 'rect'), t => t.drag!(from, to, true));
  const most = rect(at(49, 39));
  expect(most.said).toEqual([]);
  expect(most.sent).toMatchObject([{ kind: 'put', cells: { length: maxPlaceCells } }]);
  expect(placeSchema.safeParse({ type: 'place', revision: 5, change: most.sent[0] }).success).toBe(true);
  expect(rect(at(59, 59))).toMatchObject(refused);
  // The brush of one cell goes over the whole rows, from side to side.
  const rows = (...more: StagePoint[]) => {
    const turns = Array.from({ length: 34 }, (_, y) => y % 2 ? [at(59, y), at(0, y)] : [at(0, y), at(59, y)]).flat().slice(0, 67);
    const path = [...turns, ...more];
    return play(scene, t => path.forEach((to, i) => { t.drag!(from, to, i === path.length - 1); }));
  };
  // 33 whole rows and 20 cells of the next one.
  expect(rows(at(40, 33)).sent).toMatchObject([{ kind: 'put', cells: { length: maxPlaceCells } }]);
  expect(rows(at(39, 33))).toMatchObject(refused);
});

it('shows the ready places and says how they strike', () => {
  const { page } = play(view());
  for (const part of ['data-id="lava"', '10к10', 'data-part="place-new"', 'data-part="secret"', 'data-part="place-rule"']) expect(page).toContain(part);
  // Lava has no save, and nothing to set the difficulty for.
  expect(page).not.toContain('data-part="dc"');
  vi.stubGlobal('localStorage', { getItem: () => '{"tile":"gas"}' });
  expect(play(view()).page).toContain('data-part="dc"');
  vi.unstubAllGlobals();
});
