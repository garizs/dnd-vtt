import { expect, it } from 'vitest';
import { canPlace } from './footprint.ts';
import { groupCollision } from './groups.ts';
import type { Token } from './protocol.ts';
import { kindOf } from './scenes.ts';

const piece = (id: string, change: Partial<Token> = {}): Token =>
  ({ id, kind: 'mob', name: id, color: '#ff8869', portrait: null, x: 2, y: 2, ...change });

it('gives no cell to a hero who is not on the map yet', () => {
  const mob = piece('Волк'), hero = piece('Мира', { kind: 'hero' }), away: Token = { ...hero, away: true };
  expect(canPlace([mob, hero], mob)).toBe(false);
  expect(canPlace([mob, away], mob)).toBe(true);
  expect(canPlace([mob, away], away)).toBe(true);
  expect(groupCollision([mob, hero], new Set(), false)).toEqual({ x: 2, y: 2 });
  expect(groupCollision([mob, away], new Set(), false)).toBeUndefined();
  expect(groupCollision([mob, away], new Set([away.id]), true)).toBeUndefined();
});

it('tells kinds of mobs by the template, the SRD entry or the name without its number', () => {
  const first = '00000000-0000-4000-8000-000000000001', second = '00000000-0000-4000-8000-000000000002';
  const origin = (id: string, version = 0) => ({ origin: { id, version } });
  const wolf = (name: string, srd?: string): Token => piece(name, { stats: { ac: 13, note: '', creature: srd === undefined ? undefined : {
    srd, size: 'medium', type: 'зверь', initiative: 2, darkvision: 0, speeds: {}, attacks: [] } } });
  expect(kindOf(wolf('Волк 1'))).toBe(kindOf(wolf('Волк 2')));
  expect(kindOf(wolf('Волк'))).toBe(kindOf(wolf('Волк 12')));
  expect(kindOf(wolf('Волк 1'))).not.toBe(kindOf(wolf('Лютоволк 1')));
  expect(kindOf(wolf('Вожак', 'wolf'))).toBe(kindOf(wolf('Волк 2', 'wolf')));
  expect(kindOf(wolf('wolf'))).not.toBe(kindOf(wolf('Волк', 'wolf')));
  expect(kindOf({ ...wolf('Волк 1', 'wolf'), ...origin(first) })).not.toBe(kindOf({ ...wolf('Волк 2', 'wolf'), ...origin(second) }));
  expect(kindOf({ ...wolf('Клык'), ...origin(first) })).toBe(kindOf({ ...wolf('Волк 2'), ...origin(first, 7) }));
});
