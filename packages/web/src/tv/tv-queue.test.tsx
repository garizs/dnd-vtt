import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { TvScreen } from './TvScreen.tsx';

vi.mock('../table/connection.ts', () => ({ mode: 'display', confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const hero = (name: string, more: Partial<Token> = {}): Token => ({ id: name, name, kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0, ...more });
const frame = (tokens: Token[], turn: string | null, order = tokens.map(t => t.id), more: Partial<View> = {}): View =>
  ({ tokens, turn, initiative: { order, round: 4, revision: 1 }, map: null, locationId: 'woods', ...more });
const images = new Map([['face', 'data:image/png;base64,PUBLIC']]);
const tv = (view: View) => renderToStaticMarkup(<TvScreen view={view} images={images} />);
const queue = (view: View) => /<[^>]*tb-queue.*/.exec(tv(view))?.[0].split('tv-map')[0] ?? '';

it('leads the queue with the round, and leaves the dead and whoever has not come out of it', () => {
  const tokens = [hero('Анна'), hero('Мира', { portrait: 'face' }), hero('Кай', { kind: 'mob', defeated: true })];
  const html = queue(frame(tokens, 'Мира', ['Анна', 'Мира', 'Кай', 'missing']));
  expect(html).toMatch(/4/);
  expect(html).toContain('PUBLIC');
  expect(html).not.toMatch(/Кай|missing/);
});

it('says only that the GM acts while an unseen creature has the turn', () => {
  const html = tv(frame([hero('Мира')], null, undefined, { masterTurn: true }));
  expect(html).toContain('Ход мастера');
  expect(tv(frame([hero('Мира')], 'Мира'))).not.toContain('Ход мастера');
});

it('draws no queue without a fight', () => {
  expect(queue({ ...frame([hero('Мира')], null), initiative: undefined })).toBe('');
});

it('shows a free roll only while its author and its target are seen by everybody', () => {
  const roll = { id: 'roll', author: 'Мира', authorId: 'Мира', targetId: 'Волк', visibility: 'public' as const, at: Date.now(), kind: 'physical' as const, total: 157 };
  const open: View = { ...frame([hero('Мира'), hero('Волк')], null), initiative: undefined, rolls: [roll] };
  expect(tv(open)).toContain('157');
  for (const changes of [{ tokens: [hero('Волк')] }, { tokens: [hero('Мира')] }, { rolls: [{ ...roll, visibility: 'gm' as const }] }, { rolls: [{ ...roll, at: roll.at - 6000 }] },
    { self: 'Мира' }, { activeId: 'woods' }] as Partial<View>[]) expect(tv({ ...open, ...changes })).not.toContain('157');
});
