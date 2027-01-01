import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type BattleCard, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { BattleHand } from '../table/battle.ts';
import { marked } from '../table/effect-fixture.ts';
import { GmUi } from '../table/Ui.tsx';
import { GmQuick } from './GmQuick.tsx';
import { GmScreen } from './GmScreen.tsx';
import { GmTurn } from './GmTurn.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const token = (id: string, kind: Token['kind'], x: number, more: Partial<Token> = {}): Token => ({
  id, name: id, kind, portrait: null, color: colors[kind === 'mob' ? 4 : 0], x, y: 2, movement: { speed: 30, spent: 0 },
  health: { current: 9, max: 9, temp: 0 }, ...more,
});
const wolf = token('Волк', 'mob', 3, { stats: { ac: 13, note: '', creature: { size: 'medium', type: 'зверь', initiative: 2, darkvision: 0, speeds: {},
  attacks: [{ name: 'Укус', hit: 4, reach: 5, damage: '2d4+2' }] } } });
const card = (id: string, name: string, more: Partial<BattleCard> = {}): BattleCard => ({ id, name, category: 'common', costs: [{ kind: 'action', count: 1 }], aim: { kind: 'self' }, ...more });
const bite = card('bite', 'Укус', { category: 'attack', aim: { kind: 'target', range: 5, max: 1 }, gives: [{ kind: 'attack', bonus: 4 }, { kind: 'effects', parts: [{ kind: 'damage', formula: '2к4 + 2', type: 'piercing' }] }] });
const dash = card('dash', 'Рывок', { art: 'skill:dash' });
const deck = (id: string, ...cards: BattleCard[]): View['battle'] => [{ id, revision: 0, initiativeRevision: 1, cards }];
const lada = token('Лада', 'hero', 4, { slots: { revision: 1, levels: [{ level: 1, current: 2, max: 4 }] } });
const view = (more: Partial<View> = {}): View => ({
  tokens: [wolf, lada], map: null, turn: 'Волк', fogRevision: 0, initiativeRevision: 1, battle: deck('Волк', bite, dash), online: ['Лада'],
  initiative: { order: ['Волк', 'Лада'], round: 2, revision: 1 }, ...more,
});
const show = (scene: View) => renderToStaticMarkup(<GmScreen view={scene} images={new Map()} send={() => {}} disabled={false} error="" />);

it('draws the turn of a mob, the turn of a hero and the gathering', () => {
  const mob = show(view());
  for (const part of ['data-id="bite"', 'data-part="add-mob"', 'data-part="tools"', 'data-id="dash"', 'data-look="move"', 'data-part="next"']) expect(mob).toContain(part);
  expect(mob).not.toContain('data-part="tv"');
  const talk = view({ preview: view({ fogRevision: undefined }), log: [{ n: 4, id: 'e', at: 0, kind: 'fight', cause: 'move', title: 'Перемещение',
    label: 'перемещение', by: 'gm', actor: 'Волк', round: 1 }] });
  const folded = show(talk);
  for (const part of ['data-part="tv"', '<iframe', 'Раскрыть журнал. Перемещение']) expect(folded).toContain(part);
  for (const part of ['data-part="entry"', 'data-part="older"']) expect(folded).not.toContain(part);
  // The journal was left open on this computer.
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'vtt.gm-journal' ? 'open' : null });
  const told = show(talk);
  vi.unstubAllGlobals();
  for (const part of ['data-part="entry"', 'Отменить. Перемещение', 'data-part="older"', 'Свернуть журнал']) expect(told).toContain(part);
  const own = show(view({ turn: 'Лада' }));
  expect(own).toContain('data-part="skip"');
  expect(own).toContain('data-id="slot:1"');
  for (const part of ['data-look="move"', 'data-part="next"', 'data-part="death"']) expect(own).not.toContain(part);
  const gather = show(view({ turn: null, initiative: undefined, initiativeCall: { id: 'c', revision: 1, entries: {}, bonuses: {} },
    muster: { call: 'c', heroes: [{ id: 'Лада', name: 'Лада', color: colors[0], portrait: null, state: 'place' }] } }));
  for (const part of ['Ждём: 1', 'data-part="start"', 'data-state="place"', 'data-part="initiative"']) expect(gather).toContain(part);
  expect(gather).not.toContain('data-part="zone"');
});

it('keeps on the map the heights and the lamps the GM has prepared', () => {
  const lit = show(view({ terrain: { walls: [], difficult: '', relief: { heights: { '6,2': 10 }, edges: { '5,2,E': 'cliff' } } },
    lighting: { ambient: 'dark', sources: [{ at: { x: 8, y: 1 }, bright: 20, dim: 40 }], darkvision: {} } } as Partial<View>));
  for (const part of ['+10', 'data-edge="cliff"', 'data-part="lamp"']) expect(lit).toContain(part);
  for (const part of ['relief-ink', 'data-part="lamp"']) expect(show(view())).not.toContain(part);
});

it('shows under the figure who is throwing own dice now', () => {
  const thrown = show(view({ turn: 'Лада', rolling: [{ id: 'Лада', label: 'Рапира' }] }));
  expect(thrown.match(/Бросает/g)).toHaveLength(1);
  expect(thrown).toMatch(/class="bf-sign" data-part="rolling" data-id="Лада"/);
  expect(show(view({ turn: 'Лада' }))).not.toContain('bf-sign');
});

/** What the screen holds in the hand after a press on the card. */
const hand = (cards: BattleCard[], more: Partial<BattleHand> = {}) => ({ turn: undefined, cards, card: undefined, pick: {}, can: false, marks: new Map(), odds: new Map(),
  take() {}, drop() {}, commit() {}, ...more }) as unknown as BattleHand;
const bench = (scene: View, held: BattleHand, asPlayer = false) => renderToStaticMarkup(<GmUi screen="gm"><GmTurn view={scene} images={new Map()} send={() => {}} disabled={false}
  hand={held} secret={false} onSecret={() => {}} asPlayer={asPlayer} onAsPlayer={() => {}} /></GmUi>);

it('shows what is settled before the press on the map, and leans the die of an attack only', () => {
  const aimed = bench(view(), hand([bite, dash], { card: bite, ways: { mode: 'advantage', onMode() {} } }));
  for (const part of ['data-part="mode"', 'Помеха', 'Преимущество', 'Укус', '2к4 + 2', '+4', 'Назад']) expect(aimed).toContain(part);
  expect(aimed).toMatch(/aria-(pressed|checked)="true"[^>]*>(<[^>]*>)*Преимущество/);
  const quiet = bench(view(), hand([bite, dash], { card: dash }));
  expect(quiet).toContain('Рывок');
  expect(quiet).not.toContain('data-part="mode"');
  // A card that cannot be used says why.
  expect(bench(view(), hand([bite], { card: { ...bite, reason: 'Нет действия' } }))).toContain('Нет действия');
});

it('lets the GM act for a player and give the turn back', () => {
  const turn = view({ turn: 'Лада', battle: undefined }), bow = card('bow', 'Длинный лук', { category: 'attack', aim: { kind: 'target', range: 150, max: 1 } });
  const watched = bench(turn, hand([])), led = bench(turn, hand([bow, dash]), true);
  for (const part of ['data-part="take-over"', 'data-part="skip"']) expect(watched).toContain(part);
  for (const part of ['data-part="as-player"', 'data-part="return"', 'data-id="bow"', 'data-id="dash"', 'data-part="next"', 'data-id="reaction"']) expect(led).toContain(part);
  for (const part of ['data-part="take-over"', 'data-part="skip"']) expect(led).not.toContain(part);
  // At zero hit points there is nothing to act with.
  const down = { ...lada, health: { current: 0, max: 9, temp: 0 } };
  expect(bench({ ...turn, tokens: [wolf, down] }, hand([]))).not.toContain('data-part="take-over"');
});

it('gives the turn of a hero whom somebody else rules to the GM at once, and there is nobody to give it back to', () => {
  const turn = view({ turn: 'Лада', battle: undefined, ruled: ['Лада'] }), own = show(turn), led = bench(turn, hand([dash]), true);
  expect(own).not.toContain('data-part="take-over"');
  for (const shown of [own, led]) {
    expect(shown).toContain('Героем владеет другой');
    expect(shown).not.toContain('data-part="return"');
    expect(shown).toContain('data-part="next"');
  }
});

it('keeps the turn of a creature that an effect holds off the map, and not of one the GM has sent away', () => {
  const turn = (more: Partial<Token>) => bench(view({ turn: wolf.id, tokens: [{ ...wolf, away: true, ...more }, lada] }), hand([dash]));
  expect(turn({ exiled: true })).toContain('data-part="next"');
  expect(turn({})).not.toContain('data-part="next"');
});

// PHB 2014 p. 197: one throw at the start of the own turn. In a fight the table takes no other, so there is nothing to press,
// not even for a hero who has fallen in the own turn and has thrown nothing yet.
it('tells the death save of the turn and offers the GM no throw the table would refuse', () => {
  const panel = (more: Partial<Token>, turn = 'Лада') => {
    const down = { ...lada, health: { current: 0, max: 9, temp: 0 }, ...more };
    return bench(view({ turn, tokens: [wolf, down] }), hand([]));
  };
  const button = 'data-part="death-save"', waits = panel({ deathSaves: { ok: 1, fail: 1 }, deathRoll: 7 });
  expect(waits).not.toContain(button);
  expect(waits).toContain('data-part="skip"');
  // The face of an earlier turn.
  expect(waits).not.toContain('data-part="death-roll"');
  const thrown = panel({ deathSaves: { ok: 2, fail: 1 }, deathWait: true, deathRoll: 14 });
  expect(thrown).not.toContain(button);
  expect(thrown).toContain('data-face="14"');
  expect(thrown).not.toContain('roll-sum');
  expect(panel({ deathWait: true, deathRoll: 9, deathTotal: 10 }).replace(/<[^>]*>/g, ' ')).toMatch(/9\s.*\+1\s+=\s+10/);
  // Between fights the GM throws for the player from the quick edits.
  const quick = (more: Partial<View>, own: Partial<Token> = {}) => renderToStaticMarkup(<GmUi screen="gm"><GmQuick view={view({ tokens: [wolf, { ...lada, health: { current: 0, max: 9, temp: 0 }, ...own }], ...more })}
    images={new Map()} send={() => {}} disabled={false} picked={['Лада']} at={{ x: 0, y: 0 }} onPick={() => {}} /></GmUi>);
  expect(quick({ turn: 'Лада' })).not.toContain(button);
  const calm = { turn: null, initiative: undefined };
  expect(quick(calm)).toContain(button);
  for (const more of [{ deathSaves: { ok: 0, fail: 0, stable: true } }, { deathSaves: { ok: 3, fail: 1 } }, { deathSaves: { ok: 0, fail: 3 }, defeated: true },
    { health: { current: 1, max: 9, temp: 0 } }]) expect(quick(calm, more)).not.toContain(button);
  // The unconscious cannot stand up, the one who is awake can.
  const prone = { effects: [marked('condition:prone', { uid: 'p', on: 'Лада' })] };
  expect(panel(prone)).not.toContain('data-part="stand"');
  expect(panel({ ...prone, health: { current: 1, max: 9, temp: 0 } })).toContain('data-part="stand"');
});

it('says what the table waits for', () => {
  const asked: View['prompts'] = [{ id: 'q', kind: 'reaction', to: 'Лада', by: 'Волк', label: 'Рапира', at: 0, choices: [{ id: 'strike', reaction: true }, { id: 'pass', pass: true }] }];
  const waits = show(view({ prompts: asked }));
  for (const part of ['data-part="decisions"', 'Ждём ответа', 'Удар вслед · Рапира']) expect(waits).toContain(part);
  expect(show(view({ activeId: 'a', locationId: 'b' }))).toContain('Игроки в другой сцене');
  // A blow struck before the screen was opened is history.
  expect(show(view({ outcome: { id: 'o', actor: 'Волк', label: 'Укус', results: [{ id: 'Лада', hit: true, amount: 5 }] } }))).not.toContain('ui-fx');
});

it('offers a push to one figure and not to several', () => {
  const panel = (picked: string[], scene = view(), onPush: (() => void) | undefined = () => {}) => renderToStaticMarkup(<GmUi screen="gm"><GmQuick view={scene} images={new Map()} send={() => {}}
    disabled={false} picked={picked} at={{ x: 0, y: 0 }} onPick={() => {}} onPush={onPush} /></GmUi>);
  const push = (page: string) => /<button[^>]*data-part="push"[^>]*>/.exec(page)?.[0];
  expect(push(panel(['Волк']))).toBeDefined();
  expect(push(panel(['Волк']))).not.toContain('aria-disabled');
  expect(push(panel(['Волк', 'Лада']))).toBeUndefined();
});

it('lays by hand on one figure and on several, but not while the players are elsewhere', () => {
  const panel = (picked: string[], scene = view()) => renderToStaticMarkup(<GmUi screen="gm"><GmQuick view={scene} images={new Map()} send={() => {}}
    disabled={false} picked={picked} at={{ x: 0, y: 0 }} onPick={() => {}} /></GmUi>);
  const lay = (page: string) => page.match(/<button[^>]*data-part="lay"[^>]*>/g) ?? [];
  for (const picked of [['Волк'], ['Волк', 'Лада']]) {
    expect(lay(panel(picked))).toHaveLength(1);
    expect(lay(panel(picked))[0]).not.toContain('aria-disabled');
  }
  expect(lay(panel(['Волк'], view({ activeId: 'a', locationId: 'b' })))[0]).toContain('Игроки в другой сцене');
});

it('sends a hero away from the quick edits, and never a mob', () => {
  const panel = (picked: string[], scene = view()) => renderToStaticMarkup(<GmUi screen="gm"><GmQuick view={scene} images={new Map()} send={() => {}}
    disabled={false} picked={picked} at={{ x: 0, y: 0 }} onPick={() => {}} /></GmUi>);
  const aside = (page: string) => /<button[^>]*data-part="aside"[^>]*>/.exec(page)?.[0];
  expect(aside(panel(['Лада']))).not.toContain('aria-disabled');
  for (const picked of [['Волк'], ['Волк', 'Лада']]) expect(aside(panel(picked))).toBeUndefined();
  expect(aside(panel(['Лада'], view({ activeId: 'a', locationId: 'b' })))).toContain('Игроки в другой сцене');
});

const calm = (more: Partial<View> = {}) => view({ turn: null, initiative: undefined, battle: undefined, heroDesk: { Лада: { level: 4 } }, activeId: 'a', locationId: 'a', campaign: { id: 'c', name: 'Долгая дорога', rules: '', version: 1 },
  campaigns: [], ...more } as Partial<View>);
it('is the same screen between the fights: the group, the rest, the level and the way into a fight', () => {
  const page = show(calm());
  for (const part of ['aria-label="Группа"', 'data-id="Лада"', 'data-part="add-mob"', 'data-part="tools"', 'data-part="table-menu"', 'data-part="party"', 'data-part="start"', 'data-part="rest-open"', 'data-part="level-open"']) expect(page).toContain(part);
  for (const part of ['data-part="round"', 'data-part="next"', 'tb-end', 'data-part="muster"']) expect(page).not.toContain(part);
  // In a fight the same corner stays, and the panel of the turn takes the place of the group.
  const fight = show(view());
  expect(fight).toContain('data-part="table-menu"');
  expect(fight).not.toContain('data-part="party"');
});

it('says why the group waits, and leads back to the players', () => {
  const button = (page: string, part: string) => new RegExp(`<button[^>]*data-part="${part}"[^>]*>`).exec(page)?.[0];
  const covered = show(calm({ paused: true, presentation: { image: 'i', caption: '' } }));
  for (const part of ['start', 'rest-open']) expect(button(covered, part)).toContain('Сначала верните карту');
  // A level is given behind a picture too.
  expect(button(covered, 'level-open')).not.toMatch(/disabled/);
  expect(button(show(calm({ tokens: [lada] })), 'start')).toContain('Нет мобов');
  const other = show(calm({ activeId: 'b', live: view({ initiative: undefined, turn: null }) }));
  for (const part of ['К столу', 'data-part="show-scene"']) expect(other).toContain(part);
  const fighting = show(calm({ activeId: 'b', live: view() }));
  expect(fighting).toContain('К бою');
  expect(fighting).not.toContain('data-part="show-scene"');
  expect(show(calm({ awaitingLocation: 'b' }))).toContain('Перейти');
});
