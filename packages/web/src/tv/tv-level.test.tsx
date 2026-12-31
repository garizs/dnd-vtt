import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { colors, type View } from '@vtt/shared/table/protocol.ts';
import { TvLevel } from './TvLevel.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));
beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

const hero = (id: string, name: string) => ({ id, name, color: colors[0], portrait: null, from: 5, to: 6 });
let count = 0;
const news = (...names: string[]): NonNullable<View['leveled']> => ({ id: 'news-' + ++count, expiresAt: 0, heroes: names.map(name => hero(name, name)) });
const show = (more: Partial<View> = {}) => renderToStaticMarkup(<TvLevel images={new Map()} view={{ tokens: [], map: null, turn: null, ...more }} />);

it('shows the portraits once, for four seconds', () => {
  const leveled = news('Мира', 'Лев'), page = show({ leveled });
  for (const words of ['Мира', 'Лев', 'Новый уровень']) expect(page).toContain(words);
  expect(page.match(/5 <i><svg[^]*?<\/svg><\/i> 6/g)).toHaveLength(2);
  vi.advanceTimersByTime(3900);
  // The server may stop sending it a little earlier.
  expect(show()).toContain('Мира');
  vi.advanceTimersByTime(200);
  expect([show({ leveled }), show()]).toEqual(['', '']);
  expect(show()).toBe('');
});

it('waits for the word over the end of a fight, but not for a fight', () => {
  const leveled = news('Мира'), ending = { id: 'end-1', verdict: 'victory' as const, expiresAt: 0 };
  expect(show({ leveled, ending })).toBe('');
  vi.advanceTimersByTime(9000);
  expect(show({ ending })).toContain('Мира');
  const next = news('Лев'), fight = { initiative: { order: [], round: 1, revision: 1 } };
  expect(show({ leveled: next, ...fight })).toBe('');
  vi.advanceTimersByTime(13_000);
  expect(show({ leveled: next })).toBe('');
});

it('lies over a rest and does not come back after an interruption', () => {
  const leveled = news('Мира'), rest = { id: 'r', kind: 'long' as const, phase: 'gather' as const, heroes: [] };
  expect(show({ leveled, rest })).toContain('Мира');
  expect(show({ leveled, muster: { call: 'c', heroes: [] } })).toBe('');
  expect(show({ leveled })).toBe('');
});
