import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadTile } from './tile-load.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('bounds a stalled tile request and discards a late response after the replacement', async () => {
  const network = new EventTarget();
  let finish!: (blob: Blob) => void;
  const old = new Promise<Blob>(resolve => { finish = resolve; });
  const current = new Blob(['current']);
  const request = vi.fn<(signal: AbortSignal) => Promise<Blob>>()
    .mockReturnValueOnce(old).mockResolvedValueOnce(current);
  const ready = vi.fn();
  const cancel = loadTile(network, request, ready);
  await vi.advanceTimersByTimeAsync(12_000);
  expect(request.mock.calls[0]![0].aborted).toBe(true);
  expect(ready).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(ready).toHaveBeenCalledWith(current);
  finish(new Blob(['obsolete']));
  network.dispatchEvent(new Event('online'));
  await vi.runAllTimersAsync();
  expect(ready).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(2);
  cancel();
});

it('retries on network recovery and removes the listener and timer on cancellation', async () => {
  const network = new EventTarget();
  const request = vi.fn().mockRejectedValue(Error('offline'));
  const cancel = loadTile(network, request, vi.fn());
  await vi.advanceTimersByTimeAsync(0);
  network.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(2);
  cancel();
  network.dispatchEvent(new Event('online'));
  expect(vi.getTimerCount()).toBe(0);
  expect(request).toHaveBeenCalledTimes(2);
});

it('does not retry a hidden tile or paint after the projection is removed', async () => {
  const network = new EventTarget();
  const ready = vi.fn();
  const hidden = vi.fn().mockResolvedValue(undefined);
  const stop = loadTile(network, hidden, ready);
  await vi.advanceTimersByTimeAsync(0);
  network.dispatchEvent(new Event('online'));
  expect(hidden).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  stop();
  const pending = vi.fn((_signal: AbortSignal) => Promise.resolve(new Blob()));
  const cancel = loadTile(network, pending, ready);
  cancel();
  expect(pending.mock.calls[0]![0].aborted).toBe(true);
  await vi.runAllTimersAsync();
  expect(ready).not.toHaveBeenCalled();
});
