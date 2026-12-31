import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, maxHeroes, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { GmUi } from '../table/Ui.tsx';
import { Lobby } from './Lobby.tsx';

vi.mock('../table/connection.ts', () => ({ mode: 'gm', room: '', confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const hero = (n: number): Token => ({ id: 'h' + n, name: 'Герой ' + n, kind: 'hero', x: n, y: 0, color: colors[0], portrait: null });
const table: View = { map: null, turn: null, tokens: [hero(1)], locationId: 'A', activeId: 'A', invite: 'http://192.168.1.10:8080/j/4711', lobby: { sheetHeroes: [] } };
const lobby = (patch: Partial<View> = {}) => renderToStaticMarkup(<GmUi><Lobby at={{ page: 'lobby' }} view={{ ...table, ...patch }} images={new Map()} send={() => {}} disabled={false} /></GmUi>);
const maker = (html: string) => /<button [^>]*data-testid="lobby-new-hero"[^>]*>/.exec(html)![0];

it('в лобби код, адрес и герои, и под картинкой, заставкой и в бою нового героя создать можно', () => {
  const html = lobby();
  for (const seen of ['4711', 'http://192.168.1.10:8080', 'Герой 1', 'data-testid="invite-toggle"', 'data-testid="prep-close"']) expect(html).toContain(seen);
  for (const patch of [{}, { curtain: true }, { presentation: { image: 'x', caption: '' } }, { turn: 'h1', initiative: { order: ['h1'], round: 1, revision: 1 } }] as Partial<View>[]) {
    expect(maker(lobby(patch))).not.toContain('disabled');
  }
});

it('кнопка нового героя говорит, почему закрыта: открыта другая сцена или за столом нет места', () => {
  const other = lobby({ activeId: 'B' });
  expect(maker(other)).toMatch(/aria-disabled="true".*Сначала сцена игроков/);
  // Вернуться можно отсюда же.
  expect(other).toContain('К сцене игроков');
  expect(maker(lobby({ tokens: Array.from({ length: maxHeroes }, (_, i) => hero(i)) }))).toContain('За столом уже 8 героев');
  // Погибший места не занимает: его игрок входит новым героем.
  expect(maker(lobby({ tokens: Array.from({ length: maxHeroes }, (_, i) => ({ ...hero(i), ...(!i && { defeated: true }) })) }))).not.toContain('disabled');
});
