import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { View } from '@vtt/shared/table/protocol.ts';
import { saveAction, type FoundCampaign } from '@vtt/shared/table/saves.ts';
import { FreshCard, NoteLine } from '../gm/SaveMark.tsx';
import { act, useNote } from '../gm/saves.ts';
import { FoundList, OpenCopies } from './OpenCopies.tsx';
import { GmUi } from './Ui.tsx';

const master = vi.hoisted(() => vi.fn<(path: string, init: RequestInit) => Promise<Response>>());
vi.mock('./connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch: master, logPage() {} }));
beforeEach(() => { master.mockReset(); });

const view: View = { tokens: [], map: null, turn: null, saved: { n: 1, fresh: true } }, today = '2026-12-24';
const shown = (node: ReactNode) => renderToStaticMarkup(<GmUi>{node}</GmUi>);
const words = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const crypt: FoundCampaign = { path: 'E:\\DndVtt-автокопии\\0123456789abcdef\\home', game: 'home', name: 'Склеп', id: 'a'.repeat(64), count: 12,
  at: new Date(2026, 11, 24, 21, 43).getTime(), about: { scene: 'Подвал', round: 3, heroes: [{ id: 'm', name: 'Мира', hp: { current: 12, max: 38 } }] } };
const old: FoundCampaign = { path: '/media/usb/2', game: 'home', name: 'Башня', id: 'b'.repeat(64), count: 1, at: new Date(2026, 11, 14, 20, 5).getTime() };
const reply = (body: unknown, status = 200) => master.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

it('asks for the folder, and has nothing to look for without one', () => {
  const html = shown(<OpenCopies view={view} disabled={false} onOpened={() => {}} />);
  expect(html).toContain('data-testid="campaign-folder"');
  for (const word of ['Папка с копиями', 'Полный путь к папке, выбранной для копий, или к «DndVtt-автокопии» в ней']) expect(html).toContain(word);
  expect(/<button[^>]*type="submit"[^>]*>/.exec(html)![0]).toContain('disabled');
  expect(html).not.toContain('campaign-found');
});

it('names every campaign with its last moment, its heroes and its place', () => {
  const opened: string[] = [], list = (more: object = {}) => FoundList({ found: [crypt, old], today, off: false, onOpen: one => opened.push(one.name), ...more }) as ReactElement;
  const html = shown(list());
  expect(words(html)).toBe('|Склеп|Сегодня, 21:43 · Подвал, раунд 3|Мира 12/38|Копий: 12|Открыть|Башня|14 декабря, 20:05|Копий: 1|Открыть|');
  expect(html.match(/data-testid="campaign-found"/g)).toHaveLength(2);
  // Two of one name are told apart by their place.
  const twins = words(shown(FoundList({ found: [crypt, { ...old, name: 'Склеп' }], today, off: false, onOpen() {} })));
  for (const place of [crypt.path, old.path]) expect(twins).toContain(' · ' + place + '|');
  const passed = words(shown(FoundList({ found: [{ ...crypt, passed: ['some', 'newer'] }], today, off: false, onOpen() {} })));
  expect(passed).toContain('раунд 3|Одна из копий в папке повреждена, это последняя целая|В папке есть копии более новой версии программы. Чтобы открыть их, запустите новую версию|Мира');
  // Which one is opened, a screen reader hears from the button itself.
  expect(html).toContain('aria-label="Открыть: Склеп"');
  expect(shown(list({ off: true, busy: old.path + old.id })).match(/<button[^>]* disabled=""/g)).toHaveLength(2);
});

it('sends the path of the copy with its number, and repeats the refusal of the server', async () => {
  reply({ opened: 'x', note: 'Карты не было в копии: Склеп. Загрузите её заново, сетка и стены на месте' });
  await act({ game: 'home', kind: 'apart', id: crypt.id, path: crypt.path });
  const sent = JSON.parse(master.mock.calls[0]![1].body as string);
  expect(sent).toEqual({ game: 'home', kind: 'apart', id: crypt.id, path: crypt.path });
  expect(saveAction.safeParse(sent).success).toBe(true);
  // The window has closed by then: the words wait on the screen for the GM.
  function Kept({ game }: { game: string }) { return <NoteLine note={useNote(game)} onClose={() => {}} />; }
  expect(shown(<Kept game="x" />)).toMatch(/Карты не было в копии: Склеп.*<button[^>]*Закрыть/);
  expect(shown(<Kept game="home" />)).not.toContain('Склеп');
  reply({ message: 'В этой папке копий не нашлось.' }, 409);
  await expect(act({ game: 'home', kind: 'find', path: 'E:\\' })).rejects.toThrow('В этой папке копий не нашлось.');
});

it('an empty program offers the same form at once, and a new game beside it', () => {
  const card = shown(<FreshCard view={view} disabled={false} onNew={() => {}} />);
  for (const word of ['Кампания уже есть на другом компьютере? Откройте папку с копиями', 'data-testid="campaign-folder"', 'Начать новую']) expect(card).toContain(word);
});
