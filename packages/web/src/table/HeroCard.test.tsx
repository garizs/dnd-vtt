import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { HeroCard } from './HeroCard.tsx';

const token: Token = {
  name: 'Mira', kind: 'hero', id: 'h', x: 1, y: 1, color: colors[0], portrait: null,
  figure: { size: 'large', facing: 0, side: 'party' },
};
function render(overlay: Partial<View>) {
  const view: View = { activeId: 'a', locationId: 'a', tokens: [token], map: null, turn: null, ...overlay };
  return renderToStaticMarkup(<HeroCard token={token} view={view} />);
}

it('shows confirmed values and distinguishes the managed figure from the size in the sheet', () => {
  const card = { ac: 17, initiative: -1, level: 8 };
  expect(render({})).toBe('');
  const old = render({ heroCards: { h: card } });
  expect(old).toContain('КД</dt><dd>17');
  expect(old).toContain('Инициатива</dt><dd>-1');
  expect(old).not.toMatch(/Восприятие|зрение|Размер/);
  const current = render({ heroCards: { h: { ...card, size: 'small', darkvision: 75, passivePerception: 0 } } });
  expect(current).toContain('Пассивное Восприятие</dt><dd>0');
  expect(current).toContain('Тёмное зрение</dt><dd>75 фт');
  expect(current).toContain('Размер в листе</dt><dd>Маленький');
  expect(current).toContain('На карте</dt><dd>Большой');
});

it('warns about a connected quick hero even if only the far corner is in fog', () => {
  const all = fillFog(defaultGrid, true);
  const fog = paintFog(all, defaultGrid, { kind: 'brush', points: [{ x: 2, y: 2 }], radius: 0 }, false);
  const current = { fog, online: [token.id] };
  expect(render(current)).toContain('Герой под туманом');
  expect(render({ ...current, fog: all })).toBe('');
  expect(render({ ...current, online: [] })).toBe('');
  expect(render({ ...current, locationId: 'draft' })).toBe('');
});
