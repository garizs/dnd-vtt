import { expect, it } from 'vitest';
import { holdPlan, refusal, wentDark } from './awake.ts';

const phone = { options: { wake: true }, fight: true, visible: true, native: false, touched: true, failed: false };

it.each([
  ['a fight at a plain address, already touched', {}, 'video'],
  ['the same before the first touch', { touched: false }, 'touch'],
  ['the video was refused', { failed: true }, 'off'],
  ['the video was refused before a touch', { failed: true, touched: false }, 'off'],
  ['no fight, no lock of the browser', { fight: false }, 'off'],
  ['a fight at a protected address needs no touch', { native: true, touched: false }, 'native'],
  ['no fight at a protected address', { native: true, fight: false }, 'native'],
  ['the page is away', { visible: false }, 'off'],
  ['the page is away at a protected address', { native: true, visible: false }, 'off'],
  ['switched off by the player', { options: { wake: false } }, 'off'],
  ['switched off at a protected address', { native: true, options: { wake: false } }, 'off'],
] as const)('%s', (_, change, plan) => {
  expect(holdPlan({ ...phone, ...change })).toBe(plan);
});

it.each([
  [{ plan: 'video', refused: false, still: 15_000 }, true],
  [{ plan: 'video', refused: false, still: 14_999 }, false],
  [{ plan: 'touch', refused: false, still: 60_000 }, false],
  [{ plan: 'off', refused: false, still: 60_000 }, false],
  [{ plan: 'native', refused: false, still: 60_000 }, false],
  [{ plan: 'native', refused: true, still: 60_000 }, true],
] as const)('tells a dark screen from a page the player has left, %o', (away, dark) => {
  expect(wentDark(away)).toBe(dark);
});

it('gives up only when a tap or the source itself is refused', () => {
  expect(refusal('NotAllowedError', false)).toBe('touch');
  expect(refusal('NotAllowedError', true)).toBe('failed');
  expect(refusal('NotSupportedError', false)).toBe('failed');
  expect(refusal('AbortError', true)).toBe('stopped');
});
