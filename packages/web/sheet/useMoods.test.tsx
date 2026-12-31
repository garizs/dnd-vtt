import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { useMoods } from './play-feed.ts';

/* A phone without a browser: only what the hook tells is looked at. */
const node: any = vi.hoisted(() => {
  const nothing = () => {}, one: any = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', textContent: '', style: {}, childNodes: [],
    setAttribute: nothing, removeAttribute: nothing, addEventListener: nothing, removeEventListener: nothing, appendChild: nothing, removeChild: nothing };
  one.ownerDocument = { nodeType: 9, addEventListener: nothing, removeEventListener: nothing, activeElement: null, documentElement: one, body: one, createElement: () => one, defaultView: globalThis };
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: one.ownerDocument, HTMLElement: class {}, HTMLIFrameElement: class {}, getSelection: () => null, addEventListener: nothing, removeEventListener: nothing });
  return one;
});
afterEach(() => { vi.useRealTimers(); });

/** Каждому случаю свой герой: страница помнит, о чём уже сказала. */
function phone(self: string) {
  vi.useFakeTimers();
  const foe = { id: 'foe', name: 'Ветеран', kind: 'mob', x: 1, y: 0, portrait: null, color: colors[4] } as Token, look = vi.fn();
  let root = createRoot(node), last: ReturnType<typeof useMoods>, now = { view: {} as View, looked: undefined as string | undefined, covered: false };
  const Phone = (p: typeof now) => { last = useMoods(p.view, p.looked, p.covered, look); return null; };
  const draw = (more: Partial<typeof now>) => { now = { ...now, ...more }; act(() => root.render(<Phone {...now} />)); return last?.text; };
  return { look, draw, tap: () => last!.onTap(), wait: (ms: number) => { act(() => { vi.advanceTimersByTime(ms); }); return last?.text; },
    /** at: когда мастер ответил этому игроку. */
    seen: (mood?: string, at?: number): View => ({ self, map: null, tokens: [foe], studies: { foe: { ways: [], mood } }, ...(at && { moods: { foe: at } }) }) as unknown as View,
    unseen: { self, map: null, tokens: [] } as unknown as View,
    leave: () => { act(() => root.unmount()); root = createRoot(node); } };
}

it('осмотр закрыт: ответ всплывает один раз, касание ведёт в осмотр', () => {
  const { draw, seen, tap, look, wait } = phone('lev');
  expect(draw({ view: seen() })).toBeUndefined();
  expect(draw({ view: seen('Атакует: Лев', 5) })).toBe('Ветеран · Атакует: Лев');
  tap();
  expect(look).toHaveBeenCalledWith('foe');
  expect(draw({ looked: 'foe' })).toBeUndefined();
  expect(draw({ looked: undefined })).toBeUndefined();
  // Те же слова на новый вопрос — новый ответ, и сам он уходит.
  expect(draw({ view: seen('Атакует: Лев', 9) })).toBe('Ветеран · Атакует: Лев');
  expect(wait(5000)).toBeUndefined();
  // Отмена и чужой вопрос не повторяют прежнего.
  expect([draw({ view: seen() }), draw({ view: seen('Атакует: Лев', 9) }), draw({ view: seen('Ждёт') })]).toEqual([undefined, undefined, undefined]);
});

it('осмотр этого врага открыт: слова уже в нём. Открыт другой: плашка есть', () => {
  const { draw, seen } = phone('mira');
  draw({ view: seen(), looked: 'foe' });
  expect(draw({ view: seen('Ждёт', 5) })).toBeUndefined();
  expect(draw({ looked: undefined })).toBeUndefined();
  draw({ looked: 'wolf' });
  expect(draw({ view: seen('Устал', 7) })).toBe('Ветеран · Устал');
});

it('под чужим окном и пока открыт лист ответ ждёт, на новой странице прежний молчит', () => {
  const { draw, seen, leave } = phone('norin');
  draw({ view: seen() });
  expect(draw({ view: seen('Ждёт', 5), covered: true })).toBeUndefined();
  expect(draw({ covered: false })).toBe('Ветеран · Ждёт');
  leave();
  expect(draw({ view: seen('Ждёт', 5) })).toBeUndefined();
  leave();
  expect(draw({ view: seen('Устал', 8) })).toBe('Ветеран · Устал');
  // Страница открыта заново: первое, что она видит, для неё не новость.
  expect(phone('другая страница').draw({ view: seen('Устал', 8) })).toBeUndefined();
});

it('врага не видно — ответа нет', () => {
  const { draw, seen, unseen } = phone('guest');
  draw({ view: seen() });
  expect(draw({ view: unseen })).toBeUndefined();
  draw({ view: seen() });
  expect(draw({ view: seen('Ждёт', 5) })).toBe('Ветеран · Ждёт');
  expect(draw({ view: unseen })).toBeUndefined();
});
