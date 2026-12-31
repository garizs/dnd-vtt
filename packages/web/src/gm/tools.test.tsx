import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { effectCells } from '@vtt/shared/table/effect-path.ts';
import { colors, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { StagePoint } from '../table/BattleField.tsx';
import { GmUi } from '../table/Ui.tsx';
import { areaFrom } from './AreaTool.tsx';
import { useTools, type Tools } from './useTools.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const token = (id: string, x: number, more: Partial<Token> = {}): Token => ({
  id, name: id, kind: 'mob', portrait: null, color: colors[4], x, y: 2, movement: { speed: 30, spent: 0 }, health: { current: 9, max: 9, temp: 0 }, ...more,
});
const view = (more: Partial<View> = {}): View => ({ tokens: [token('Волк', 3), token('Орк', 4)], map: null, turn: null, fogRevision: 0, areaRevision: 7, ...more });
const at = (x: number, y: number): StagePoint => ({ x: x + .5, y: y + .5, cell: { x, y }, shift: false });

/** One step at a time: every step sees what the one before it has left, as on the screen. */
function play(scene: View, ...steps: ((tools: Tools) => void)[]) {
  const sent: Command[] = [], said: string[] = [], take = vi.fn();
  let tools!: Tools;
  function Screen() {
    const [step, go] = useState(0);
    tools = useTools({ view: scene, images: new Map(), disabled: false, stage: { current: null }, take, send: cmd => { sent.push(cmd); }, say: text => { said.push(text); } });
    if (step < steps.length) {
      steps[step]!(tools);
      go(step + 1);
    }
    return <>{tools.rail}{tools.panel}{tools.over}</>;
  }
  const page = renderToStaticMarkup(<GmUi screen="gm"><Screen /></GmUi>);
  return { page, sent, said, take, tools };
}
const chosen = (page: string) => /data-id="(\w+)"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-id="(\w+)"/.exec(page)?.slice(1).find(Boolean);

it('shows only the tools that can do something, and without one leaves the map alone', () => {
  const { page, tools } = play(view());
  expect([...page.matchAll(/data-id="(\w+)"/g)].map(m => m[1])).toEqual(['pick', 'area', 'ruler']);
  expect(chosen(page)).toBe('pick');
  expect([tools.busy, tools.point(at(1, 1)), tools.drag(at(1, 1), at(2, 1), true)]).toEqual([false, false, false]);
});

it('gives the map to the chosen tool and takes it back step by step', () => {
  const from = at(1, 1), pulled = play(view(), t => t.pick('ruler'), t => t.drag(from, at(4, 1), false));
  expect(pulled.page).toContain('15 фт');
  expect(pulled.take).toHaveBeenCalledOnce();
  // Escape: the gesture, then the tool. The rest of the drag must not fall to a figure.
  const once = play(view(), t => t.pick('ruler'), t => t.drag(from, at(4, 1), false), t => t.stop());
  expect([chosen(once.page), once.page.includes('data-part="feet"')]).toEqual(['ruler', false]);
  const twice = play(view(), t => t.pick('ruler'), t => t.drag(from, at(4, 1), false), t => t.stop(), t => t.stop());
  expect(chosen(twice.page)).toBe('pick');
  expect([twice.tools.drag(from, at(5, 1), true), twice.tools.drag(from, at(5, 1), true)]).toEqual([true, false]);
  expect(twice.sent).toEqual([]);
  // The same button puts the tool away.
  expect(play(view(), t => t.pick('area'), t => t.pick('area')).tools.busy).toBe(false);
});

it('shows the players a line or a cell, but nothing hidden', () => {
  const from = at(1, 1), { sent, said } = play(view({ tokens: [token('Тень', 6, { hidden: true })] }), t => t.pick('ruler'), t => {
    t.point(at(2, 2));
    t.drag(from, at(4, 3), true);
    t.drag(from, from, true);
    t.point(at(6, 2));
  });
  expect(sent).toEqual([{ type: 'signal', points: [{ x: 2, y: 2 }] }, { type: 'signal', points: [{ x: 1, y: 1 }, { x: 4, y: 3 }] }]);
  expect(said).toHaveLength(1);
});

it('puts the area where it was pulled and counts whom it covers', () => {
  const { sent } = play(view(), t => t.pick('area'), t => t.drag(at(1, 2), at(4, 2), true));
  expect(sent).toEqual([{ type: 'area', revision: 7, area: { kind: 'cone', size: 15, width: 5, angle: 349, origin: { x: 2, y: 3 } } }]);
  const round = areaFrom({ kind: 'sphere', size: 10, width: 5 }, 90, { x: 1, y: 1 }, { x: 4.2, y: 2.9 });
  expect(round).toEqual({ kind: 'sphere', size: 10, width: 5, angle: 0, origin: { x: 4, y: 3 } });
  // A line 5 feet wide is the row of cells it was pulled over.
  const pull = (x: number, y: number) => areaFrom({ kind: 'line', size: 15, width: 5 }, 0, { x: 4.6, y: 4.6 }, { x, y });
  expect([effectCells(view(), pull(9.5, 4.2)), effectCells(view(), pull(0, 4.9))]).toEqual([[4, 5, 6], [2, 3, 4]].map(row => row.map(x => ({ x, y: 4 }))));
  // Right beside its beginning a line keeps the angle it had.
  expect(areaFrom({ kind: 'line', size: 30, width: 10 }, 90, { x: 2, y: 2 }, { x: 2.3, y: 2 })).toMatchObject({ angle: 90, width: 10, origin: { x: 2, y: 2 } });
  const shown = play(view({ area: round }), t => t.pick('area'));
  expect(shown.page).toContain('Область, 2');
  expect(shown.page).toContain('data-part="area-clear"');
});

it('refuses a tool nobody would see the work of', () => {
  const { tools, said, page } = play(view({ activeId: 'a', locationId: 'b' }), t => t.pick('ruler'));
  expect([tools.busy, chosen(page)]).toEqual([false, 'pick']);
  expect(said).toEqual(['Игроки в другой сцене']);
});

it('has a tool for a check as soon as there is somebody to ask', () => {
  const party = view({ tokens: [token('Лев', 3, { kind: 'hero' })] }), { page, sent, said } = play(party, t => t.pick('ask'));
  expect(chosen(page)).toBe('ask');
  for (const words of ['Лев', 'Ловкость', 'Скрытность', 'Без Сл']) expect(page).toContain(words);
  expect([sent, said]).toEqual([[], []]);
  expect(play(view({ ...party, paused: true }), t => t.pick('ask'))).toMatchObject({ said: [expect.any(String)], tools: { busy: false } });
});
