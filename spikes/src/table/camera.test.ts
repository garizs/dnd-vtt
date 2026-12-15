import { expect, it } from 'vitest';
import { fullMap, maxZoom, panCamera, zoomCamera } from './camera.ts';

const frame = { width: 800, height: 600 };
const large = { width: 1600, height: 1200 };
const close = { x: 0.5, y: 0.5, zoom: 2 };

it('keeps the cell under the pointer in place when zooming both ways', () => {
  const zoomed = zoomCamera(fullMap, frame, frame, 2, 200, -150);
  expect(zoomed).toEqual({ x: 0.625, y: 0.375, zoom: 2 });
  expect(zoomCamera(zoomed, frame, large, 0.5, 200, -150)).toEqual(fullMap);
  expect(zoomCamera(zoomed, frame, large, 2, -100, 150)).toEqual({ x: 0.59375, y: 0.4375, zoom: 4 });
});

it('limits zoom to the fitted map and the maximum magnification', () => {
  expect(zoomCamera(close, frame, large, 0.1, 400, 300)).toEqual(fullMap);
  expect(zoomCamera(close, frame, large, 20)).toEqual({ ...close, zoom: maxZoom });
});

it('drags the board with the pointer and stops on all four edges', () => {
  expect(panCamera(close, frame, large, 100, -150)).toEqual({ ...close, x: 0.4375, y: 0.625 });
  expect(panCamera(close, frame, large, 9000, 9000)).toEqual({ ...close, x: 0.25, y: 0.25 });
  expect(panCamera(close, frame, large, -9000, -9000)).toEqual({ ...close, x: 0.75, y: 0.75 });
});

it('centres a letterboxed axis and clamps to the receiving screen without changing the sent view', () => {
  const sent = { x: 0.25, y: 0.75, zoom: 2 };
  const wide = { width: 2400, height: 600 };
  const tall = { width: 800, height: 1800 };
  expect(panCamera(sent, wide, large)).toEqual({ ...sent, x: 0.5 });
  expect(panCamera(sent, tall, large)).toEqual({ ...sent, y: 0.5 });
  expect(panCamera(sent, frame, large)).toEqual({ x: 0.25, y: 0.75, zoom: 2 });
});
