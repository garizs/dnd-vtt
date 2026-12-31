import { expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { openParts, revealCommands } from './GmCard.tsx';

vi.mock('../table/connection.ts', () => ({ mode: 'gm', confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const mob: Token = { id: 'm', name: 'Лесник', kind: 'mob', x: 0, y: 0, color: colors[0], portrait: null };
const view: View = { map: null, turn: null, tokens: [mob] };

it('глаз у хитов не открывает портрет моба под чужим именем', () => {
  const oni: Token = { ...mob, guise: true };
  expect(openParts(view, oni).portrait).toBe(false);
  // The table sends the GM's own picture until its eye is closed.
  expect(openParts(view, { ...oni, portrait: 'a'.repeat(64) }).portrait).toBe(true);
  expect(revealCommands(view, oni, 'conditions', true)).toEqual([{ type: 'reveal', id: 'm', revision: 0, reveal: { conditions: true } }]);
  // Портрет открывает только его собственный глаз.
  expect(revealCommands(view, oni, 'portrait', true)).toEqual([{ type: 'reveal', id: 'm', revision: 0, reveal: { portrait: true } }]);
  expect(openParts(view, { ...oni, reveal: { portrait: true } }).portrait).toBe(true);
  expect(openParts(view, mob)).toMatchObject({ name: true, portrait: true, hp: false, wound: false, ac: false });
});
