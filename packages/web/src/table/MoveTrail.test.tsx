import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { MoveTrail } from './MoveTrail.tsx';

const hero: Token = { kind: 'hero', name: 'Ира', id: 'hero', color: colors[0], portrait: null, x: 3, y: 2 };
const path = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2 }];
const trail = { id: 'step', token: hero.id, path, expiresAt: 12_000 };
const view: View = { locationId: 'live', blank: true, turn: null, map: null, tokens: [hero], trail };
function render(changes: Partial<View> = {}) {
  const frame = { ...view, ...changes };
  return renderToStaticMarkup(<MoveTrail view={frame} trail={frame.trail!} center={(token, at) => ({ x: at.x + span(token) / 2, y: at.y + span(token) / 2 })} />);
}
const hidden = (x: number, y: number) => paintFog(undefined, defaultGrid, { kind: 'brush', radius: 0, points: [{ x, y }] }, false);
beforeEach(() => { vi.useFakeTimers({ now: 10_000 }); });
afterEach(() => { vi.useRealTimers(); });

it('draws the confirmed bend', () => {
  const html = render({ fog: hidden(8, 2) });
  expect(html).toContain('aria-label="Путь · Ира · B2 → D3"');
  expect(html).toContain('points="1.5,1.5 2.5,1.5 3.5,1.5 3.5,2.5"');
});

it('rejects stale, interrupted, hidden or partially obscured movement', () => {
  for (const frame of [
    { paused: true }, { curtain: true }, { fogged: true }, { presentation: { image: 'handout', caption: '' } },
    { fog: 'bad' }, { fog: hidden(1, 1) }, { fog: hidden(2, 1) }, { fog: hidden(3, 2) },
    { tokens: [] }, { tokens: [{ ...hero, hidden: true }] }, { tokens: [{ ...hero, x: 4 }] },
    { trail: { ...trail, path: [] } }, { trail: { ...trail, path: [path[0]!, path[3]!] } },
  ]) expect(render(frame)).not.toContain('move-trail');
});

it('uses the full footprint for visibility and the actual figure centre for drawing', () => {
  const large: Token = { ...hero, figure: { size: 'large', facing: 0, side: 'party' } };
  expect(render({ tokens: [large] })).toContain('points="2,2 3,2 4,2 4,3"');
  expect(render({ tokens: [large], fog: hidden(2, 2) })).not.toContain('move-trail');
});

it('does not replay an expired movement when the preview opens again', () => {
  expect(render()).toContain('animation-delay:1700ms');
  vi.advanceTimersByTime(1900);
  expect(render()).toContain('animation-delay:-200ms');
  vi.advanceTimersByTime(100);
  expect(render()).not.toContain('move-trail');
});
