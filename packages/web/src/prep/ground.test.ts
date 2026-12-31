import { expect, it } from 'vitest';
import type { MapMark } from '@vtt/shared/table/marks.ts';
import { defaultGrid, type View } from '@vtt/shared/table/protocol.ts';
import { aboutStep, lampAt, lightingOf, lightStep, marksOf, markStep, withLamp } from './ground-edits.ts';

const at = (x: number, y: number) => ({ x, y }), torch = (x: number, y: number) => ({ at: at(x, y), bright: 20, dim: 40 });
const view = (more: Partial<View> = {}): View => ({ tokens: [], map: null, turn: null, locationId: 'a', activeId: 'home', prep: true, grid: defaultGrid, ...more });

it('две лампы подряд ложатся обе: вторая правка идёт от света, который уже есть', () => {
  const put = (x: number) => lightStep('a', now => withLamp(now, at(x, 1), torch(x, 1)));
  const seen = put(2).paint!(put(1).paint!(view()));
  expect(lightingOf(seen).sources).toEqual([torch(1, 1), torch(2, 1)]);
  expect(put(3).ask({ ...seen, lightingRevision: 7 })).toMatchObject({ type: 'lighting', context: 'a', revision: 7, lighting: { sources: [{}, {}, torch(3, 1)] } });
  // Лампу унесли в занятую клетку — правки нет. Погасить можно только ту, что есть.
  expect(withLamp(lightingOf(seen), at(1, 1), torch(2, 1))).toBeUndefined();
  expect(withLamp(lightingOf(seen), at(9, 9), null)).toBeUndefined();
  expect(lampAt(withLamp(lightingOf(seen), at(1, 1), null)!, at(1, 1))).toBeUndefined();
});

it('метка: ставится, переезжает и снимается, на занятую клетку не ложится, а стол об этом скажет', () => {
  const mark = (x: number): MapMark => ({ ...at(x, 0), kind: 'trap', label: '', note: '', revealed: false });
  const seen = markStep('a', null, mark(2)).paint!(markStep('a', null, mark(1)).paint!(view()));
  expect(marksOf(seen)).toEqual([mark(1), mark(2)]);
  expect(markStep('a', at(1, 0), mark(2)).ask(seen)).toMatch(/уже есть метка/);
  expect(marksOf(markStep('a', at(1, 0), mark(5)).paint!(seen)).map(({ x }) => x).sort()).toEqual([2, 5]);
  expect(marksOf(markStep('a', at(1, 0), null).paint!(seen))).toEqual([mark(2)]);
});

it('заметка не трогает музыку и имя, музыка не трогает заметку', () => {
  const music = { videoId: 'dQw4w9WgXcQ', start: 0 }, now = view({ locations: [{ id: 'a', name: 'Склеп', music, note: 'Мост' }] });
  expect(aboutStep('a', { note: '' }).ask(now)).toEqual({ type: 'updateScene', id: 'a', name: 'Склеп', music, note: '' });
  expect(aboutStep('a', { music: null }).ask(now)).toEqual({ type: 'updateScene', id: 'a', name: 'Склеп', music: null });
});
