import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type View } from '@vtt/shared/table/protocol.ts';

const now = vi.hoisted(() => ({ mode: 'gm', view: undefined as unknown }));
vi.mock('./connection.ts', () => ({ get mode() { return now.mode; }, room: '', confirmDesktop() {}, tileSession() {}, libraryFetch() {}, logPage() {},
  useTable: () => ({ view: now.view, send() {}, status: 'ready', busy: false, images: new Map(), error: '', setError() {}, take() {} }) }));
vi.stubGlobal('document', { hidden: false, documentElement: {} });
vi.mock('./PlayerSignals.tsx', () => ({ PlayerSignals: ({ children }: { children: unknown }) => children, FigureLegend: () => null, SignalSettings: () => null }));
import { App } from './App.tsx';

const table: View = { map: null, turn: null, locationId: 'A', activeId: 'A', links: [{ id: 'm', name: 'Мира', on: true }],
  tokens: [{ id: 'm', name: 'Мира', kind: 'hero', x: 1, y: 1, color: colors[0], portrait: null }] };
const page = (mode: string, view: View) => { Object.assign(now, { mode, view }); return renderToStaticMarkup(<App />); };
const place = 'data-testid="link-notes"';

it('у ГМа место строк остаётся и пока открыта картинка', () => {
  expect(page('gm', table)).toContain(place);
  expect(page('gm', { ...table, paused: true, presentation: { image: 'a', caption: '' } })).toContain(place);
});
it('на ТВ место строк остаётся и под занавесом, самих строк там нет', () => {
  expect(page('display', table)).toContain(place);
  const closed = page('display', { ...table, paused: true, curtain: true, tokens: [], links: undefined });
  expect(closed).toContain(place);
  expect(closed).not.toContain('data-testid="link-note"');
});
it('телефон строк не показывает', () => {
  expect(page('play', { ...table, paused: true, links: undefined })).not.toContain(place);
});
