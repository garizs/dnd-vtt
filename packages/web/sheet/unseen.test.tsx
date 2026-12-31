import { Token as Figure } from '@garizs/dnd-ui/Token';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { BattleCard, BattleForecast, BattleHand } from '../src/table/battle.ts';
import { choosing } from './battle-pages.ts';
import { captionOf, playEvent } from './play-events.ts';
import { fieldFx, tvEvent } from '../src/tv/tv-event.ts';
import { combatFeed, createCombatFeeds } from '../src/table/DisplayFeed.ts';
import { cellViews, feltOf, feltView, overCell } from '../src/table/unseen.ts';
import { GmUi } from '../src/table/Ui.tsx';

const mira: Token = { id: 'Мира', name: 'Мира', kind: 'hero', portrait: null, color: colors[0], x: 2, y: 4 };
const attack = { kind: 'digital', formula: '2d20+5', mode: 'disadvantage', total: 9, groups: [{ sign: 1, values: [4, 16], dropped: 1 }, { sign: 1, values: [5] }], natural: 4 } as unknown as CombatRoll;
/** What the server sends to a phone and to the shared screen, for an empty cell and for a miss alike. */
const blow = (row: object): CombatEvent => ({ id: 'e', actor: mira.id, label: 'Меч', results: [], blind: { at: { x: 3, y: 4 }, attack, ...row } }) as CombatEvent;
const miss = blow({ hit: false, critical: false, amount: 0 }), hit = blow({ hit: true, critical: false, amount: 7, types: [{ type: 'slashing', amount: 7 }] });
const table = (more: Partial<View> = {}): View => ({ map: null, turn: mira.id, tokens: [mira], ...more });
const draw = (views: ReturnType<typeof cellViews>) => renderToStaticMarkup(<GmUi screen="tv">{views.map(one => <Figure key={one.id} token={one} />)}</GmUi>);

it('puts the word and the damage over the cell on the phone', () => {
  const told = (event: CombatEvent) => playEvent(table({ self: mira.id }), overCell(event), 0);
  expect([...told(miss).fx]).toEqual([['cell:3,4', [expect.objectContaining({ kind: 'stamp', outcome: 'miss' })]]]);
  expect(told(miss).roll).toMatchObject({ total: 9, verdict: 'Мимо' });
  expect(told(hit).fx.get('cell:3,4')).toMatchObject([{ kind: 'stamp', outcome: 'hit' }, { kind: 'number', amount: 7, type: 'slashing' }]);
  expect(captionOf(table({ self: mira.id }), overCell(hit))).toBe('Меч');
  const [place] = cellViews(told(hit).fx);
  expect(place).toMatchObject({ at: { x: 3, y: 4 }, name: '', ghost: 'cell' });
  expect(draw([place!])).not.toContain('ui-token-body');
  // Whoever was hit there learns of it from the own figure.
  const mine = { ...hit, results: [{ id: 'Лев', hit: true }] } as CombatEvent;
  expect(overCell(mine)).toBe(mine);
});

it('takes the blow to the cell on the shared screen and names nobody', () => {
  const view = table({ outcome: hit }), feed = createCombatFeeds('display');
  feed(view);
  const { queue } = combatFeed(view);
  expect(queue.map(step => step.kind)).toEqual(['attack', 'damage']);
  expect(tvEvent(view, new Map(), queue[0]!)).toMatchObject({ title: 'Меч', total: 9, outcome: 'hit' });
  expect(tvEvent(view, new Map(), queue[1]!)).toMatchObject({ damage: [{ amount: 7 }] });
  for (const step of queue) expect(tvEvent(view, new Map(), step)).not.toHaveProperty('target');
  expect(fieldFx(queue[1]!).get('cell:3,4')).toMatchObject([{ kind: 'number', amount: 7 }]);
  expect(draw(cellViews(new Map(), ['cell:3,4', mira.id]))).toContain('ui-token-aim');
});

it('tells the struck hero and the shared screen of a blow from the fog without its author', () => {
  const blow = (row: object): CombatEvent => ({ id: 'e', actor: '', unseen: true, label: 'Удар из завесы', results: [{ id: mira.id, critical: false, ...row }] });
  const hit = blow({ hit: true, amount: 7, types: [{ type: 'piercing', amount: 7 }] }), miss = blow({ hit: false, amount: 0 });
  const phone = (outcome: CombatEvent) => { const view = table({ self: mira.id, outcome }); createCombatFeeds('play')(view); return { view, event: combatFeed(view).events[0]! }; };
  const { view, event } = phone(hit);
  expect(playEvent(view, event, 0)).toMatchObject({ fx: new Map([[mira.id, [{ kind: 'stamp', outcome: 'hit' }, { kind: 'number', amount: 7, type: 'piercing' }]]]) });
  expect(playEvent(view, event, 0).roll).toBeUndefined();
  expect(captionOf(view, event)).toBe('Удар из завесы');
  expect(playEvent(view, phone(miss).event, 0).fx.get(mira.id)).toMatchObject([{ kind: 'stamp', outcome: 'miss' }]);
  const tv = table({ outcome: hit });
  createCombatFeeds('display')(tv);
  const steps = combatFeed(tv).queue.map(step => tvEvent(tv, new Map(), step));
  expect(steps).toMatchObject([{ outcome: 'hit' }, { title: 'Удар из завесы', target: { name: 'Мира' }, damage: [{ amount: 7, type: 'piercing' }] }]);
  for (const step of steps) for (const key of ['who', 'total', 'd20', 'dice']) expect(step).not.toHaveProperty(key);
});

it('shows the same die for an empty cell and for a hidden enemy, without a chance', () => {
  const card = { id: 'sword', name: 'Меч', art: 'item:longsword', category: 'attack', costs: [{ kind: 'attack', count: 1 }], aim: { kind: 'target', strike: true, range: 5 }, gives: [{ kind: 'attack', bonus: 7 }] } as BattleCard;
  const forecast: BattleForecast = { query: 'p1', legal: true, costs: card.costs, targets: [], dis: true, why: ['Помеха: Цели не видно'] }, nothing = () => {};
  const hand = { card, pick: { point: { x: 3, y: 4 } }, can: true, cards: [card], forecast, commit: nothing, drop: nothing, select: nothing } as unknown as BattleHand;
  const mode = choosing(table({ self: mira.id }), hand, nothing, { secret: false, onSecret: nothing });
  expect(mode).toMatchObject({ kind: 'aim', aim: { ask: null, roll: { value: 'normal', mode: 'disadvantage', why: [{ mode: 'disadvantage', text: 'Цели не видно' }] } }, yes: { disabled: false } });
  expect(JSON.stringify(mode)).not.toMatch(/%|КД/);
});

it('shows over the outline what came of the own hand, and the other sees the same over the own figure', () => {
  const heal = (total: number) => ({ healing: { kind: 'sum', total }, amount: total });
  const outcome = { id: 'e', actor: mira.id, label: 'Лечение ран', results: [{ id: 'Лев', ...heal(13) }, { id: mira.id, ...heal(3), earned: 'all' }] } as unknown as CombatEvent;
  const told = (view: View) => { createCombatFeeds('play')(view); return combatFeed(view).events[0]!; };
  const view = table({ self: mira.id, atHand: [{ id: 'Лев', name: 'Лев', x: 2, y: 5 }], outcome });
  expect([...playEvent(view, told(view), 0).fx].map(([id, list]) => [id, list.at(-1)])).toMatchObject([['Лев', { amount: 13 }], [mira.id, { amount: 3 }]]);
  const alone = { ...outcome, results: outcome.results.slice(0, 1) };
  expect(captionOf(view, alone)).toBe('Лечение ран → Лев');
  const lev = table({ self: 'Лев', tokens: [{ ...mira, id: 'Лев', name: 'Лев' }], atHand: [{ id: mira.id, name: 'Мира', x: 2, y: 4 }], outcome: alone });
  expect(playEvent(lev, told(lev), 0).fx.get('Лев')).toMatchObject([{ kind: 'number', tone: 'heal', amount: 13 }]);
});

it('draws a friend who is felt and not seen as an outline with a name', () => {
  const [lev] = feltOf({ atHand: [{ id: 'Лев', name: 'Лев', x: 2, y: 5 }] }), page = draw([feltView(lev!)]);
  expect(page).toContain('data-ghost="touch"');
  expect(page).toContain('Лев');
  expect(page).not.toContain('ui-token-bar');
  // A mount fills all of its cells.
  const [horse] = feltOf({ atHand: [{ id: 'Конь', name: 'Конь', x: 3, y: 4, figure: { size: 'large' } }] });
  expect([feltView(lev!).span, feltView(horse!)]).toMatchObject([1, { at: { x: 3, y: 4 }, span: 2, ghost: 'touch' }]);
});
