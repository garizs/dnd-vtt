import { afterEach, expect, it, vi } from 'vitest';
import type { Character } from '@sheet/rules/character';
import { flushReceipt, lastReceipt, needsResourceChoice, rememberReceipt } from './checkpoint.ts';

// The VTT checkout can run without a sibling sheet or a generated spell catalog.
vi.mock('@sheet/table/profile', () => ({ heroProfile: vi.fn() }));
vi.mock('@sheet/state/store', () => ({
  sameTableResources: (a: Character, b: Character) =>
    a.hp.current === b.hp.current && a.slotsUsed[0] === b.slotsUsed[0],
}));

function hero(id: string, hp: number, updatedAt = 1, used = 0): Character {
  return { id, hp: { current: hp }, slotsUsed: [used], updatedAt } as Character;
}

afterEach(() => vi.unstubAllGlobals());

it('compares the first approval with the exact submission, even for two edits in one millisecond', () => {
  const sent = hero('first', 17);
  const healed = hero('first', 18);
  const spent = hero('first', 17, 2, 1);
  expect(needsResourceChoice(healed, sent, undefined, sent)).toBe(true);
  expect(needsResourceChoice(spent, sent, undefined, sent)).toBe(true);
  expect(needsResourceChoice(healed, healed, undefined, sent)).toBe(false);
  // A first approval or transfer can carry newer values if no local resource changed.
  expect(needsResourceChoice(sent, healed, undefined, sent)).toBe(false);
  expect(needsResourceChoice({ ...sent, notes: 'private', updatedAt: 2 }, healed, undefined, sent)).toBe(false);
  expect(needsResourceChoice(sent, healed, undefined, hero('another', 17))).toBe(true);
});

it('keeps a disputed first approval on reload and re-entry until acceptance, then follows the table', () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  const local = hero('rejoin', 18, 2);
  const table = hero('rejoin', 17);
  expect(needsResourceChoice(local, table, undefined, table)).toBe(true);
  // Cold login and "keep mine" both lose the transient submission.
  expect(needsResourceChoice(local, table, lastReceipt(local.id, 'seat', 'build'))).toBe(true);
  const accepted = hero(local.id, 17, 3);
  rememberReceipt(accepted, 'seat', 'build', 'build', false);
  const receipt = lastReceipt(local.id, 'seat', 'build');
  expect(needsResourceChoice(accepted, hero(local.id, 15), receipt)).toBe(false);
  expect(needsResourceChoice(hero(local.id, 19, 4), table, receipt)).toBe(true);
  expect(needsResourceChoice(accepted, hero(local.id, 15), lastReceipt(local.id, 'other', 'build'))).toBe(true);
});

it('tracks a confirmed change to the build only on the same handoff and guards newer local edits', () => {
  const accepted = { ...hero('evening', 17, 3), transferId: 'evening-one' };
  rememberReceipt(accepted, 'seat', 'before', 'before', false);
  const previous = { previous: 'before', transferId: accepted.transferId };
  const receipt = lastReceipt(accepted.id, 'seat', 'after', previous);
  expect(receipt).toBeDefined();
  const changed = hero(accepted.id, 12);
  expect(needsResourceChoice(accepted, changed, receipt)).toBe(false);
  expect(needsResourceChoice({ ...accepted, updatedAt: 4 }, changed, receipt)).toBe(true);
  expect(lastReceipt(accepted.id, 'seat', 'after', { ...previous, previous: 'unknown' })).toBeUndefined();
  expect(lastReceipt(accepted.id, 'seat', 'before', { ...previous, transferId: 'evening-two' })).toBeUndefined();
  expect(lastReceipt(accepted.id, 'seat', 'before')).toBeUndefined();
});

it('retries the accepted receipt only after the same hero version was saved', async () => {
  const storage = new Map<string, string>();
  const setItem = vi.fn((key: string, value: string) => storage.set(key, value));
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key), setItem });
  const accepted = hero('retry', 17, 3);
  rememberReceipt(accepted, 'seat', 'table', 'local', false);
  flushReceipt(hero(accepted.id, 18, 4));
  flushReceipt(hero(accepted.id, 18, 3)); // unrelated edit with the same timestamp
  expect(setItem).not.toHaveBeenCalled();
  setItem.mockImplementationOnce(() => { throw new Error('quota'); });
  flushReceipt(accepted);
  expect(storage.size).toBe(0);
  expect(lastReceipt(accepted.id, 'seat', 'table')?.updatedAt).toBe(3);
  flushReceipt(accepted);
  flushReceipt(accepted);
  expect(setItem).toHaveBeenCalledTimes(2);
  vi.resetModules();
  const cold = await import('./checkpoint.ts');
  const receipt = cold.lastReceipt(accepted.id, 'seat', 'table');
  expect(receipt).toEqual({ self: 'seat', table: 'table', local: 'local', updatedAt: 3 });
  expect(cold.needsResourceChoice(accepted, hero(accepted.id, 12), receipt)).toBe(false);
});
