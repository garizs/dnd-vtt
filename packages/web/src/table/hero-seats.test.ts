import { afterEach, expect, it, vi } from 'vitest';
import { forgetKey, heroSeats, sitDown, standUp } from './hero-seats.ts';

afterEach(() => vi.unstubAllGlobals());

it('forgets only the table the player has left himself', () => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (n: string) => kept.get(n) ?? null, setItem: (n: string, v: string) => kept.set(n, v) });
  const row = (seat: string, key: string, hero: string) => ({ seat, key: key.repeat(48), hero });
  const mira1 = row('mira', 'a', 'first'), old = row('ivar', 'b', 'second'), ivar2 = row('ivar', 'c', 'second'), ivar1 = row('ivar', 'd', 'third');
  for (const seat of [mira1, ivar1, old, ivar2, mira1, ivar2]) sitDown(seat);
  expect(heroSeats()).toEqual([ivar2, mira1, old, ivar1]);
  // Both keys of Ivar are of the campaign he has got up from.
  standUp('ivar');
  expect(heroSeats()).toEqual([mira1, ivar1]);
  forgetKey(mira1.key);
  expect(heroSeats()).toEqual([ivar1]);
  kept.set('sheet.heroes.v1', '{"damaged"');
  expect(heroSeats()).toEqual([]);
});
