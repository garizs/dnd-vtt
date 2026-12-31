import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { TvScreen } from '../tv/TvScreen.tsx';
import { partyOf } from '../table/battle-model.ts';
import type { BattleHand } from '../table/battle.ts';
import { GmUi } from '../table/Ui.tsx';
import { goOnCommand, GmPause } from './GmPause.tsx';
import { GmScreen } from './GmScreen.tsx';
import { GmTurn } from './GmTurn.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`, [mira, lev] = [uuid(1), uuid(2)] as [string, string];
const token = (id: string, name: string, x: number, more: Partial<Token> = {}): Token => ({
  id, name, kind: 'hero', portrait: null, color: colors[0], x, y: 2, movement: { speed: 30, spent: 0 }, health: { current: 9, max: 9, temp: 0 }, ...more });
const view = (more: Partial<View> = {}): View => ({
  tokens: [token(mira, 'Мира', 2), token(lev, 'Лев', 4)], map: null, turn: mira, fogRevision: 0, initiativeRevision: 1, online: [lev],
  initiative: { order: [mira, lev], round: 2, revision: 1 }, ...more });
/** Nothing in the hand and no cards yet. */
const idle = { turn: undefined, cards: [], card: undefined, pick: {}, can: false, marks: new Map(), odds: new Map(), take: () => {}, drop: () => {} } as unknown as BattleHand;
const dash = { id: 'dash', name: 'Рывок', art: 'skill:dash', category: 'common' as const, costs: [{ kind: 'action' as const, count: 1 }], aim: { kind: 'self' as const } };
const nothing = () => {}, none = new Map<string, string>();
const pause = (hold?: View['hold']) => renderToStaticMarkup(<GmPause view={view({ hold })} send={nothing} disabled={false} />);
const text = (markup: string) => markup.replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');

it('says whom the fight waits for and goes on without them', () => {
  const turn = [{ id: mira, name: 'Мира', why: 'turn' }] satisfies View['hold'], both = [...turn, { id: lev, name: 'Лев', why: 'question' }] satisfies View['hold'];
  expect(text(pause(turn))).toBe('|Ждём: Мира · ходит|Веду я|Не с нами|');
  expect(text(pause([{ id: lev, name: 'Лев', why: 'question' }]))).toBe('|Ждём: Лев · вопрос|Веду я|Не с нами|');
  expect(text(pause(both))).toBe('|Ждём: Мира, Лев|Веду я|');
  expect(pause()).toBe('');
  expect(pause([])).toBe('');
  expect([turn, both].map(goOnCommand)).toEqual([{ type: 'without', ids: [mira] }, { type: 'without', ids: [mira, lev] }]);
  for (const hold of [turn, both]) expect(command.safeParse(goOnCommand(hold)).error).toBeUndefined();
});

it('keeps a hero put aside on the screen of the fight, with the way back', () => {
  const away = [token(mira, 'Мира', 0, { away: true }), token(lev, 'Лев', 4)], show = (more: Partial<View>) => renderToStaticMarkup(
    <GmScreen view={view({ tokens: away, turn: lev, initiative: { order: [lev], round: 2, revision: 1 }, ...more })} images={none} send={nothing} disabled={false} error="" />);
  const part = (page: string) => /<section[^>]*data-testid="aside-heroes"[^]*?<\/section>/.exec(page)?.[0] ?? '';
  expect(text(part(show({ aside: [mira] })))).toBe('|1|Мира: не с нами|Снова с нами|');
  expect(part(show({ aside: [mira] }))).toContain('aria-label="Не с нами: Мира"');
  expect(part(show({ aside: [mira] }))).not.toContain('aria-disabled');
  // They stay folded: nothing lies on the figures until the GM asks.
  expect(text(part(show({ aside: [mira, lev] })))).toBe('|2|Мира: не с нами|Снова с нами|Лев: не с нами|Снова с нами|');
  expect(part(show({ aside: [mira, lev] }))).toMatch(/<details(?![^>]*open)/);
  // The table takes the command only for the scene the players see.
  expect(part(show({ aside: [mira], activeId: uuid(8), locationId: uuid(9) }))).toMatch(/aria-disabled="true"[^>]*Игроки в другой сцене/);
  expect(part(show({}))).toBe('');
});

it('keeps a hero put aside out of the group between the fights until the way back', () => {
  const lada = token(mira, 'Лада', 1), oleg = token(lev, 'Олег', 1, { away: true });
  const group = (aside?: string[]) => partyOf(view({ tokens: [lada, oleg], turn: null, initiative: undefined, aside }), none).map(seat => seat.name);
  expect(group([lev])).toEqual(['Лада']);
  // Just off the map is still one of the group.
  expect(group([])).toEqual(['Лада', 'Олег']);
  expect(group()).toEqual(['Лада', 'Олег']);
  expect(group([mira, lev])).toEqual([]);
});

it('opens the panel of the hero the fight goes on without', () => {
  const show = (more: Partial<View>) => renderToStaticMarkup(<GmScreen view={view(more)} images={none} send={nothing} disabled={false} error="" />);
  const led = show({ without: [mira], battle: [{ id: mira, revision: 0, initiativeRevision: 1, cards: [dash] }] }), watched = show({ without: [lev] });
  for (const part of ['data-part="as-player"', 'data-part="return"', 'data-id="dash"']) expect(led).toContain(part);
  expect(watched).toContain('data-part="take-over"');
  expect(watched).not.toContain('data-part="as-player"');
  // Given back on this screen, or down: there is nothing to lead, but it is known who answers for the hero.
  const panel = (more: Partial<View>) => renderToStaticMarkup(<GmUi screen="gm"><GmTurn view={view(more)} images={none} send={nothing} disabled={false}
    hand={idle} secret={false} onSecret={nothing} asPlayer={false} onAsPlayer={nothing} /></GmUi>);
  expect(text(panel({ without: [mira] }))).toContain('|Ведёте вы|');
  expect(text(panel({}))).toContain('|Нет связи|');
  expect(show({ without: [mira], tokens: [token(mira, 'Мира', 2, { health: { current: 0, max: 9, temp: 0 } })] })).toContain('Ведёте вы');
});

it('tells the television whom everybody waits for, and marks the portrait', () => {
  const tv = (more: Partial<View>) => renderToStaticMarkup(<TvScreen view={view({ fogRevision: undefined, ...more })} images={none} />);
  const waits = tv({ hold: [{ id: mira, name: 'Мира' }], links: [{ id: mira, name: 'Мира', on: false }, { id: lev, name: 'Лев', on: true }] });
  expect(waits).toMatch(/data-part="turn"[^]*Ждём: Мира/);
  expect(waits.match(/data-sign-of="offline"/g)).toHaveLength(1);
  // The hero may be out of sight of the group: the word is still there, without a face.
  expect(tv({ tokens: [token(lev, 'Лев', 4)], turn: lev, hold: [{ id: mira, name: 'Мира' }] })).toContain('Ждём: Мира');
  expect(tv({})).not.toMatch(/Ждём|data-sign-of/);
});

it('closes the turn while the players see a picture and says what to do first', () => {
  const goblin = token(uuid(3), 'Гоблин', 6, { kind: 'mob' }), first = 'Сначала верните карту';
  const show = (more: Partial<View>) => renderToStaticMarkup(<GmScreen view={view(more)} images={none} send={nothing} disabled={false} error="" />);
  const button = (page: string, part: string) => new RegExp(`<button[^>]*${part}[^>]*>`).exec(page)![0];
  const mob: Partial<View> = { tokens: [goblin, token(lev, 'Лев', 4)], turn: goblin.id, battle: [{ id: goblin.id, revision: 0, initiativeRevision: 1, cards: [dash] }], initiative: { order: [goblin.id, lev], round: 2, revision: 1 } };
  const closed = show({ ...mob, paused: true }), opened = show(mob);
  for (const part of ['tb-end', 'data-part="next"', 'data-part="move"', 'data-id="action"', 'data-id="dash"']) {
    expect(button(closed, part)).toContain('aria-disabled="true"');
    expect(button(closed, part)).toContain(first);
    expect(button(opened, part)).not.toContain('aria-disabled');
  }
  // Nobody waits for an answer of the player: the picture is what holds the fight.
  const hero = show({ paused: true }), asked = show({ paused: true, prompts: [{ id: 'p', kind: 'save', to: lev, label: 'Дребезги', at: 0, choices: [] }] });
  expect(button(hero, 'data-part="skip"')).toContain(first);
  expect(hero).not.toContain('Ждём ответа');
  expect(asked).toContain('Ждём ответа');
});
