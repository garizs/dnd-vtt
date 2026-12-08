import { expect, it } from 'vitest';
import { modeFromPath } from './mode.ts';

it('maps paths to modes', () => {
  expect(modeFromPath('/gm')).toBe('gm');
  expect(modeFromPath('/play/')).toBe('play');
  expect(modeFromPath('/j/4821')).toBe('play');
  expect(modeFromPath('/display')).toBe('display');
  expect(modeFromPath('/')).toBe('home');
});
