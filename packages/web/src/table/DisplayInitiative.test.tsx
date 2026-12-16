import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { DisplayInitiative } from './Initiative.tsx';

vi.mock('./connection.ts', () => ({ mode: 'display' }));

function hero(name: string): Token {
  return { id: name, name, kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0 };
}
function frame(tokens: Token[], turn: string, order = tokens.map(t => t.id)): View {
  return { tokens, turn, initiative: { order, round: 4, revision: 1 }, map: null };
}
const images = new Map([['private', 'data:image/png;base64,PRIVATE'], ['face', 'data:image/png;base64,PUBLIC']]);
function render(view: View) {
  return renderToStaticMarkup(<DisplayInitiative view={view} images={images} />);
}

it('rotates the public queue across a round boundary, skipping absent and defeated actors', () => {
  const tokens = [hero('Анна'), hero('Ася'), { ...hero('Мира'), portrait: 'face' },
    { ...hero('Тайна'), hidden: true, portrait: 'private' }, { ...hero('Кай'), defeated: true }, hero('Лия')];
  const html = render(frame(tokens, 'Мира', ['Анна', 'Ася', 'Мира', 'Кай', 'Тайна', 'missing', 'Лия']));
  expect(html).toMatch(/data-initiative-role="round">Раунд<strong>4/);
  expect(html).toMatch(/data-initiative-role="current" aria-current="step".*?title="Мира"/);
  expect(html).toMatch(/data-initiative-role="next".*?title="Лия"/);
  expect(html).toMatch(/data-initiative-role="upcoming".*?aria-label="Анна".*?aria-label="Ася"/);
  expect(html).toContain('PUBLIC');
  expect(html).not.toMatch(/Тайна|Кай|PRIVATE|missing/);
  // Identical colours and initials are still distinguishable without colour.
  expect(html).toContain('lucide-star');
  expect(html).toContain('lucide-heart');
});

it('does not duplicate a lone actor or show a queue without a visible current turn', () => {
  const view = frame([hero('Мира'), { ...hero('Ася'), defeated: true }], 'Мира');
  expect(render(view)).toContain('data-initiative-role="current"');
  expect(render(view)).not.toMatch(/data-initiative-role="(next|upcoming)"/);
  for (const changes of [{ turn: null }, { turn: 'Ася' }, { turn: 'missing' }, { paused: true },
    { curtain: true }, { tokens: [] }, { tokens: [{ ...hero('Мира'), hidden: true }] }]) {
    expect(render({ ...view, ...changes })).toBe('');
  }
});

it('uses only the projected portrait and name in the GM preview', () => {
  const enemy: Token = { ...hero('Вожак'), id: 'first', kind: 'mob', portrait: 'private' };
  const source = { ...frame([enemy], enemy.id), activeId: 'scene' };
  const preview = frame([{ ...enemy, name: '???', portrait: null }], enemy.id);
  expect(render(source)).toBe('');
  expect(render({ ...source, preview })).toBe(render(preview));
  expect(render(preview)).toContain('???');
  expect(render(preview)).not.toMatch(/PRIVATE|Вожак/);
});

it('reserves the QR column and counts only the remaining eligible participants', () => {
  const mobs: Token[] = Array.from({ length: 12 }, (_, i) => ({ ...hero('Страж ' + (100 + i)), kind: 'mob' }));
  const view = frame([...mobs, { ...hero('Тайна'), hidden: true }, { ...hero('Ася'), defeated: true }], mobs[0]!.id);
  for (const [limit, invite] of [[4, 'http://localhost:8080/j/1234'], [8, undefined]] as const) {
    const html = render({ ...view, invite });
    expect(html.match(/class="display-portrait"/g)).toHaveLength(2 + limit);
    expect(html).toContain('>+' + (10 - limit) + '</li>');
    expect(html).not.toMatch(/Тайна|Ася/);
  }
});
