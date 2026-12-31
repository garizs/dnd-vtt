import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';

/* Телефон гостя, героя без листа: один экран в бою и между боями. */
const now = vi.hoisted(() => ({ view: undefined as unknown }));
vi.mock('./connection.ts', () => ({ mode: 'play', room: '', confirmDesktop() {}, tileSession() {}, libraryFetch() {}, logPage() {},
  useTable: () => ({ view: now.view, send() {}, status: 'ready', busy: false, images: new Map(), error: '', setError() {}, take() {} }) }));
vi.stubGlobal('document', { hidden: false, documentElement: {} });
import { App } from './App.tsx';

const hero: Token = { id: 'm', name: 'Мира', kind: 'hero', x: 1, y: 1, color: colors[0], portrait: null, movement: { speed: 30, spent: 30 } };
const calm: View = { map: null, turn: null, self: 'm', locationId: 'A', tokens: [hero] };
const page = (view: View) => { now.view = view; return renderToStaticMarkup(<App />); };

it('между боями у гостя тот же экран, что и в бою: без хода, полоски движения и плиток, с кубиками и обликом в углу', () => {
  const html = page(calm);
  expect(html).toContain('data-testid="next-phone"');
  expect(html).toContain('class="play-free"');
  expect(html).toContain('data-part="dice"');
  expect(html.match(/data-testid="guest-tools"/g)).toHaveLength(1);
  for (const fight of ['data-part="end-turn"', 'play-move', 'play-arc']) expect(html).not.toContain(fight);
  const turn = page({ ...calm, turn: 'm', initiative: { order: ['m'], round: 1, revision: 0 } });
  expect(turn).toContain('play-arc');
  expect(turn).not.toContain('play-free');
  expect(turn.match(/data-testid="guest-tools"/g)).toHaveLength(1);
});

it('у павшего между боями в углу спасбросок, а кубики остаются под рукой', () => {
  const html = page({ ...calm, tokens: [{ ...hero, health: { current: 0, max: 24, temp: 0 }, deathSaves: { ok: 0, fail: 1 } }] });
  expect(html).toContain('data-part="down"');
  expect(html).not.toContain('play-free');
  expect(html).toContain('data-testid="guest-tools"');
});

const call = { id: 'call', revision: 0, entries: {}, bonuses: {} };
it.each<[string, View]>([
  ['свой ход', { ...calm, turn: 'm', initiative: { order: ['m'], round: 1, revision: 0 } }],
  ['ход, которого гость не видит', { ...calm, initiative: { order: ['m'], round: 1, revision: 0 } }],
  ['сбор инициативы', { ...calm, initiativeCall: call }],
  ['сбор, который павшего героя не ждёт', { ...calm, tokens: [{ ...hero, defeated: true }], initiativeCall: call }],
  ['расстановка', { ...calm, initiativeCall: call, muster: { call: 'call', zone: 'f'.repeat(36), heroes: [{ id: 'm', name: 'Мира', color: colors[0], portrait: null, state: 'place' }] } }],
  ['слово конца боя', { ...calm, ending: { id: 'e', verdict: 'victory', expiresAt: 0 } }],
])('%s: у гостя экран боя', (_, view) => {
  expect(page(view)).toContain('next-phone');
});
it.each<[string, Partial<Token>, { save: boolean; says: string }]>([
  ['спасбросок можно бросить', { deathSaves: { ok: 1, fail: 2 } }, { save: true, says: 'Без сознания' }],
  ['три успеха', { deathSaves: { ok: 3, fail: 0 } }, { save: false, says: 'Стабилен' }],
  ['три провала', { deathSaves: { ok: 0, fail: 3 }, defeated: true }, { save: false, says: 'Погиб' }],
])('0 хитов между боями, %s: та же карточка, что и в бою', (_, more, { save, says }) => {
  const html = page({ ...calm, tokens: [{ ...hero, health: { current: 0, max: 24, temp: 0 }, ...more }] });
  expect(html).toContain('data-part="down"');
  expect(html).toContain(says);
  expect(/aria-label="[^"]*[Сс]пасбросок/.test(html)).toBe(save);
});
