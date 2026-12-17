import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { areaCells } from '@vtt/shared/table/areas.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type Area, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { areaTargets } from '../src/table/Areas.tsx';
import { Board } from '../src/table/Board.tsx';
import { targetDistance, visibleSpellTokens } from './spellTargets.ts';

vi.mock('../src/table/connection.ts', () => ({ mode: 'play' }));

const mira: Token = { id: 'm', name: 'Mira', x: 2, y: 4, kind: 'hero', color: colors[0], portrait: null };
const ally: Token = { ...mira, id: 'i', name: 'Ivar', y: 5 };
const foe: Token = { ...mira, id: 'w', name: 'Wolf', x: 3, y: 5, kind: 'mob' };
const hidden = { ...foe, id: 'h', name: 'Secret', hidden: true, y: 4 };
const view: View = { tokens: [mira, ally, foe, hidden], map: null, blank: true, turn: mira.id, self: mira.id };

it('keeps the selected marker on visible pieces only, including after partial fog on a large figure', () => {
  const large: Token = { ...foe, figure: { size: 'large', side: 'enemy', facing: 0 } };
  const fog = paintFog(fillFog(defaultGrid, true), defaultGrid, {
    kind: 'brush', points: [{ x: 4, y: 6 }], radius: 0,
  }, false);
  const scene = { ...view, tokens: [mira, ally, large, hidden] };
  const board = (v: View) => renderToStaticMarkup(<Board view={{ ...v, tokens: visibleSpellTokens(v) }}
    images={new Map()} getTargetState={t => t.id === large.id ? 'selected' : 'available'} />);
  expect(board(scene)).toContain('data-spell-target="selected"');
  expect(board(scene)).not.toContain(hidden.name);
  expect(board({ ...scene, fog })).not.toMatch(/Wolf|Secret|data-spell-target="selected"/);
});

it('keeps the badge and summary in sync as a cone passes an ally and an enemy', () => {
  const tokens = visibleSpellTokens(view);
  const hits = (angle: number) => {
    const preview: Area = { kind: 'cone', origin: { x: 2, y: 4 }, size: 15, width: 5, angle };
    const cells = areaCells(preview, defaultGrid);
    const placement = { preview, grid: defaultGrid, directed: true, cells, change() {} };
    const html = renderToStaticMarkup(<Board view={{ ...view, tokens }} placement={placement} images={new Map()} />);
    const ids = areaTargets(tokens, cells).map(t => t.id);
    expect(html).not.toContain(hidden.name);
    expect(html.match(/area-hit/g)).toHaveLength(ids.length);
    return ids;
  };
  expect(hits(35)).toEqual(['m', 'i', 'w']);
  expect(hits(15)).toEqual(['m', 'w']);
  expect(hits(90)).toEqual(['m', 'i']);
});

it('flags distance using the nearest occupied square and the table diagonal rule', () => {
  const actor = { ...mira, x: 6, y: 8 };
  const wide: Token = { ...foe, figure: { size: 'large', side: 'enemy', facing: 0 } };
  expect(targetDistance(actor, wide, 10)).toEqual({ feet: 10, distant: false });
  expect(targetDistance(actor, wide, 10, true)).toEqual({ feet: 15, distant: true });
  expect(targetDistance(actor, wide, 'touch').distant).toBe(true);
  expect(targetDistance(mira, mira, 'self').distant).toBe(false);
  expect(targetDistance(actor, wide, 'sight').distant).toBe(false);
});
