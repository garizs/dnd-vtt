import { expect, it } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { figureIn, tokenView } from './battle-model.ts';

// A swarm can occupy another creature's space and vice versa, SRD 5.1. Its bites reach 0 feet.
const piece = (id: string, more: Partial<Token> = {}): Token => ({ id, name: id, kind: 'mob', portrait: null, color: colors[4], x: 3, y: 2, ...more });
const lev = piece('Лев', { kind: 'hero' }), rats = piece('Крысы'), cell = { x: 3, y: 2 };
const draw = (tokens: Token[], marks: Record<string, 'target' | 'possible' | 'far' | 'spared'> = {}) => {
  const view: View = { tokens, map: null, turn: null };
  return tokens.map(t => tokenView(view, t, new Map(), { mark: marks[t.id] }));
};
const sized = (size: 'tiny' | 'large') => ({ figure: { size, side: 'enemy', facing: 0 } as const });

it('draws two in one cell apart, on every screen alike', () => {
  const [hero, swarm] = draw([lev, rats]) as [ReturnType<typeof tokenView>, ReturnType<typeof tokenView>];
  const middle = ({ at, span = 1 }: typeof hero) => ({ x: at.x + span / 2, y: at.y + span / 2 });
  expect(Math.hypot(middle(hero).x - middle(swarm).x, middle(hero).y - middle(swarm).y)).toBeGreaterThan((hero.span! + swarm.span!) / 2);
  for (const { at, span } of [hero, swarm]) {
    expect(at.x).toBeGreaterThanOrEqual(3);
    expect(at.y + span!).toBeLessThanOrEqual(3);
  }
  // Whoever fell there is seen too, one who has gone off the map takes no room, and neither does one the screen knows nothing of.
  expect(draw([lev, { ...rats, defeated: true }])[0]).toMatchObject({ span: hero.span });
  for (const alone of [draw([lev, { ...rats, away: true }]), draw([lev])]) expect(alone[0]).toMatchObject({ at: cell, span: 1 });
});

it('keeps many in one cell apart, and a swarm in the space of a large one in its own cell', () => {
  const places = draw(['1', '2', '3', '4', '5'].map(id => piece(id)));
  expect(new Set(places.map(({ at }) => at.x + ':' + at.y)).size).toBe(5);
  expect(draw([piece('Огр', sized('large')), rats])).toMatchObject([{ at: cell, span: 2 }, { at: cell, span: 1 }]);
  expect(draw([piece('Крыса', sized('tiny')), rats])).toMatchObject([{ at: { x: 3, y: 2 }, span: .5 }, { at: { x: 3.42, y: 2.42 }, span: .58 }]);
});

it('chooses in a shared cell whoever fits as a target, not the one who strikes', () => {
  const all = [lev, rats], over = { x: 3.75, y: 2.75 }, chosen = (marks: Parameters<typeof draw>[1], hit?: string, aiming?: boolean) =>
    figureIn(all, draw(all, marks), cell, over, hit, aiming);
  // The GM bites for the swarm and presses right on it, the player strikes at the swarm and touches the hero.
  expect(chosen({ Лев: 'possible' }, 'Крысы')).toBe('Лев');
  expect(chosen({ Крысы: 'target' }, 'Лев')).toBe('Крысы');
  // Out of reach it is still him who is meant: the table says how far he is.
  expect(chosen({ Лев: 'far' }, 'Крысы')).toBe('Лев');
  // Both fit, or nothing is aimed: whoever is under the pointer, then the nearest.
  expect(chosen({ Лев: 'possible', Крысы: 'possible' }, 'Крысы')).toBe('Крысы');
  expect(chosen({}, 'Лев')).toBe('Лев');
  expect(chosen({})).toBe('Крысы');
  expect(figureIn(all, draw(all), cell, { x: 3.2, y: 2.2 })).toBe('Лев');
  // The right button asks who stands there, whatever is aimed.
  expect(chosen({ Лев: 'possible' }, 'Крысы', false)).toBe('Крысы');
});
