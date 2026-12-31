import { expect, it } from 'vitest';
import { modeFromPath, standOf } from './mode.ts';

it('maps paths to modes', () => {
  expect(modeFromPath('/gm')).toBe('gm');
  expect(modeFromPath('/play/')).toBe('play');
  expect(modeFromPath('/j/4821')).toBe('play');
  expect(modeFromPath('/display')).toBe('display');
  expect(modeFromPath('/')).toBe('home');
});

it('«Испытать» — то же окно ГМа за другим столом', () => {
  expect([standOf('/trial/gm'), modeFromPath('/trial/gm')]).toEqual(['/trial', 'gm']);
  expect([standOf('/gm'), standOf('/trials'), standOf('/')]).toEqual(['', '', '']);
});
