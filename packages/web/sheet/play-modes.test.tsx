import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MovementMeter } from '@garizs/dnd-ui/ActionButton';
import { ReactionPrompt } from '@garizs/dnd-ui/Prompt';
import type { PlaceView } from '@vtt/shared/table/field.ts';
import { colors, defaultGrid, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { chaseOf, routeOf, routeTo } from '../src/table/hero-walk.ts';
import { deathOf } from './play-events.ts';
import { modeOf, type Moment } from './play-modes.tsx';
import { usePlayRoute, type PlayRoute } from './usePlayRoute.ts';

const me: Token = { id: 'me', name: 'Мира', kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0, health: { current: 9, max: 9 } } as Token;
const wolf: Token = { id: 'wolf', name: 'Волк 2', kind: 'mob', portrait: null, color: colors[4], art: 'beast:wolf', x: 1, y: 0 } as Token;
const table = (hero: Partial<Token> = {}, more: Partial<View> = {}): View =>
  ({ self: 'me', map: null, turn: 'me', initiative: { order: ['me', 'wolf'], round: 1, revision: 1 }, tokens: [{ ...me, ...hero }, wolf], ...more });
const nothing = () => {};
function mode(view: View, more: Partial<Moment> = {}) {
  const death = deathOf(view);
  return modeOf({ view, me: view.tokens[0]!, disabled: false, hand: 'right', reactions: [], ready: false, onEndTurn: nothing,
    down: death ? { death, hero: { name: 'Мира', art: 'badge:rogue', color: me.color }, onRoll: nothing } : undefined, ...more });
}
const choosing = { kind: 'aim', onCancel: nothing, aim: { title: 'Лук', ask: 'Кого?' }, yes: { art: 'item:longbow', label: 'Лук', disabled: true, onTap: nothing } } as const;

it('puts a question of the table before the aim, and the aim before a risky way', () => {
  const question = { kind: 'ask', ask: { question: { kind: 'choice', text: 'Щит?' }, answers: [], onAnswer: nothing } } as const;
  const way = { question: chaseOf(table(), ['wolf'], new Map()), onAnswer: nothing };
  expect(mode(table(), { question, choosing, way })).toBe(question);
  expect(mode(table(), { choosing, way })).toMatchObject({ kind: 'aim', aim: { ask: 'Кого?' }, yes: { disabled: true } });
  expect(mode(table(), { way })).toMatchObject({ kind: 'ask', ask: { question: { kind: 'path' } } });
  expect(mode(table())).toEqual({ kind: 'turn', ready: false });
  // In somebody else's turn only what the table offers is chosen, and a question of the table still goes first.
  expect(mode(table({}, { turn: 'wolf' })).kind).toBe('watch');
  expect(mode(table({}, { turn: 'wolf' }), { choosing }).kind).toBe('aim');
  expect(mode(table({}, { turn: 'wolf' }), { choosing, question })).toBe(question);
});

it('waits for a silent player, but not with the own question and the own death save', () => {
  const hold = [{ id: 'lev', name: 'Лев' }], question = { kind: 'ask', ask: { question: { kind: 'choice', text: 'Щит?' }, answers: [], onAnswer: nothing } } as const;
  const wait = { kind: 'wait', text: 'Ждём: Лев' };
  expect(mode(table({}, { hold }), { choosing })).toEqual(wait);
  expect(mode(table({}, { hold, turn: 'wolf' }))).toEqual(wait);
  expect(mode(table({}, { hold }), { question })).toBe(question);
  expect(mode(table({ health: { current: 0, max: 9 } } as Partial<Token>, { hold })).kind).toBe('custom');
  expect(mode(table({}, { hold: [], turn: 'wolf' })).kind).toBe('watch');
});

it('gives no moves while somebody else rules the hero, in a fight and between fights, but asks what the table asks', () => {
  const wait = { kind: 'wait', text: 'Вами владеет другой' }, question = { kind: 'ask', ask: { question: { kind: 'choice', text: 'Щит?' }, answers: [], onAnswer: nothing } } as const;
  const calm = { acting: false, onActs: nothing, onSheet: nothing };
  expect(mode(table({}, { ruled: ['me'] }), { choosing })).toEqual(wait);
  expect(mode(table({}, { ruled: ['me'], turn: 'wolf' }))).toEqual(wait);
  expect(mode(table({}, { ruled: ['me'], turn: null, initiative: undefined }), { calm })).toEqual(wait);
  expect(mode(table({}, { ruled: ['me'] }), { question })).toBe(question);
});

it('offers a death save only between fights: in a fight the table asks for it at the start of the turn (PHB 2014 p. 197)', () => {
  const drawn = (view: View) => {
    const shown = mode(view);
    return shown.kind === 'custom' ? renderToStaticMarkup(<>{shown.content}</>) : shown.kind;
  };
  const zero = { health: { current: 0, max: 9 } }, die = 'data-art="die:D20"';
  expect(drawn(table(zero, { turn: null, initiative: undefined }))).toContain(die);
  // Also for the one who has fallen in the own turn.
  expect(drawn(table(zero))).not.toContain(die);
  expect(drawn(table(zero, { turn: 'wolf' }))).not.toContain(die);
  expect(drawn(table({ ...zero, deathSaves: { ok: 3, fail: 0, stable: true }, deathWait: true } as Partial<Token>))).not.toContain(die);
});

/* The owner: a dead hero, and the same player comes with a new one. The way to him is in the sheet. */
it('gives the dead and the stable a way to the sheet, in a fight and out of it, and nobody else at zero', () => {
  const way = (fate: Partial<Token>, more: Partial<View> = {}) => {
    const view = table({ health: { current: 0, max: 9 }, ...fate } as Partial<Token>, more), death = deathOf(view)!;
    const shown = mode(view, { down: { death, hero: { name: 'Мира', art: 'badge:rogue', color: me.color }, onRoll: nothing, onSheet: nothing } });
    return shown.kind === 'custom' && /data-part="sheet"/.test(renderToStaticMarkup(<>{shown.content}</>));
  };
  const calm = { initiative: undefined, turn: null }, dead = { died: true, defeated: true, deathSaves: { ok: 0, fail: 3 } } as Partial<Token>, stable = { deathSaves: { ok: 3, fail: 0, stable: true } } as Partial<Token>;
  for (const fate of [dead, stable]) for (const now of [calm, { turn: 'wolf' }]) expect(way(fate, now)).toBe(true);
  for (const now of [calm, { turn: 'wolf' }, {}]) expect(way({}, now)).toBe(false);
});

it('shows whoever strikes on the way by their picture', () => {
  expect(chaseOf(table(), ['wolf'], new Map(), 14)).toMatchObject({ kind: 'path', ac: 14, hits: [{ name: 'Волк', tag: '2', art: 'beast:wolf' }] });
  const own = table({}, { tokens: [me, { ...wolf, portrait: 'p' }] });
  expect(chaseOf(own, ['wolf'], new Map([['p', '/wolf.png']]))).toMatchObject({ hits: [{ image: '/wolf.png' }] });
});

/** Mira at A1 of a corridor, lava on the next three cells. */
function corridor(more: Partial<View> = {}) {
  const cells: Cell[] = [1, 2, 3].map(x => ({ x, y: 0 }));
  const lava: PlaceView = { uid: 'lava', kind: 'zone', name: 'Лава', art: 'damage:fire', at: cells[0]!, cells, hurts: true, height: 0 };
  return table({ movement: { speed: 30, spent: 0 } }, { tokens: [{ ...me, movement: { speed: 30, spent: 0 } }, { ...wolf, x: 9 }],
    grid: { ...defaultGrid, cols: 12, rows: 1 }, field: [lava], ...more });
}
function routeIn(view: View): PlayRoute {
  let route: PlayRoute | undefined;
  function Phone() {
    route = usePlayRoute({ view, me: view.tokens[0]!, free: true, send: nothing, disabled: false, say: nothing });
    return null;
  }
  renderToStaticMarkup(<Phone />);
  return route!;
}

// Rule 14.1: the warning comes before the step, with the place and the number of cells.
it('asks before the lava that cannot be gone around, by its picture and without a reaction', () => {
  const view = corridor(), { plan, risk, command } = routeTo(view, { x: 4, y: 0 });
  // The server compares this word with the blows of enemies only.
  expect([risk, command]).toEqual([false, expect.objectContaining({ preview: expect.objectContaining({ cost: 20, risk: false }) })]);
  const question = chaseOf(view, [], new Map(), 14, plan.hazards, risk);
  expect(question).toMatchObject({ kind: 'path', hits: [], hazards: [{ art: 'damage:fire', name: 'Лава', count: 3 }] });
  const asked = mode(view, { way: { question, onAnswer: nothing } });
  if (asked.kind !== 'ask') throw Error('Ждали вопрос');
  expect(asked.ask.answers).toEqual([{ key: 'go', label: 'Идти', art: 'damage:fire' }]);
  expect(renderToStaticMarkup(<ReactionPrompt {...asked.ask} />)).toContain('Лава × 3');
  expect(routeOf(view, view.tokens[0]!, plan).hazards).toEqual([1.5, 2.5, 3.5].map(x => ({ at: { x, y: .5 }, art: 'damage:fire' })));
});

it('puts a blow and the lava into one question, and says it in words when nobody is seen to strike', () => {
  const { plan: { hazards } } = routeTo(corridor(), { x: 4, y: 0 }), both = chaseOf(table(), ['wolf'], new Map(), 14, hazards, true);
  expect(both).toMatchObject({ kind: 'path', hits: [{ name: 'Волк' }], hazards: [{ count: 3 }] });
  expect(mode(table(), { way: { question: both, onAnswer: nothing } })).toMatchObject({ ask: { answers: [{ reaction: true }] } });
  const unseen = chaseOf(table(), [], new Map(), 14, hazards, true);
  expect(unseen).toEqual({ kind: 'choice', text: 'Ударят вслед. Лава × 3', art: 'damage:fire' });
  expect(mode(table(), { way: { question: unseen, onAnswer: nothing } })).toMatchObject({ ask: { answers: [{ reaction: true }] } });
  expect(chaseOf(table(), [], new Map())).toEqual({ kind: 'choice', text: 'Ударят вслед' });
});

it('marks the cells behind the lava, and danger goes before a blow', () => {
  const xs = (cells: Cell[]) => cells.map(c => c.x).sort((a, b) => a - b), { cells } = routeIn(corridor({ riskyCells: ['C1', 'E1'] }));
  expect([xs(cells.move), xs(cells.risk), xs(cells.danger)]).toEqual([[], [], [1, 2, 3, 4, 5, 6]]);
  const clear = routeIn(corridor({ riskyCells: ['C1', 'E1'], field: undefined })).cells;
  expect([xs(clear.move), xs(clear.risk), xs(clear.danger)]).toEqual([[1, 3, 5, 6], [2, 4], []]);
});

it('drops the question about the way when the lava has gone or the way is closed', () => {
  const at = { x: 4, y: 0 }, me = corridor().tokens[0]!;
  /** What is asked about after a tap, and then on the view that has come after it. */
  function asked(then: View): boolean[] {
    const seen: boolean[] = [];
    function Phone() {
      const [view, next] = useState(corridor()), [moment, go] = useState(0);
      const { walk, going } = usePlayRoute({ view, me, free: true, send: nothing, disabled: false, say: nothing });
      if (moment === 0) { walk(at); go(1); }
      if (moment === 1) { seen.push(!!going); next(then); go(2); }
      if (moment === 2) { seen.push(!!going); go(3); }
      return null;
    }
    renderToStaticMarkup(<Phone />);
    return seen;
  }
  expect(asked(corridor())).toEqual([true, true]);
  expect(asked(corridor({ field: undefined }))).toEqual([true, false]);
  const { tokens: [hero, wolf] } = corridor();
  expect(asked(corridor({ tokens: [hero!, { ...wolf!, x: 2, defeated: true }] }))).toEqual([true, false]);
});

it('says beside the feet that the hero crawls', () => {
  expect(renderToStaticMarkup(<MovementMeter left={30} max={30} note="Ползком" />)).toContain('>Ползком<');
  expect(renderToStaticMarkup(<MovementMeter left={30} max={30} />)).not.toContain('ui-move-note');
});

/* The owner: between fights the same map, without a queue, a price and the end of the turn. */
it('gives between fights the sheet, the things and the arc that is closed instead of ending the turn', () => {
  const calm = { acting: false, onActs: nothing, onSheet: nothing, onItems: nothing }, free = table({}, { turn: null, initiative: undefined });
  const pad = mode(free, { calm });
  if (pad.kind !== 'custom') throw Error('Ждали кнопки');
  const html = renderToStaticMarkup(<>{pad.content}</>);
  expect([...html.matchAll(/data-part="(\w+)"/g)].map(m => m[1])).toEqual(['sheet', 'items', 'acts']);
  expect(mode(free, { calm: { ...calm, acting: true } })).toMatchObject({ kind: 'turn', ready: false, onClose: expect.any(Function) });
  expect(mode(free, { calm, choosing }).kind).toBe('aim');
  const question = { kind: 'ask', ask: { question: { kind: 'choice', text: 'Проверка' }, answers: [], onAnswer: nothing } } as const;
  expect(mode(free, { calm, question })).toBe(question);
  // Nobody counts feet, so there is no edge to show, but the hero walks.
  expect(routeIn(corridor({ turn: null, initiative: undefined, field: undefined })).cells).toEqual({ move: [], risk: [], danger: [] });
});

it('lists the answers by name when the arc cannot hold them, and tells apart those drawn alike', () => {
  const ask = (names: string[]) => renderToStaticMarkup(<ReactionPrompt question={{ kind: 'choice', text: 'Призвать' }} onAnswer={nothing}
    answers={names.map(label => ({ key: label, label, art: 'feature:base:help' }))} />);
  const many = ask(['Ястреб', 'Бабуин', 'Волк', 'Гиена', 'Дельфин', 'Ёж', 'Жаба', 'Зубр', 'Кабан']);
  expect(many).toContain('data-part="answers"');
  expect(many.indexOf('Бабуин')).toBeLessThan(many.indexOf('Ястреб'));
  expect(many).not.toContain('data-more');
  const few = ask(['Вверх', 'Вниз', 'Останусь на месте']);
  expect(few).not.toContain('data-part="answers"');
  expect(few).toContain('<span class="ui-act-mark">Вниз</span>');
  expect(few).toContain('<span class="ui-act-mark">Останусь</span>');
});
