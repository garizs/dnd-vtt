import { creature, creatures } from '@garizs/dnd-core/data/creatures';
import { blankMob, recipeOf, type MobRecipe } from '@garizs/dnd-core/mob';
import { addSpell, editAct } from '@garizs/dnd-core/mob-acts';
import { spells } from '@garizs/dnd-core/mob-spells';
import type { ActChange } from '@garizs/dnd-ui/table/MobBuilder';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { OwnMobItem } from '@vtt/shared/table/library.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { GmUi } from '../table/Ui.tsx';
import { actArts, draftOf, editOf, termsFor, trayOf } from './act-draft.ts';
import { ownCard } from './book-card.ts';
import { MobActs } from './MobActs.tsx';
import { spellsBy } from './SpellPicker.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const press = (recipe: MobRecipe, id: string, ...changes: ActChange[]) => changes.reduce((now, change) => editAct(now, id, editOf(change, draftOf(now, id)!)), recipe);
const own = (recipe: MobRecipe): OwnMobItem => ({ id: 'm', kind: 'mob', name: 'Моб', color: colors[1], note: '', image: null, speed: 30, reach: 5, hp: 11, ac: 13, updatedAt: 1, usedAt: null, recipe });
const shown = (recipe: MobRecipe) => renderToStaticMarkup(<GmUi><MobActs mob={own(recipe)} onEdit={() => {}} /></GmUi>);

it('кнопки редактора собирают кинжал с двумя типами урона, карточка показывает обе части', () => {
  const start = blankMob(), id = start.acts[0]!.act.id, [part] = draftOf(start, id)!.parts;
  const dagger = press(start, id, { name: 'Кинжал' }, { check: { own: 'dex' } }, { parts: [{ ...part!, d: 4, type: 'piercing' }] },
    { parts: [{ ...part!, d: 4, type: 'piercing' }, { id: 'part-2', n: 3, d: 6, plus: 0, mod: false, type: 'necrotic' }] });
  const row = ownCard(own(dagger)).acts.find(act => act.id === id)!;
  expect(row).toMatchObject({ title: 'Кинжал', effects: [{ kind: 'damage', formula: '1к4', type: 'piercing' }, { kind: 'damage', formula: '3к6', type: 'necrotic' }] });
  expect(draftOf(dagger, id)).toMatchObject({ mean: '≈ 13', rest: [], check: { kind: 'attack', own: 'dex' } });
  expect(shown(dagger)).toContain('data-part="trial"');
});

it('то же самое, нажатое на любом книжном действии, ничего в нём не меняет', () => {
  for (const { id: mob } of Object.values(creatures)) {
    const recipe = recipeOf(creature(mob)!);
    expect(trayOf(recipe)).toHaveLength(recipe.acts.length);
    for (const { act: { id } } of recipe.acts) {
      const { parts, status, limit, name } = draftOf(recipe, id)!;
      expect(press(recipe, id, { parts }, { limit }, { name }, ...(status ? [{ status }] : [])), mob + ' ' + id).toEqual(recipe);
    }
  }
}, 60_000);

it('половины при успехе нет там, где нечего делить', () => {
  const start = blankMob(), id = start.acts[0]!.act.id, blow = press(start, id, { check: { kind: 'save' } }, { check: { half: true } });
  const words = (recipe: MobRecipe) => JSON.stringify(ownCard(own(recipe)).acts.find(act => act.id === id));
  expect(words(blow)).toContain('½ при успехе');
  expect(words(press(blow, id, { parts: [] }, { status: { id: 'prone', term: 'stay' } }))).not.toContain('½');
});

it('своя сложность последствия держится и возвращается', () => {
  const start = blankMob(), id = start.acts[0]!.act.id, sick = press(start, id, { status: { id: 'poisoned', resist: null, term: 'turn' } }, { status: { id: 'poisoned', resist: 'con', term: 'turn' } });
  expect(draftOf(sick, id)!.status).toMatchObject({ resist: 'con', own: 'con', dc: { value: 10 } });
  const hard = press(sick, id, { statusNumber: 17 });
  expect(draftOf(hard, id)!.status).toMatchObject({ dc: { value: 17, rule: 10 } });
  expect(draftOf(press(hard, id, { statusNumber: null }), id)!.status!.dc).toEqual({ value: 10, min: 0, max: 9999 });
  expect(termsFor(draftOf(press(start, id, { check: { kind: 'auto' } }), id)!).map(term => term.id)).not.toContain('save');
});

it('чего не выразить, видно строкой, и её можно убрать', () => {
  const recipe = recipeOf(creature('aboleth')!), id = recipe.acts.find(({ act }) => draftOf(recipe, act.id)!.rest!.length)!.act.id, { rest } = draftOf(recipe, id)!;
  expect(draftOf(press(recipe, id, { drop: rest![0]!.id }), id)!.rest).toHaveLength(rest!.length - 1);
});

it('заклинания: поиск по обоим именам и кругу, ячейки и характеристика видны под панелью', () => {
  const all = Object.values(spells);
  expect(all).toHaveLength(477);
  expect(spellsBy(all, 'огненный шар', null).map(({ id }) => id)).toContain('fireball');
  expect(spellsBy(all, 'fireball', 3)).toHaveLength(1);
  expect([spellsBy(all, 'fireball', 2), spellsBy(all, 'нет такого', null)]).toEqual([[], []]);
  const { recipe, id } = addSpell(blankMob(), spells.fireball!, { kind: 'slot', count: 3 });
  expect(draftOf(recipe, id)).toMatchObject({ circle: 3, limit: { kind: 'slot', count: 3 } });
  expect(shown(recipe)).toContain('data-part="magic"');
  expect(shown(blankMob())).not.toContain('data-part="magic"');
});

it('у каждого рисунка действия есть картинка и своё имя', () => {
  expect(actArts.length).toBeGreaterThan(30);
  expect(new Set(actArts.map(({ name }) => name)).size).toBe(actArts.length);
});
