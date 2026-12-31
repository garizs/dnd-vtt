import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { canShare, SignalLayer } from './Signals.tsx';

const at = { x: 15, y: 0 };
const hero: Token = { id: 'hero', kind: 'hero', name: 'Ира', x: 1, y: 1, portrait: null, color: colors[0] };
const ping = { id: 'ping', points: [at] };
function render(changes: Partial<View> = {}, draft?: Cell[]) {
  const view: View = { map: null, turn: null, tokens: [hero], signal: ping, ...changes };
  return renderToStaticMarkup(<SignalLayer view={view} draft={draft} />);
}

it('points at the public square without consulting its occupants', () => {
  const hidden: Token = { ...hero, ...at, kind: 'mob', name: 'Секрет', id: 'secret', hidden: true };
  const signal = { ...ping, from: hero.id };
  const marker = render({ signal });
  expect(render({ signal, tokens: [hero, hidden] })).toBe(marker);
  expect(marker).toContain('aria-label="Ира · P1"');
  expect(marker).toContain('data-testid="signal-arrow"');
  expect(marker).toContain('data-west="true" data-north="false"');
  const gm = render({ signal: { ...ping, points: [{ x: 0, y: 8 }] } });
  expect(gm).toContain('aria-label="Мастер · A9"');
  expect(gm).toContain('data-west="false" data-north="true"');
});

it('removes the arrow and caption together when the point or author is obscured', () => {
  const closed = fillFog(defaultGrid, false);
  const fog = paintFog(closed, defaultGrid, { kind: 'brush', radius: 0, points: [at] }, true);
  expect(render({ fog })).toContain('signal-arrow');
  expect(render({ fog: closed })).toBe('');
  expect(render({ fog: 'bad' })).toBe('');
  expect(render({ curtain: true })).toBe('');
  expect(render({ paused: true })).toBe('');
  const signal = { ...ping, from: hero.id };
  expect(render({ signal, fog })).toBe('');
  expect(render({ signal, tokens: [] })).toBe('');
  expect(render({ signal, tokens: [{ ...hero, hidden: true }] })).toBe('');
});

it('leaves ruler drafts and shared paths distinct from pings', () => {
  const route = render({ signal: { ...ping, points: [at, { x: 13, y: 1 }] } });
  expect(route).toContain('signal-route');
  expect(route).not.toContain('signal-arrow');
  const draft = render({}, [at]);
  expect(draft).toContain('ruler-draft');
  expect(draft).not.toContain('signal-arrow');
});

it('refuses a signal into what the own hero does not see: the table would show it to nobody', () => {
  const view: View = { map: null, turn: null, tokens: [hero] }, dark = fillFog(defaultGrid, false);
  const sightMask = paintFog(dark, defaultGrid, { kind: 'rect', radius: 0, points: [{ x: 0, y: 0 }, { x: 4, y: 0 }] }, true);
  const line = (x: number): Cell[] => [{ x: 1, y: 0 }, { x, y: 0 }];
  expect([canShare(view, line(6)), canShare({ ...view, sightMask }, line(4)), canShare({ ...view, sightMask }, line(6))]).toEqual([true, true, false]);
});
