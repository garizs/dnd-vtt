import { afterEach, expect, it, vi } from 'vitest';
import type { View } from '@vtt/shared/table/protocol.ts';
import { getTile } from './connection.ts';
import { clearPreload, preloadedTile, preloadScene } from './scene-preload.ts';

vi.mock('./connection.ts', () => ({ getTile: vi.fn() }));
const overview = { level: 3, col: 0, row: 0 };
const detail = { level: 2, col: 1, row: 0 };
const plan = { id: 'preload-mask', art: 'gm-art', tiles: [overview, detail] };
const location = { name: 'Крепость', music: null, id: 'map', preload: plan };
const view: View = {
  campaign: { id: 'game', name: 'Игра', rules: '', version: 0 }, locationId: location.id,
  art: { id: plan.art }, locations: [location], tokens: [], turn: null, map: null,
};
const preview = new Blob(['overview']);
const fine = new Blob(['detail']);

afterEach(() => {
  clearPreload();
  vi.mocked(getTile).mockReset();
  vi.useRealTimers();
});

it('reports serial progress and serves exact tiles or the overview exclusively to the matching GM view', async () => {
  const report = vi.fn();
  vi.mocked(getTile).mockResolvedValueOnce(preview).mockResolvedValueOnce(fine);
  const task = preloadScene('game', plan, report);
  expect(getTile).toHaveBeenCalledOnce();
  expect(getTile).toHaveBeenCalledWith(expect.objectContaining({ art: { id: plan.id } }), 3, 0, 0, expect.any(AbortSignal));
  await task;
  expect(report.mock.calls.map(([status]) => status.done)).toEqual([0, 1, 2]);
  expect(preloadedTile(view)).toBe(preview);
  expect(preloadedTile(view, detail)).toBe(fine);
  expect(preloadedTile(view, { ...detail, row: 1 })).toBeUndefined();
  for (const changed of [
    { campaign: undefined }, { locations: undefined }, { campaign: { ...view.campaign!, id: 'another' } },
    { locationId: 'copy' }, { art: { id: 'public' } }, { locations: [{ ...location, preload: { ...plan, id: 'new-fog' } }] },
  ]) expect(preloadedTile({ ...view, ...changed })).toBeUndefined();
  clearPreload();
  expect(preloadedTile(view)).toBeUndefined();
});

it('aborts a replaced job, ignores a late completion and never starts the next tile on cancel', async () => {
  const report = vi.fn();
  let first!: (value: Blob) => void, second!: (value: Blob) => void;
  vi.mocked(getTile)
    .mockReturnValueOnce(new Promise(resolve => { first = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { second = resolve; }));
  const old = preloadScene('old', plan, report);
  const next = preloadScene('game', plan, report);
  expect(vi.mocked(getTile).mock.calls[0]![4].aborted).toBe(true);
  first(preview);
  await old;
  clearPreload();
  expect(vi.mocked(getTile).mock.calls[1]![4].aborted).toBe(true);
  second(fine);
  await next;
  expect(getTile).toHaveBeenCalledTimes(2);
  expect(report.mock.calls.map(([s]) => s.done)).toEqual([0, 0]);
  expect(preloadedTile(view)).toBeUndefined();
});

it('bounds memory, tile count and wait time, clears partial artwork and permits retry', async () => {
  const report = vi.fn();
  await preloadScene('game', { ...plan, tiles: Array(6).fill(overview) }, report);
  expect(getTile).not.toHaveBeenCalled();
  vi.mocked(getTile).mockResolvedValueOnce(preview).mockResolvedValueOnce(new Blob([new Uint8Array(12 * 1024 * 1024)]));
  await preloadScene('game', plan, report);
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ failed: true, done: 1 }));
  expect(preloadedTile(view)).toBeUndefined();
  vi.useFakeTimers();
  vi.mocked(getTile).mockImplementationOnce((_, _l, _c, _r, signal) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(Error()))));
  const pending = preloadScene('game', plan, report);
  await vi.advanceTimersByTimeAsync(90_000);
  await pending;
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ failed: true, done: 0 }));
  vi.mocked(getTile).mockResolvedValueOnce(preview).mockResolvedValueOnce(fine);
  await preloadScene('game', plan, report);
  expect(preloadedTile(view, detail)).toBe(fine);
});
