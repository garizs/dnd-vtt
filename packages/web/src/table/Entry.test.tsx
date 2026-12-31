import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { View } from '@vtt/shared/table/protocol.ts';

const page = vi.hoisted(() => ({ mode: 'play', room: '' }));
vi.mock('./connection.ts', () => ({ get mode() { return page.mode; }, get room() { return page.room; }, libraryFetch() {} }));
const { Covered, Entry, Ways } = await import('./Entry.tsx');
const { rememberCode } = await import('./played-codes.ts');

const id = 'a0000000-0000-4000-8000-000000000001';
const show = (status: Parameters<typeof Entry>[0]['status'], more: Partial<Parameters<typeof Entry>[0]> = {}) => {
  const html = renderToStaticMarkup(<Entry status={status} send={() => {}} disabled={false} error="" take={() => {}} {...more} />);
  expect(html).not.toMatch(/сесси|встреч|заявк/i);
  return html;
};
const forms = (html: string) => [html.includes('data-testid="return-name"'), html.includes('data-testid="figure-form"')];
afterEach(() => { page.mode = 'play'; page.room = ''; });

it('lets a guest back by a name, to a free hero or with a new one', () => {
  const html = show('guest');
  expect(forms(html)).toEqual([true, true]);
  expect(html).toMatch(/Код с экрана стола[^]*Уже играю[^]*Ник или имя героя[^]*Вернуться<[^]*Впервые здесь[^]*Войти в игру<[^]*Взять свободного героя/);
  expect(html).not.toContain('/sheet/');
  // One code for all the ways, and it comes with the address.
  page.room = '1234';
  expect(show('guest').match(/value="1234"/g)).toHaveLength(1);
  const beside = renderToStaticMarkup(<Ways sheet send={() => {}} disabled={false} error="" />);
  expect(beside).toMatch(/href="\/sheet\/\?code=1234"[^>]*>[^]*Герой с листом</);
});

it('takes a new hero with a name alone: the usual speed is written already', () => {
  expect(show('guest').match(/<input[^>]*data-testid="figure-form-speed"[^>]*>/)![0]).toContain('value="30"');
});

it('says that another campaign is open, and opens the forms for whoever has come for this one', () => {
  const html = show('elsewhere');
  expect(html).toMatch(/Сейчас открыта другая кампания[^]*Телефон вернётся за стол сам[^]*Войти в эту кампанию/);
  expect(forms(html)).toEqual([false, false]);
  page.room = '1234';
  expect(forms(show('elsewhere'))).toEqual([true, true]);
  expect(show('elsewhere')).not.toContain('entry-open');
  // The phone has played by this code. It is of the campaign left behind, not of the one that is on.
  const waiting = show('elsewhere', { played: true });
  expect(forms(waiting)).toEqual([false, false]);
  expect(waiting).toContain('entry-open');
});

it('knows a code that has been played by after the browser has opened the page anew', () => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => kept.set(name, value) });
  try {
    page.room = '1234';
    rememberCode(page.room);
    expect(forms(show('elsewhere'))).toEqual([false, false]);
    // A fresh QR is of the campaign that is on.
    page.room = '5678';
    expect(forms(show('elsewhere'))).toEqual([true, true]);
  } finally { vi.unstubAllGlobals(); }
});

it('gives the hero back from another phone', () => {
  const html = show('taken');
  expect(html).toMatch(/Герой открыт на другом телефоне[^]*data-testid="entry-take"[^]*Вернуть сюда[^]*Войти другим героем/);
  expect(forms(html)).toEqual([true, true]);
});

it('offers the heroes to choose from', () => {
  const html = show('guest', { choices: [{ id, name: 'Мира', color: '#68dcca', level: 5 }, { id: id.replace('1', '2'), name: 'Лев', color: '#ff8869' }] });
  expect(html.match(/data-testid="return-choice"/g)).toHaveLength(2);
  expect(html).toMatch(/Мира<[^]*5 уровень[^]*Лев</);
  expect(html.match(/уровень/g)).toHaveLength(1);
  expect(forms(html)).toEqual([false, true]);
  const none = show('guest', { choices: [] });
  expect(none).toContain('Свободных героев нет');
  expect(none).not.toContain('return-choice');
});

it('leaves the television one line, and a window of the GM without the forms', () => {
  page.mode = 'display';
  const tv = show('elsewhere');
  expect(tv.replace(/<[^>]+>/g, '')).toBe('Сейчас открыта другая кампания');
  expect(tv).not.toContain('<button');
  page.mode = 'gm';
  const gm = show('elsewhere');
  expect(gm).toContain('Сейчас открыта другая кампания');
  expect(gm).not.toContain('<button');
  expect(show('guest')).toContain('data-testid="entry-hint"');
});

it('tells the player without a sheet why there is no map', () => {
  const covered = (why: Partial<View>) => renderToStaticMarkup(<Covered images={new Map([['face', 'data:face']])} view={{
    ...why, paused: true, self: id, map: null, turn: null, tokens: [{ id, kind: 'hero', name: 'Мира', color: '#68dcca', portrait: 'face', x: 0, y: 0, away: true }],
  } as View} />);
  const curtain = covered({ curtain: true }), picture = covered({}), fog = covered({ fogged: true });
  for (const html of [curtain, picture, fog]) expect(html).toMatch(/src="data:face"[^]*Мира</);
  expect(curtain).toMatch(/data-testid="intermission"[^]*Вы за столом\. Мастер скоро откроет карту/);
  expect(picture).toMatch(/data-testid="intermission"[^]*Посмотрите на общий экран/);
  expect(fog).toMatch(/data-testid="hero-fogged"[^]*Ваш герой пока не виден на карте/);
});
