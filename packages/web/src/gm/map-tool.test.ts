import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { defaultGrid, type Command, type View } from '@vtt/shared/table/protocol.ts';
import type { Wall } from '@vtt/shared/table/terrain.ts';
import type { StagePoint } from '../table/BattleField.tsx';
import { GmUi } from '../table/Ui.tsx';
import { closes, doorSpan, fogDraft, keptFog } from './map-tool.ts';
import { useTools, type Tools } from './useTools.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, logPage() {} }));

const xy = (x: number, y: number) => ({ x, y }), grid = { ...defaultGrid, cols: 12, rows: 8 };
const long: Wall = { kind: 'wall', from: xy(0, 2), to: xy(10, 2) }, door: Wall = { kind: 'door', closed: true, from: xy(4, 5), to: xy(5, 5) };
const view = (more: Partial<View> = {}): View => ({ tokens: [], map: null, turn: null, grid, terrainRevision: 3, mapRevision: 2, fogRevision: 5, terrain: { walls: [long, door] }, ...more });
const at = (x: number, y: number, shift = false): StagePoint => ({ x, y, cell: xy(Math.floor(x), Math.floor(y)), shift });

/** One step at a time, as in tools.test.tsx. accept: the table answers every command at once. */
function play(scene: View, accept: boolean, ...steps: ((tools: Tools) => void)[]) {
  const sent: Command[] = [], said: string[] = [];
  let tools!: Tools;
  function Screen() {
    const [step, go] = useState(0);
    tools = useTools({ view: scene, images: new Map(), disabled: false, stage: { current: null }, take() {}, say: text => { said.push(text); },
      send: (cmd, done) => { sent.push(cmd); if (accept) done?.(); } });
    if (step < steps.length) {
      steps[step]!(tools);
      go(step + 1);
    }
    return createElement('div', {}, tools.rail, tools.panel, tools.under, tools.over);
  }
  const page = renderToStaticMarkup(createElement(GmUi, { screen: 'gm' }, createElement(Screen)));
  return { page, sent, said };
}
const take = (t: Tools) => t.pick('map');
/** A press on a tile of the form. The markup has no presses, so the form is asked for its own. */
function mode(id: string) {
  return (t: Tools) => {
    const found = (node: unknown): { onClick(): void } | undefined => {
      if (Array.isArray(node)) return node.map(found).find(Boolean);
      const props = (node as { props?: Record<string, unknown> } | null)?.props;
      return !props ? undefined : props['data-id'] === id ? props as { onClick(): void } : found(props.children);
    };
    found(t.panel)!.onClick();
  };
}

it('cuts an opening one cell wide and never leaves the wall', () => {
  const span = doorSpan(long, xy(4.3, 2));
  expect(span.map(({ x, y }) => [+x.toFixed(9), y])).toEqual([[3.8, 2], [4.8, 2]]);
  expect(doorSpan(long, xy(.1, 2))).toEqual([xy(0, 2), xy(1, 2)]);
  expect(doorSpan(long, xy(10, 2))).toEqual([xy(9, 2), xy(10, 2)]);
  expect(doorSpan({ from: xy(1, 1), to: xy(1, 1.6) }, xy(1, 1.5))).toEqual([xy(1, 1), xy(1, 1.6)]);
});

it('names its keys in the hints of «Стена» and «Туман»', () => {
  const { page } = play(view(), true, take), hints = [...page.matchAll(/<button[^>]*gm-place-tile[^>]*>/g)].map(([tag]) => /data-hint="([^"]*)"/.exec(tag)![1]!);
  expect(hints.map(hint => / · (\w)$/.exec(hint)?.[1])).toEqual([undefined, 'W', undefined, undefined, undefined, 'F']);
});

it('opens a door pressed beside it, and offers one in a wall', () => {
  const opened = play(view(), true, take, t => t.point(at(4.5, 5.3)));
  expect(opened.sent).toEqual([{ type: 'terrain', revision: 3, mapRevision: 2, change: { kind: 'edit', index: 1, material: 'door', closed: false } }]);
  expect(opened.page).not.toContain('Сделать дверью');
  const wall = play(view(), true, take, t => t.point(at(4.3, 2.2)));
  expect(wall.sent).toEqual([]);
  expect(wall.page).toContain('Сделать дверью');
});

it('draws a wall from crossing to crossing and keeps it when the table refuses', () => {
  const from = at(1.2, 3.9), to = at(5.8, 4.2);
  const drawn = play(view(), true, take, mode('wall'), t => t.drag(from, to, false), t => t.drag(from, to, true));
  expect(drawn.sent).toEqual([{ type: 'terrain', revision: 3, mapRevision: 2, change: { kind: 'draw', material: 'wall', points: [xy(1, 4), xy(6, 4)] } }]);
  expect(drawn.page).not.toContain('data-look="draft"');
  const refused = play(view(), false, take, mode('wall'), t => t.drag(from, to, true));
  expect(refused.page).toContain('data-look="draft"');
  expect(refused.page).toContain('Повторить');
  // Escape in the middle: the end of the drag does nothing.
  const dropped = play(view(), true, take, mode('wall'), t => t.drag(from, to, false), t => t.stop(), t => t.drag(from, to, true));
  expect(dropped.sent).toEqual([]);
});

it('collects the way of a brush, with Shift it rubs out', () => {
  const from = at(1.5, 1.5), way = play(view(), true, take, mode('rough'), t => t.drag(from, at(3.5, 1.5), false), t => t.drag(from, at(3.5, 4.5), true));
  expect(way.sent).toEqual([{ type: 'terrain', revision: 3, mapRevision: 2, change: { kind: 'brush', radius: 0, difficult: true, points: [xy(1, 1), xy(3, 1), xy(3, 4)] } }]);
  const cover = play(view(), true, take, mode('cover'), t => t.point(at(2.5, 2.5, true)));
  expect(cover.sent).toEqual([{ type: 'zone', layer: 'cover', on: false, mapRevision: 2, shape: { kind: 'brush', radius: 0, points: [xy(2, 2)] } }]);
});

it('keeps the fog to the GM until it is shown', () => {
  const half = paintFog(fillFog(grid, false), grid, { kind: 'rect', points: [xy(0, 0), xy(5, 7)], radius: 0 }, true);
  const shut = paintFog(half, grid, { kind: 'rect', points: [xy(3, 0), xy(7, 0)], radius: 0 }, false);
  expect(closes({ grid, fog: half }, shut)).toBe(3);
  const from = at(3.5, .5, true), page = play(view({ fog: half }), true, take, mode('fog'), t => t.drag(from, at(7.5, .5, true), true));
  expect(page.sent).toEqual([]);
  expect(page.page).toContain('Закрыть клеток: 3');
  expect(play(view({ fog: half }), true, take, mode('fog'), t => t.point(at(8.5, .5))).page).toContain('data-part="fog-show"');
});

it('goes on from its own fog and gives way to another one', () => {
  const now = view(), draft = fogDraft(now), mask = fillFog(grid, false), next = { ...draft, mask };
  expect(keptFog(now, next)).toBe(next);
  expect(keptFog(view({ fogRevision: 6 }), next)).toBeUndefined();
  // Its own answer: nothing is left of what was sent, and later strokes stay.
  expect(keptFog(view({ fogRevision: 6, fog: mask }), next, mask)).toBeUndefined();
  const more = { ...next, mask: paintFog(mask, grid, { kind: 'brush', points: [xy(1, 1)], radius: 0 }, true) };
  expect(keptFog(view({ fogRevision: 6, fog: mask }), more, mask)).toEqual({ ...more, revision: 6 });
});

/** What BattleStage sends past the edge: the nearest point of the map. A cancel sends the beginning itself. */
const past = (x: number, y: number): StagePoint => ({ ...at(x, y), outside: true });
const figure = (x: number, y: number): StagePoint => ({ ...at(x, y), token: 'hero' });

it('cancels a brush by Escape past the edge', () => {
  const from = figure(1.5, 1.5);
  const run = play(view(), true, take, mode('rough'), t => t.drag(from, at(.5, 1.5), false), t => t.drag(from, past(0, 1.5), false), t => t.drag(from, from, true));
  expect(run.sent).toEqual([]);
});

it('takes a wall and a stroke let go past the edge to the edge, begun on a figure too', () => {
  for (const from of [figure(1.2, 1.9), at(1.2, 1.9)]) {
    const to = past(1.2, 0), run = (id: string) => play(view(), true, take, mode(id), t => t.drag(from, at(1.2, .3), false), t => t.drag(from, to, false), t => t.drag(from, to, true)).sent;
    expect(run('wall')).toMatchObject([{ change: { points: [xy(1, 2), xy(1, 0)] } }]);
    expect(run('rough')).toMatchObject([{ change: { points: [xy(1, 1), xy(1, 0)] } }]);
  }
});
