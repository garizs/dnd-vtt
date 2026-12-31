import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { defaultGrid as grid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Relief } from '@vtt/shared/table/relief.ts';
import { ReliefInk, ReliefView } from './ReliefInk.tsx';

const relief: Relief = {
  heights: { '3,2': 10, '4,2': 10, '3,3': 10, '4,3': 10, '9,3': -10, '10,3': -10 },
  edges: { '3,3,S': 'ledge', '4,3,S': 'stairs', '9,3,S': 'cliff', '10,3,S': 'pass' },
};

it('draws one signed plaque per connected patch and skips the rim in openings', () => {
  const html = renderToStaticMarkup(<ReliefInk grid={grid} editing value={relief} baseline />);
  expect(html.match(/data-height="10"/g)).toHaveLength(1);
  expect(html).toContain('+10 фт');
  expect(html).toContain('-10 фт');
  expect(html.match(/data-height="0"/g)).toHaveLength(1);
  expect(html).toContain('data-edge="stairs"');
  expect(html).toContain('data-edge="pass"');
  const rims = [...html.matchAll(/<path d="([^"]+)" class="zone-rim/g)].map(m => m[1]).join('');
  expect(rims).toContain('M4 2h1');
  expect(rims).not.toContain('M4 4h1');
  expect(rims).not.toContain('M10 4h1');
  expect(rims).not.toContain('M4 2v1'); // no internal seam
});

it('lets the route label its own zone exactly once, preserving neighbouring heights', () => {
  const html = renderToStaticMarkup(<ReliefInk grid={grid} value={relief} avoid={{ x: 4, y: 3 }} targetBadge />);
  expect(html).not.toContain('+10 фт');
  expect(html).toContain('-10 фт');
});

it('always hatches on the lower side of the same vertical or horizontal edge', () => {
  const ink = (key: string, h: number) => renderToStaticMarkup(
    <ReliefInk grid={grid} editing value={{ heights: { '2,3': h }, edges: { [key]: 'ledge' } }} />,
  );
  expect(ink('2,3,S', 10)).toContain('L2.13 4.21');
  expect(ink('2,3,S', -10)).toContain('L2.13 3.79');
  expect(ink('2,3,E', 10)).toContain('L3.21 3.13');
  expect(ink('2,3,E', -10)).toContain('L2.79 3.13');
});

it('keeps the proof path clear and limits the new plaques to editor mode', () => {
  const trial = renderToStaticMarkup(<ReliefInk grid={grid} editing value={relief} trail={[{ x: 3, y: 2 }]} side={2} />);
  expect(trial).not.toContain('data-height="10"');
  expect(trial).toContain('data-height="-10"');
  expect(trial).not.toContain('data-height="0"');
  const player = renderToStaticMarkup(<ReliefInk grid={grid} value={relief} />);
  expect(player).not.toContain('elevation-badge');
  expect(player).not.toContain('zone-rim');
  expect(player).toContain('+10 фт');
});

it('shows the relief on the map in play while a way is chosen, and to the television by the word of the GM', () => {
  const actor = { id: 'hero', x: 3, y: 5 } as Token, way = { actor, at: { x: 3, y: 3 } };
  const seen = (view: object, chosen?: typeof way) => renderToStaticMarkup(<ReliefView view={{ tokens: [actor], ground: { relief }, ...view } as View} way={chosen} />);
  const phone = { self: 'hero' }, shown = { ground: { relief: { ...relief, show: true } } };
  expect([seen(phone), seen({ ...phone, ...shown }), seen({}), seen({ ...shown, terrainRevision: 1 })]).toEqual(['', '', '', '']);
  expect(seen(shown)).toContain('data-edge="ledge"');
  const html = seen(phone, way);
  for (const part of ['data-edge="ledge"', 'data-edge="cliff"', '+10 фт', '-10 фт', 'class="hit"']) expect(html).toContain(part);
  expect(seen({ terrainRevision: 1 }, way)).toContain('class="hit"');
  expect(renderToStaticMarkup(<ReliefView view={{ ...phone, tokens: [actor] } as unknown as View} way={way} />)).toBe('');
});
