import { expect, it } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { fateOf, healthOf } from './battle-model.ts';
import { heldView } from './told.ts';

const hero = (id: string, current: number, more: Partial<Token> = {}): Token =>
  ({ id, name: id, kind: 'hero', portrait: null, color: colors[0], x: 3, y: 4, health: { current, max: 22, temp: 0 }, ...more });
const view = (tokens: Token[], more: Partial<View> = {}): View => ({ self: 'Мира', map: null, turn: null, tokens, ...more });

it('shows whoever waits for the dice as before the throw, and everybody else as they are', () => {
  const before = view([hero('Мира', 9), hero('Лев', 20)]), now = view([hero('Мира', 0, { x: 5 }), hero('Лев', 9)]);
  const { tokens: [mira, lev] } = heldView(now, new Map([['Мира', before]]));
  expect([fateOf(mira!), healthOf(now, mira!), mira!.x]).toEqual(['alive', { kind: 'exact', current: 9, max: 22 }, 5]);
  expect(lev).toBe(now.tokens[1]);
  expect(fateOf(now.tokens[0]!)).toBe('down');
  // The first aid on the television: nobody is stable until its dice have stopped.
  const lies = (more: Partial<Token>) => view([hero('Лев', 0, { health: undefined, states: ['unconscious'], ...more })], { self: undefined });
  expect(fateOf(heldView(lies({ stable: true }), new Map([['Лев', lies({})]])).tokens[0]!)).toBe('down');
  // The marks of the own hero come with the sheet.
  const sheet = (ok: number) => ({ sheet: { deathSaves: { ok, fail: 0 } } as View['sheet'] });
  expect(heldView(view(now.tokens, sheet(1)), new Map([['Мира', view(before.tokens, sheet(0))]])).sheet!.deathSaves).toEqual({ ok: 0, fail: 0 });
  // A blow that ends the rage tells it together with the wound.
  const rage = (raging: boolean) => ({ sheet: { raging } as View['sheet'] });
  expect(heldView(view(now.tokens, rage(false)), new Map([['Мира', view(before.tokens, rage(true))]])).sheet!.raging).toBe(true);
});
