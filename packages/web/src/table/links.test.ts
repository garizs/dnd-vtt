import { expect, it } from 'vitest';
import type { View } from '@vtt/shared/table/protocol.ts';
import { linkNews, waitText, type Known } from './links.ts';

const mira = (on: boolean) => ({ id: 'm', name: 'Мира', on }), lev = (on: boolean) => ({ id: 'l', name: 'Лев', on });
/** What a screen that has been open all the time says after each view. */
function told(...views: View['links'][]) {
  let known: Known | undefined;
  return views.map(links => {
    const next = linkNews(known, links);
    known = next.known;
    return next.news.map(({ name, on }) => name + (on ? ' +' : ' −')).join();
  });
}

it('tells only what has changed on this screen', () => {
  expect(told([mira(false)])).toEqual(['']);
  expect(told([mira(true)], [mira(false)], [mira(false)], [mira(true)])).toEqual(['', 'Мира −', '', 'Мира +']);
  expect(told([mira(true), lev(true)], [mira(false), lev(false)])).toEqual(['', 'Мира −,Лев −']);
});

it('says nothing about a short break, a closed map and a newcomer', () => {
  expect(told([mira(true)], [], [mira(true)])).toEqual(['', '', '']);
  expect(told([mira(true)], [], [mira(false)])).toEqual(['', '', 'Мира −']);
  expect(told([mira(true)], undefined, [mira(true)])).toEqual(['', '', '']);
  expect(told(undefined, [mira(false)])).toEqual(['', '']);
  expect(told([mira(true)], [mira(true), lev(true)], [mira(true), lev(false)])).toEqual(['', '', 'Лев −']);
});

it('names everybody the fight waits for', () => {
  expect(waitText({})).toBeUndefined();
  expect(waitText({ hold: [] })).toBeUndefined();
  expect(waitText({ hold: [{ id: 'm', name: 'Мира' }, { id: 'l', name: 'Лев' }] })).toBe('Ждём: Мира, Лев');
  expect(waitText({ waitingFor: [{ id: 'l', name: 'Лев' }] })).toBe('Ждём: Лев');
});
