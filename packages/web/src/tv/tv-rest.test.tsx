import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type View } from '@vtt/shared/table/protocol.ts';
import type { RestHero, RestView } from '@vtt/shared/table/rest.ts';
import { useRestEnd } from '../table/rest-show.ts';
import { RestScreen, TvRest } from './TvRest.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const hero = (name: string, state: RestHero['state']): RestHero => ({ id: name, name, color: colors[0], portrait: null, state });
const four = [hero('Мира', 'ready'), hero('Лев', 'wait'), hero('Ивар', 'ready'), hero('Ада', 'wait')];
const rest = (more: Partial<RestView> = {}): RestView => ({ id: 'r', kind: 'long', phase: 'gather', by: 'Мира', heroes: four, ...more });
const show = (about?: RestView, more: Partial<View> = {}) =>
  renderToStaticMarkup(<TvRest images={new Map()} view={{ tokens: [], map: null, turn: null, rest: about, ...more }} />);

it('shows who has agreed and then who has finished', () => {
  const page = show(rest());
  expect(page.match(/data-state="ready"/g)).toHaveLength(2);
  expect(page.match(/data-done/g)).toHaveLength(2);
  for (const word of ['Долгий отдых', 'Ада']) expect(page).toContain(word);
  const choosing = show(rest({ kind: 'short', phase: 'rest', heroes: [hero('Мира', 'done'), hero('Лев', 'ready'), hero('Ивар', 'out')] }));
  expect(choosing.match(/data-done/g)).toHaveLength(1);
  for (const word of ['Группа отдыхает', 'без отдыха']) expect(choosing).toContain(word);
});

it('hides the map behind a camp: a night for a long rest, a halt by day for a short one', () => {
  for (const kind of ['long', 'short'] as const) for (const phase of ['gather', 'rest', 'over'] as const) {
    const page = renderToStaticMarkup(<RestScreen images={new Map()} rest={rest({ kind, phase })} />);
    expect(page).toContain(`data-rest="${kind}" data-frame="wide"`);
    expect(page).toContain(`camp-${kind}-wide`);
  }
  // Colours of the rest are solid from its first moment: nothing of the map shines through.
  const css = readFileSync(resolve(import.meta.dirname, 'tv-rest.css'), 'utf8');
  expect(/\.tv-rest \{[^}]*?background: ([^;]+);/.exec(css)?.[1]).toBe('var(--ui-map-void)');
  expect(css).not.toMatch(/\.tv-rest \{ animation/);
});

it('gives way to a fight and says nothing about a rest that is over or has not been', () => {
  expect(show(rest(), { initiative: { order: [], round: 1, revision: 1 } })).toBe('');
  expect(show(rest(), { muster: { call: 'c', heroes: [] } })).toBe('');
  expect(show(rest(), { ending: { id: 'e', verdict: 'victory', expiresAt: 0 } })).toBe('');
  for (const phase of ['over', 'off'] as const) expect(show(rest({ phase }))).toBe('');
  expect(show()).toBe('');
});

it('tells how much time has passed only to a screen that has seen the rest', () => {
  function Seen({ before }: { before?: RestView }) {
    const [now, go] = useState(before), fresh = useRestEnd(now, 5000);
    if (now?.phase !== 'over') go(rest({ phase: 'over' }));
    return <>{fresh ? 'told' : 'silent'}</>;
  }
  // Heroes led by the GM rest at once: this screen goes from no rest to its end.
  expect([undefined, rest(), rest({ phase: 'over' })].map(before => renderToStaticMarkup(<Seen before={before} />))).toEqual(['told', 'told', 'silent']);
  const over = (kind: RestView['kind']) => renderToStaticMarkup(<RestScreen images={new Map()} rest={rest({ kind, phase: 'over' })} />);
  expect(over('long')).toContain('Прошло 8 часов');
  expect(over('short')).toContain('Прошёл 1 час');
  expect(over('long')).not.toContain('Мира');
});
