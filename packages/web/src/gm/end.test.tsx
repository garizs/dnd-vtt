import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { TvScreen } from '../tv/TvScreen.tsx';
import { EndWindow, sideOut } from './GmEnd.tsx';
import { GmScreen } from './GmScreen.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const token = (id: string, kind: Token['kind'], x: number, more: Partial<Token> = {}): Token => ({
  id, name: id, kind, portrait: null, color: colors[0], x, y: 2, movement: { speed: 30, spent: 0 }, health: { current: 9, max: 9, temp: 0 }, ...more });
const wolf = token('Волк', 'mob', 3, { defeated: true }), scout = token('Лазутчик', 'mob', 5, { hidden: true }), lada = token('Лада', 'hero', 4);
const down = { ...lada, health: { current: 0, max: 9, temp: 0 } }, dead = token('Ивар', 'hero', 6, { defeated: true });
const view = (tokens: Token[], more: Partial<View> = {}): View => ({ tokens, map: null, turn: 'Лада', initiativeRevision: 1,
  initiative: { order: tokens.map(t => t.id), round: 2, revision: 1 }, ...more });
const props = { images: new Map(), send: () => {}, disabled: false, error: '' };

it('says that one side has nobody left, and nothing while somebody may still act', () => {
  expect(sideOut(view([wolf, lada]))).toBe('foes');
  expect(sideOut(view([wolf, down, dead]))).toBe('foes');
  // Nobody will come with an empty wave.
  expect(sideOut(view([wolf, lada], { waves: [{ id: 'w', number: 1, round: null, tokens: [] }] }))).toBe('foes');
  expect(sideOut(view([wolf, scout, down, dead]))).toBe('party');
  // A friend of the party is not an enemy to be beaten.
  expect(sideOut(view([wolf, { ...scout, figure: { size: 'medium', side: 'party', facing: 0 } }, lada]))).toBe('foes');
  for (const fight of [view([wolf, scout, lada]), view([lada]), view([wolf, scout, down, lada]), view([wolf, lada], { initiative: undefined }),
    view([wolf, lada], { waves: [{ id: 'w', number: 1, round: 4, tokens: [scout] }] as View['waves'] })]) expect(sideOut(fight)).toBeUndefined();
});

it('asks the GM, marks the defeated to leave and shows the word on the television', () => {
  const over = renderToStaticMarkup(<GmScreen {...props} view={view([wolf, lada])} />);
  for (const part of ['data-fallen="foes"', 'Врагов не осталось', 'data-part="stay"']) expect(over).toContain(part);
  expect(over).not.toContain('Итоги');
  const ask = renderToStaticMarkup(<EndWindow {...props} view={view([wolf, scout, lada])} onClose={() => {}} />);
  expect(ask.match(/data-id="(victory|defeat|plain)"/g)).toHaveLength(3);
  // One press still ends the fight: a rest is offered only when it has been chosen, and only in the scene the group sees.
  expect(ask).toMatch(/data-part="rest".*aria-pressed="true"[^>]*>Без отдыха</);
  expect(renderToStaticMarkup(<EndWindow {...props} view={view([wolf, lada], { locationId: 'a', activeId: 'b' })} onClose={() => {}} />)).not.toContain('Предложить отдых');
  expect(ask).toMatch(/aria-checked="true"[^>]*data-id="Волк"|data-id="Волк"[^>]*aria-checked="true"/);
  expect(ask).toMatch(/aria-checked="false"[^>]*data-id="Лазутчик"|data-id="Лазутчик"[^>]*aria-checked="false"/);
  const show = (more: Partial<View>) => renderToStaticMarkup(<TvScreen images={new Map()} invite="QR" view={view([lada], { turn: null, initiative: undefined, initiativeRevision: undefined, ...more })} />);
  expect(show({ ending: { id: 'e', verdict: 'victory', expiresAt: 0 } })).toContain('Победа');
  expect(show({})).not.toContain('data-part="end"');
  // The invitation waits until the word has gone: together they do not fit.
  expect(show({ ending: { id: 'e', verdict: 'defeat', expiresAt: 0 } })).not.toContain('tv-invite');
  expect(show({})).toContain('tv-invite');
});
