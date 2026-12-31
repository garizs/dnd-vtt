import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import type { RestView } from '@vtt/shared/table/rest.ts';
import { facesOf, hitDicePlan } from './RestDice.tsx';
import { foldRest } from './rest-fold.ts';
import { hoursText } from './rest-model.ts';
import { GuestDice, guestHeal, RestGuest } from './RestGuest.tsx';

const nothing = () => {};
const me: Token = { id: 'me', name: 'Ида', color: '#68dcca', portrait: null, kind: 'hero', x: 1, y: 1, health: { current: 5, max: 20, temp: 0 } };
const rest = (more: Partial<RestView>): RestView => ({ id: 'rest-1', kind: 'short', phase: 'gather',
  heroes: [{ id: 'me', name: 'Ида', color: '#68dcca', portrait: null, state: 'wait' }, { id: 'lev', name: 'Лев', color: '#68dcca', portrait: null, state: 'ready' }], ...more });
const show = (view: Partial<View>) => renderToStaticMarkup(<RestGuest images={new Map()} send={nothing} disabled={false}
  view={{ self: 'me', tokens: [me], map: null, turn: null, paused: false, ...view } as View} />);
const chooses = (state: 'ready' | 'done') => rest({}).heroes.map(hero => ({ ...hero, state }));

it('counts every die with Constitution and never below nothing', () => {
  expect(guestHeal([{ die: 8, face: 4 }, { die: 8, face: 1 }], -2)).toBe(2);
  // PHB 2014 p. 54: the song goes with the first die only and is not touched by Constitution.
  expect(guestHeal([{ die: 8, face: 1 }, { die: 8, face: 3 }], -2, { die: 6, face: 5 })).toBe(6);
});

it('shows a guest the same waiting and its own dice', () => {
  foldRest();
  // The button that asks for it is one of the round ones on the map, see PlayGuest.
  expect(show({})).not.toContain('<button');
  const called = show({ rest: rest({ by: 'Лев' }) });
  for (const text of ['Лев предлагает короткий отдых', 'Отдыхаю', 'Готовы 1 из 2']) expect(called).toContain(text);
  const dice = show({ rest: rest({ phase: 'rest', heroes: chooses('ready'), dice: [{ die: 6, face: 4 }] }) });
  for (const text of ['к6', 'к12', 'Вычеркните их на бумаге', 'Хиты +4', 'Готово']) expect(dice).toContain(text);
  // Nothing to choose in the night, so there is nothing to come back to either.
  const night = show({ rest: rest({ kind: 'long', phase: 'rest', heroes: chooses('done') }) });
  expect(night).not.toContain('Вернуться к выбору');
  const unknown: Token = { ...me, health: undefined };
  expect(show({ tokens: [unknown], rest: rest({ kind: 'long', phase: 'over', heroes: chooses('done') }) })).toContain('Впишите хиты сами');
});

it('does not spend dice on full or on zero hits', () => {
  const panel = (current: number) => renderToStaticMarkup(<GuestDice health={{ current, max: 20, temp: 0 }} con={2} disabled={false} onCon={nothing} onDie={nothing} onDone={nothing} />);
  expect(panel(20)).toContain('Хиты полны');
  expect(panel(0)).not.toContain('data-part="rest-die"');
});

it('asks own dice for the faces, with the song beside the first one', () => {
  expect(hitDicePlan(8).groups.map(group => group.dice.map(die => die.d))).toEqual([[8]]);
  expect(hitDicePlan(8, 6).groups.map(group => [group.label, group.dice.map(die => die.d)])).toEqual([['Кость хитов', [8]], ['Песнь отдыха', [6]]]);
  expect([facesOf({ by: 'hand', faces: [5, 3] }), facesOf({ by: 'hand', sums: [5] })]).toEqual([{ face: 5, song: 3 }, { face: 5 }]);
});

it('tells hours in words', () => {
  expect([960, 90, 45].map(hoursText)).toEqual(['16 ч', '1 ч 30 мин', '45 мин']);
});
