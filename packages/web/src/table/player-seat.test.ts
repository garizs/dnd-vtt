import { afterEach, expect, it, vi } from 'vitest';
import { loadPlayerSeat, playerSeatKey, savePlayerSeat } from './player-seat.ts';

afterEach(() => vi.unstubAllGlobals());

function unavailableDatabase() {
  const data = new Map<string, string>();
  const persist = vi.fn(async () => { throw new Error('Denied'); });
  vi.stubGlobal('navigator', { storage: { persist } });
  vi.stubGlobal('indexedDB', { open: () => { throw new Error('Storage blocked'); } });
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => data.get(name) ?? null,
    setItem: (name: string, value: string) => data.set(name, value),
    removeItem: (name: string) => data.delete(name),
  });
  return { data, persist };
}

it('preserves existing seat names without crossing characters, addresses or modes', async () => {
  const { data, persist } = unavailableDatabase();
  const endpoint = 'http://192.168.1.12:8080';
  const first = playerSeatKey('hero', endpoint);
  const other = playerSeatKey('other', endpoint);
  data.set('sheet.remote.v1.http%3A%2F%2F192.168.1.12%3A8080.hero', 'a'.repeat(48));
  expect(await loadPlayerSeat(first)).toBe('a'.repeat(48));
  expect(persist).toHaveBeenCalledOnce();
  expect(await loadPlayerSeat(other)).toBe('');
  expect(await loadPlayerSeat(playerSeatKey('hero', endpoint + '1'))).toBe('');
  expect(await loadPlayerSeat(playerSeatKey('hero'))).toBe('');
  expect(await loadPlayerSeat(playerSeatKey())).toBe('');
  await savePlayerSeat(other, 'b'.repeat(48));
  await savePlayerSeat(first, '');
  expect(data.get(first)).toBe('');
  expect(data.get(other)).toBe('b'.repeat(48));
  expect(await loadPlayerSeat(first)).toBe('');
  expect(playerSeatKey('hero')).toBe('sheet.seat.v1.hero');
  expect(playerSeatKey()).toBe('rehearsal.play');
});

it('keeps revocation ahead of an older fallback when a browser blocks an upgrade', async () => {
  const { data } = unavailableDatabase();
  vi.stubGlobal('indexedDB', { open: () => {
    const request = { onblocked: () => {} };
    queueMicrotask(() => request.onblocked());
    return request;
  } });
  const name = playerSeatKey();
  const saved = savePlayerSeat(name, 'c'.repeat(48));
  expect(data.get(name)).toBe('c'.repeat(48));
  const revoked = savePlayerSeat(name, '');
  await Promise.all([saved, revoked]);
  expect(data.get(name)).toBe('');
});

it('permits guest mode when both stores are unavailable and ignores malformed tokens', async () => {
  const { data } = unavailableDatabase();
  const name = playerSeatKey('hero');
  data.set(name, 'damaged');
  expect(await loadPlayerSeat(name)).toBe('');
  vi.stubGlobal('localStorage', undefined);
  await savePlayerSeat(name, 'd'.repeat(48));
  expect(await loadPlayerSeat(name)).toBe('');
});
