import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { MovementModeSelect } from './MovementModeSelect.tsx';
import { waysOf } from './movement-modes.ts';

const hero: Token = { name: 'Мира', kind: 'hero', id: 'hero', x: 0, y: 0, portrait: null, color: colors[0], movement: { speed: 30, spent: 0 } };
const scene = (actor: Token, turn: string | null): View =>
  ({ turn, tokens: [actor], map: null, initiativeRevision: 4, ...(turn && { initiative: { round: 1, revision: 4, order: [hero.id, 'other'] } }) });
const select = (turn: string | null, disabled = false) => renderToStaticMarkup(<MovementModeSelect actor={hero} view={scene(hero, turn)} send={() => {}} disabled={disabled} />);

it('leaves free movement available outside a fight and hides the speeds the figure has not got', () => {
  expect(waysOf(scene(hero, null), hero).map(way => way.label)).toEqual(['Ходьба · 30 фт', 'Плавание · 30 фт', 'Лазание · 30 фт']);
  expect(select(null)).not.toMatch(/<select [^>]*disabled/);
  // In a fight only in one's own turn, and not while the table is busy.
  expect(select('other')).toMatch(/<select [^>]*disabled/);
  expect(select(hero.id, true)).toMatch(/<select [^>]*disabled/);
});

it('takes the spent feet from every speed after a dash. PHB 2014 p. 190', () => {
  const flyer: Token = { ...hero, actions: { action: 'dash', bonus: false, reaction: false, revision: 2 },
    movement: { speed: 30, speeds: { fly: 60 }, spent: 35, mode: 'fly', byMode: { walk: 15, fly: 20 } } };
  expect(waysOf(scene(flyer, hero.id), flyer).map(way => way.label)).toEqual(expect.arrayContaining(['Ходьба · 25 фт', 'Полёт · 85 фт', 'Плавание ×2 · 25 фт']));
});
