import { expect, it } from 'vitest';
import type { View } from '@vtt/shared/table/protocol.ts';
import { cameraWhy, followCommand, myLook, onTv } from './show.ts';

const view = (more: Partial<View> = {}) => ({ tokens: [], activeId: 'a', locationId: 'a', cameraRevision: 3, locations: [{ id: 'a', name: 'Склеп' }], ...more }) as unknown as View;

it('gives the television everything the GM sees and nothing past the closest look', () => {
  const grid = { cols: 40, rows: 20 } as View['grid'], window = { width: 1920, height: 1080 };
  // The whole map is in sight.
  expect(myLook({ grid }, { left: 460, top: 290, cell: 25 }, window)).toEqual({ x: .5, y: .5, zoom: 1 });
  const near = myLook({ grid }, { left: 0, top: 0, cell: 96 }, window);
  expect(near).toMatchObject({ x: .25, y: 540 / 1920 });
  // 20 cells of the width of the window and 11.25 of its height: the height is what limits.
  expect(near.zoom).toBeCloseTo((1004 / 11.25) / 48);
  expect(myLook({ grid }, { left: 0, top: 0, cell: 4000 }, window).zoom).toBe(8);
});

it('says what is on the television and why its look is closed', () => {
  expect(onTv(view())).toBe('Карта «Склеп»');
  expect(onTv(view({ presentation: { image: 'i', caption: 'Письмо' }, paused: true }))).toBe('Картинка «Письмо»');
  expect(onTv(view({ curtain: true }))).toBe('Заставка');
  expect(cameraWhy(view())).toBeUndefined();
  expect(cameraWhy(view({ paused: true }))).toBe('Сначала верните карту');
  expect(cameraWhy(view({ locationId: 'b' }))).toBe('Игроки в другой сцене');
  const rest = { id: 'r', kind: 'short', phase: 'rest', heroes: [] } as unknown as View['rest'];
  expect(onTv(view({ rest }))).toBe('Отдых группы');
  expect(cameraWhy(view({ rest }))).toBe('Идёт отдых');
  expect(followCommand(view())).toMatchObject({ camera: { follow: true, zoom: 2 }, revision: 3 });
  expect(followCommand(view({ camera: { x: .5, y: .5, zoom: 2, follow: true } }))).toMatchObject({ camera: null });
});
