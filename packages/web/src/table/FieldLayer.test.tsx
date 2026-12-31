import { damageColor } from '@garizs/dnd-ui/damage';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { PlaceView } from '@vtt/shared/table/field.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { placesOf } from './battle-model.ts';
import { FieldLayer } from './FieldLayer.tsx';
import { TableUi } from './Ui.tsx';

vi.mock('./connection.ts', () => ({ mode: 'play', confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const hero = (more: Partial<Token> = {}): Token => ({ id: 'hero', name: 'Мира', kind: 'hero', portrait: null, color: colors[1], x: 4, y: 2, ...more });
const cells = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }];
const lava: PlaceView = { uid: 'lava', kind: 'zone', name: 'Лава', art: 'damage:fire', at: cells[0]!, cells, hurts: true, height: 0 };
const weapon: PlaceView = { uid: 'weapon', kind: 'thing', name: 'Божественное оружие', art: 'spell:spiritual-weapon', at: { x: 4, y: 2 }, cells: [{ x: 4, y: 2 }], width: 1, from: 'hero' };
const guard: PlaceView = { ...weapon, uid: 'guard', name: 'Страж веры', at: { x: 6, y: 2 }, cells: [{ x: 6, y: 2 }, { x: 7, y: 2 }, { x: 6, y: 3 }, { x: 7, y: 3 }], width: 2, from: undefined };
const view = (field: PlaceView[], more: Partial<View> = {}): View => ({ tokens: [hero()], map: null, turn: null, field, ...more });

it('gives a zone the colour of its damage and a thing the colour of its owner', () => {
  const { patches, things } = placesOf(view([lava, weapon, guard, { ...lava, uid: 'smoke', name: 'Дым', art: 'spell:fog-cloud', heavy: true }]), 'smoke');
  expect(patches[0]).toMatchObject({ id: 'lava', name: 'Лава', color: damageColor('fire'), cells });
  expect(patches[0]).not.toHaveProperty('picked');
  expect(patches[1]).toMatchObject({ heavy: true, picked: true });
  expect(patches[1]).not.toHaveProperty('color');
  // The same cells, but both drawings are seen.
  expect([patches[0]!.spot, patches[1]!.spot]).toEqual([{ x: 2, y: 1 }, { x: 1, y: 1 }]);
  expect(things).toEqual([{ id: 'weapon', name: weapon.name, art: weapon.art, at: weapon.at, color: colors[1], shared: true },
    { id: 'guard', name: 'Страж веры', art: weapon.art, at: guard.at, color: 'var(--ui-side-neutral)', width: 2 }]);
  // The dead take no room.
  expect(placesOf(view([weapon], { tokens: [hero({ defeated: true })] })).things[0]).not.toHaveProperty('shared');
});

it('shows a player the place and nothing of what only the GM knows', () => {
  const show = (field: PlaceView[], onRemove?: () => void) => renderToStaticMarkup(<TableUi><FieldLayer view={view(field)} onRemove={onRemove} /></TableUi>);
  const player = show([lava, weapon]);
  for (const part of ['data-patch="lava"', 'data-thing="weapon"', 'aria-label="Лава"']) expect(player).toContain(part);
  for (const part of ['Скрыто', '<button', 'Сл ']) expect(player).not.toContain(part);
  const gm = show([{ ...lava, secret: true, dc: 12, note: 'Сл 12' }, weapon], () => {});
  for (const part of ['Лава, Скрыто от игроков', 'data-secret', 'aria-label="Убрать: Божественное оружие"']) expect(gm).toContain(part);
  // One hero has stepped into it, the others know nothing.
  const [some, everybody] = [['hero'], ['hero', 'late']].map(known => renderToStaticMarkup(<TableUi><FieldLayer view={view([{ ...lava, secret: true, known }], { tokens: [hero(), hero({ id: 'late', name: 'Ива' })] })} onRemove={() => {}} /></TableUi>));
  expect(some).toContain(`Лава, Скрыто от игроков, кроме: ${hero().name}`);
  expect(everybody).toContain('Лава, Герои знают');
  expect(show([])).not.toContain('ui-patch');
});

