import { expect, it } from 'vitest';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { besides, bridged } from './useAimRoom.ts';

it('между хитами и очередью узкого телефона фигуре не место, на широком место есть', () => {
  const strip = (from: number) => [{ x: 8, y: 8, width: 90, height: 46 }, { x: from, y: 8, width: 330, height: 46 }, { x: 8, y: 188, width: 356, height: 122 }];
  expect(bridged(strip(150), 320).slice(3)).toEqual([{ x: 98, y: 0, width: 52, height: 54 }]);
  expect(bridged(strip(300), 390)).toHaveLength(3);
});

it('рядом с героем — враги вплотную, большие тоже; свои, дальние и павшие не в счёт', () => {
  const one = (id: string, x: number, y: number, more: object = {}) => ({ id, kind: 'mob', x, y, ...more }) as unknown as Token, me = one('me', 4, 4, { kind: 'hero' });
  const near = besides(me, [me, one('orc', 5, 5), one('ogre', 2, 3, { figure: { size: 'large', side: 'enemy', facing: 0 } }), one('far', 6, 4), one('friend', 3, 4, { kind: 'hero' }), one('dead', 4, 3, { defeated: true })]);
  expect(near.map(t => t.id)).toEqual(['orc', 'ogre']);
});
