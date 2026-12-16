import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { colors, type Area, type Token } from '@vtt/shared/table/protocol.ts';
import { areaCells } from '@vtt/shared/table/areas.ts';
import { areaTargets } from './Areas.tsx';
import { SpellDistance } from './SpellDistance.tsx';

const actor: Token = { id: 'caster', name: 'Лия', x: 0, y: 0, portrait: null, kind: 'hero', color: colors[0] };
const target: Token = { ...actor, id: 'target', name: 'Цель', x: 2, y: 2 };

// PHB 2014 pp. 192, 202. DMG 2014 pp. 250–252. A range hint is advisory.
it('warns only beyond the stated range using the configured diagonal rule', () => {
  const draw = (alternating: boolean) => renderToStaticMarkup(
    <SpellDistance actor={actor} targets={[target]} range={10} alternating={alternating} />);
  expect(draw(false)).not.toContain('distance-warning');
  expect(draw(true)).toContain('Дальше на 5 фт');
  expect(draw(true)).not.toContain('button');
  expect(renderToStaticMarkup(<SpellDistance actor={actor} targets={[target]} range="touch" />)).toContain('Проверьте досягаемость');
});

it('uses the origin, not the farthest target, for the spell range', () => {
  const html = renderToStaticMarkup(<SpellDistance actor={actor} targets={[target]} range="self" origin={{ x: 1, y: 1 }} />);
  expect(html).toContain('0 фт');
  expect(html).not.toContain('distance-warning');
  expect(html).not.toContain(target.name);
});

// PHB 2014 pp. 192, 195, 202. Five feet is the table's advisory touch
// threshold, not a hard limit on a creature's actual reach.
it('warns for touch only past 5 feet and for self only past the caster’s occupied space', () => {
  const touch = (x: number) => renderToStaticMarkup(
    <SpellDistance actor={actor} targets={[{ ...target, x, y: 0 }]} range="touch" />);
  expect(touch(1)).toContain('5 фт');
  expect(touch(1)).not.toContain('distance-warning');
  expect(touch(2)).toContain('Проверьте досягаемость');
  const self = (x: number) => renderToStaticMarkup(
    <SpellDistance actor={actor} origin={{ x, y: 1 }} targets={[]} range="self" />);
  expect(self(1)).not.toContain('distance-warning');
  expect(self(2)).toContain('Проверьте точку отсчёта');
});

it('counts the far corner of a large figure in a cone once even when its anchor is outside', () => {
  const cone: Area = { kind: 'cone', origin: { x: 4, y: 4 }, size: 15, width: 5, angle: 0 };
  const large: Token = { ...target, x: 3, y: 3, figure: { size: 'large', side: 'enemy', facing: 0 } };
  const cells = areaCells(cone);
  expect(cells.some(c => c.x === 3 && c.y === 3)).toBe(false);
  expect(areaTargets([actor, large], cells)).toEqual([large]);
});
