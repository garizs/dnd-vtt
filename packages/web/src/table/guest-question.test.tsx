import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';

/* A phone without a browser: nothing is drawn, only the windows that lie over the screen of the fight are counted. */
const box: any = vi.hoisted(() => {
  const nothing = () => {};
  const node: any = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', textContent: '', style: {}, childNodes: [],
    setAttribute: nothing, removeAttribute: nothing, addEventListener: nothing, removeEventListener: nothing, appendChild: nothing, insertBefore: nothing, removeChild: nothing };
  node.ownerDocument = { nodeType: 9, addEventListener: nothing, removeEventListener: nothing, activeElement: null, documentElement: node, body: node,
    createElement: () => node, createElementNS: () => node, createTextNode: () => node, querySelector: () => null, querySelectorAll: () => [], defaultView: globalThis };
  Object.assign(globalThis, {
    window: globalThis, document: node.ownerDocument, HTMLElement: class {}, HTMLIFrameElement: class {}, history: { state: null, length: 1 },
    location: { search: '', href: 'http://t/' }, getSelection: () => null, addEventListener: nothing, removeEventListener: nothing, dispatchEvent: (e: any) => { throw e.error; }, ErrorEvent: class { constructor(_: string, init: object) { Object.assign(this, init); } },
    requestAnimationFrame: () => 0, cancelAnimationFrame: nothing, matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
    localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  });
  return { node, open: [] as string[], tap: {} as Record<string, () => void> };
});
vi.mock('./connection.ts', () => ({ mode: 'play', room: '', confirmDesktop() {}, tileSession() {}, libraryFetch() {}, logPage() {},
  useTable: () => ({ view: box.view, send() {}, status: 'ready', busy: false, images: new Map(), error: '', setError() {}, take() {} }) }));
vi.mock('./PlayerSignals.tsx', () => ({ PlayerSignals: ({ children }: any) => children, FigureLegend: () => null, SignalSettings: () => null }));
vi.mock('./BattleField.tsx', () => ({ BattleStage: () => null }));
vi.mock('@garizs/dnd-ui/Button', async load => ({ ...await load<object>(), Button: (props: any) => { box.tap[props['aria-label']] = props.onClick; return null; } }));
vi.mock('@garizs/dnd-ui/PlayBattle', () => ({ PlayBattle: ({ mode, hero, effects, children }: any) => { box.mode = mode; box.tap.hero = hero.onClick; return <>{effects}{children}</>; } }));
vi.mock('./GuestWindow.tsx', () => ({ GuestWindow: ({ title }: any) => {
  useEffect(() => { box.open.push(title); return () => { box.open.splice(box.open.indexOf(title), 1); }; }, [title]);
  return null;
} }));
const { App } = await import('./App.tsx');

const hero: Token = { id: 'm', name: 'Мира', kind: 'hero', x: 1, y: 1, color: colors[0], portrait: null, movement: { speed: 30, spent: 0 } };
const foe: Token = { ...hero, id: 'g', name: 'Гоблин', kind: 'mob', x: 2 };
const view: View = { map: null, turn: 'g', self: 'm', locationId: 'A', tokens: [hero, foe], initiative: { order: ['g', 'm'], round: 1, revision: 0 } };
const ask = (id: string) => ({ prompts: [{ id, to: 'm', kind: 'opportunity', label: 'Гоблин', text: 'Удар вслед?', choices: [{ id: 'hit', label: 'Ударить' }, { id: 'no', label: 'Нет', pass: true }] }] }) as unknown as Partial<View>;
const tools = 'Кости, ячейки и облик';

let root: Root;
afterEach(() => { root.unmount(); expect(box.open).toEqual([]); });
/** What a window has been told by an effect is drawn a moment later, on a busy machine not at once. */
const closed = () => vi.waitFor(() => expect(box.open).toEqual([]), 5000);
const show = async (more: Partial<View> = {}) => { box.view = { ...view, ...more }; flushSync(() => root.render(<App />)); await new Promise(done => setTimeout(done, 20)); };
const tap = (name: string) => flushSync(() => box.tap[name]());

it.each([['кости, ячейки и облик', tools, 'Мира'], ['хиты', 'hero', 'Здоровье']])('%s: вопрос стола закрывает окно гостя', async (_, button, title) => {
  root = createRoot(box.node);
  await show();
  tap(button);
  expect(box.open).toEqual([title]);
  // Ход идёт дальше без вопроса: окно остаётся.
  await show({ initiative: { order: ['g', 'm'], round: 2, revision: 1 } });
  expect(box.open).toEqual([title]);
  await show(ask('p'));
  await closed();
  expect(box.mode.kind).toBe('ask');
  // Ответили: окно само не возвращается, а открытое заново закроет следующий вопрос.
  await show();
  expect(box.open).toEqual([]);
  tap(button);
  await show(ask('q'));
  await closed();
});
