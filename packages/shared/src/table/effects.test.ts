import { condition } from '@garizs/dnd-core/active';
import { conditions } from '@garizs/dnd-core/data/states';
import { fromFlags } from '@garizs/dnd-core/legacy';
import type { ActiveEffect, Condition } from '@garizs/dnd-core/mechanic';
import { expect, it } from 'vitest';
import { actionsOf } from './actions.ts';
import { conditionsOf, effectsOf, fallen, fearSources, isProne, marked, statesOf, type Flags } from './effects.ts';
import { fearLimit } from './fear.ts';
import { effectiveSpeed, incapacitated, movementRate } from './movement-speed.ts';
import { colors, type Token } from './protocol.ts';
import { conditionText, stateNames } from './reveal.ts';

const hero: Token = {
  id: 'hero', name: 'Лия', kind: 'hero', x: 2, y: 2, color: colors[0], portrait: null, movement: { speed: 30, spent: 0 },
};
const flags = ({ dragging, ...states }: Flags, { fear, ...more }: Partial<Token> & { fear?: string } = {}): Token =>
  ({ ...hero, movement: { ...hero.movement!, dragging }, effects: fromFlags(hero.id, states, fear), ...more });
const imposed = (id: Condition, uid: string, from?: string): ActiveEffect =>
  ({ ...condition(id), uid, on: hero.id, from, power: 0, since: { round: 1, turn: '', n: 1 } });

it('перечисляет состояния фигуры по порядку Core', () => {
  const token = flags({ restrained: true, exhaustion: 2, prone: true }, { fear: 'wolf' });
  expect(statesOf(token)).toEqual(['frightened', 'prone', 'restrained']);
  expect(conditionsOf(token)).toEqual({ restrained: true, exhaustion: 2, prone: true, frightened: true });
  expect(isProne(token)).toBe(true);
  expect(fearSources(token)).toEqual(['wolf']);
  expect(conditionText(token)).toBe('Лёжа · Опутан · Истощение · Испуг');

  expect(conditionsOf(flags({ restrained: true, grappled: true }))).toEqual({ restrained: true, grappled: true });
  expect(conditionsOf(flags({ dragging: 'tiny', exhaustion: 0 }))).toEqual({ dragging: 'tiny' });
  // Окаменевший невосприимчив к яду, поэтому полный список собирается без него.
  const rest = conditions.filter(id => id !== 'petrified');
  expect(statesOf({ ...hero, effects: rest.map(id => imposed(id, id)) })).toEqual(rest.filter(id => id !== 'incapacitated'));
  for (const id of conditions) expect(statesOf({ ...hero, effects: [imposed(id, id)] })).toEqual([id]);
  expect(stateNames.map(([id]) => id).sort()).toEqual(conditions);
});

it('у свободной фигуры ничего нет, а прежние поля больше не читаются', () => {
  const old = { ...hero, movement: { ...hero.movement!, conditions: { restrained: true } }, fearSource: 'wolf',
    actions: { ...actionsOf(hero), prone: true } };
  for (const token of [hero, flags({}), { ...hero, actions: actionsOf(hero) }, old]) {
    expect(effectsOf(token)).toEqual([]);
    expect(conditionsOf(token)).toBeUndefined();
    expect([statesOf(token), fearSources(token), isProne(token)]).toEqual([[], [], false]);
  }
});

// PHB RU, с. 290 и 292. Паралич уже включает недееспособность.
it('не называет отдельно состояние, которое входит в другое', () => {
  const token = flags({ paralyzed: true });
  expect(statesOf(token)).toEqual(['paralyzed']);
  expect(incapacitated(conditionsOf(token))).toBe(true);
  expect(statesOf({ ...token, effects: [...token.effects!, imposed('incapacitated', 'spell')] })).toEqual(['paralyzed']);
  expect(incapacitated(conditionsOf(flags({ restrained: true, exhaustion: 5, prone: true }, { fear: 'wolf' })))).toBe(false);
});

// PHB RU, с. 197. Пример B-03: лечение не снимает такое же состояние, поставленное мастером.
it('герой на нуле без сознания, пока его не вылечат, моб на нуле нет', () => {
  const down = { ...hero, health: { current: 0, max: 20, temp: 0 } };
  expect(statesOf(down)).toEqual(['unconscious']);
  expect(effectsOf(down).map(e => e.uid)).toEqual(['zero:hero']);
  expect(effectiveSpeed(down)).toBe(0);
  expect(statesOf({ ...down, kind: 'mob' })).toEqual([]);
  expect(fallen({ ...down, health: { current: 0, max: 0, temp: 0 } })).toBe(false);
  // Кто хранит или передаёт состояние, берёт только отмеченное.
  expect(statesOf(marked(down))).toEqual([]);
  expect(conditionText(down)).toBe('');

  const both = flags({ unconscious: true }, { health: down.health });
  expect(statesOf(both)).toEqual(['unconscious']);
  expect(statesOf(marked(both))).toEqual(['unconscious']);
  expect(statesOf({ ...both, health: { ...down.health, current: 5 } })).toEqual(['unconscious']);
});

it('считает скорость и ползание по наложениям', () => {
  const token = { ...hero, effects: [imposed('prone', 'a'), imposed('stunned', 'b')] };
  expect(conditionsOf(token)).toEqual({ prone: true, stunned: true });
  expect(movementRate(token)).toBe(2);
  expect(effectiveSpeed(token)).toBe(0);
});

// PHB RU, с. 290. По своей воле нельзя приблизиться ни к одному из тех, кого боишься и видишь.
it('не подпускает ни к одному из двух видимых источников страха', () => {
  const wolf = { ...hero, id: 'wolf', x: 0, y: 2 }, ghost = { ...hero, id: 'ghost', x: 2, y: 0 };
  const token = { ...hero, effects: [imposed('frightened', 'a', wolf.id), imposed('frightened', 'b', ghost.id)] };
  expect(fearSources(token).sort()).toEqual(['ghost', 'wolf']);
  const step = (x: number, y: number, seen: Token[]) => fearLimit(token, [token, ...seen])?.(token, { x, y });
  expect(step(1, 2, [wolf, ghost]), 'к волку').toBe(false);
  expect(step(2, 1, [wolf, ghost]), 'к призраку').toBe(false);
  expect(step(3, 3, [wolf, ghost]), 'от обоих').toBe(true);
  expect(step(2, 1, [wolf]), 'призрака не видно').toBe(true);
  expect(step(2, 1, [wolf, { ...ghost, hidden: true }]), 'призрак скрыт').toBe(true);
  expect(step(1, 2, [])).toBeUndefined();
});
