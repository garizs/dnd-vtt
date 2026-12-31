import { tableWorld } from '../src/battle-world.ts';
import { importEffects } from '@garizs/dnd-core/engine/migrate';
import { fromFlags } from '@garizs/dnd-core/legacy';
import { randomInt, randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Token } from '@vtt/shared/table/protocol.ts';
import { currentScene, loadCampaign, syncRoster, type Campaign } from '../src/locations.ts';
import { bonusOf, dexterityOf, enroll, ordered, rollFor } from '../src/queue.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { profile } from './battle-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(min: number, max: number) => number>;
afterEach(() => { random.mockReset(); });
/** The next d20s of the table. Any further die fails the test. */
function faces(...list: number[]) {
  random.mockReset();
  random.mockImplementation(() => { throw Error('Лишняя кость'); });
  for (const face of list) random.mockReturnValueOnce(face);
}

let campaign: Campaign;
function hero(dex: number, more: Partial<HeroProfile> = {}): Token {
  const id = randomUUID();
  const stats = { ...profile.checks, dex };
  campaign.sheets = { ...campaign.sheets, [id]: { profile: { ...profile, initiative: dex, checks: stats, saves: stats, ...more }, build: '', revision: 0 } };
  return { id, kind: 'hero', x: 0, y: 0, name: 'Лия', color: colors[0], portrait: null, movement: { speed: 30, spent: 0 } };
}
function mob(name: string, srd?: string): Token {
  return { id: randomUUID(), kind: 'mob', x: 1, y: 1, name, color: colors[4], portrait: null, hidden: false,
    movement: { speed: 30, spent: 0 }, stats: { ac: 12, note: '', creature: srd ? monsterDetails(srd)!.mob.creature : undefined } };
}
function board(...tokens: Token[]) {
  const scene = currentScene(campaign);
  scene.tokens = tokens;
  const effects = tokens.flatMap(t => t.effects ?? []);
  if (effects.length) {
    const { book, state } = tableWorld(campaign, scene);
    scene.engine = importEffects(book, state, { round: 0, effects }).state;
  }
  return scene;
}
const totals = (rolls: ReturnType<typeof rollFor>, tokens: Token[]) => tokens.map(t => rolls[t.id]!.total);

campaign = loadCampaign();
afterEach(() => { campaign = loadCampaign(); });

// Владелец, 23 декабря: равный итог решает значение Ловкости, затем герой раньше моба.
it.each([
  { dex: 3, srd: 'wolf', first: 'герой', why: '16 против 15' },
  { dex: 2, srd: 'goblin', first: 'герой', why: '14 против 14, герой раньше моба' },
  { dex: 0, srd: 'goblin', first: 'моб', why: '10 против 14' },
])('при равном итоге герой с Ловкостью +$dex и $srd: первым $first, $why', ({ dex, srd, first }) => {
  const lia = hero(dex), foe = mob('Враг', srd);
  const scores = { [lia.id]: 14, [foe.id]: 14 };
  const expected = first === 'герой' ? [lia.id, foe.id] : [foe.id, lia.id];
  expect(ordered(campaign, board(lia, foe), scores)).toEqual(expected);
  expect(ordered(campaign, board(foe, lia), scores)).toEqual(expected);
});

it('берёт значение Ловкости, а не спасбросок, и 10, когда ничего не известно', () => {
  const lia = hero(2, { saves: { ...profile.saves, dex: 5 } });
  expect(dexterityOf(campaign, lia)).toBe(14);
  expect(dexterityOf(campaign, mob('Волк', 'wolf'))).toBe(15);
  const own = mob('Страж');
  expect([dexterityOf(campaign, own), bonusOf(campaign, own)]).toEqual([10, undefined]);
  own.stats!.creature = { ...monsterDetails('goblin')!.mob.creature!, srd: undefined, initiative: -1 };
  expect([dexterityOf(campaign, own), bonusOf(campaign, own)]).toEqual([8, -1]);
  const guest: Token = { ...lia, id: randomUUID() };
  expect([dexterityOf(campaign, guest), bonusOf(campaign, guest)]).toEqual([10, undefined]);
});

it('ставит в очередь скрытого, но не героя, которого на карте ещё нет', () => {
  const lia = hero(3), away: Token = { ...hero(3), away: true }, shade = { ...mob('Тень'), hidden: true };
  expect(ordered(campaign, board(lia, away, shade), { [away.id]: 20, [shade.id]: 9 })).toEqual([shade.id, lia.id]);
});

// PHB 2014 p. 189. One roll for a group of identical creatures.
it('бросает одну кость на всех мобов одного вида и отдельную каждому герою', () => {
  const pack = [mob('Гоблин 1', 'goblin'), mob('Гоблин 2', 'goblin'), mob('Вожак шайки', 'goblin'), mob('Волк', 'wolf')];
  faces(7, 15);
  const rolls = rollFor(campaign, board(...pack), pack);
  expect(random.mock.calls).toEqual([[1, 21], [1, 21]]);
  expect(totals(rolls, pack)).toEqual([9, 9, 9, 17]);
  expect(rolls[pack[0]!.id]).toMatchObject({ kind: 'digital', mode: 'normal', bonus: 2, faces: [7] });
  expect(new Set(Object.values(rolls).map(r => r.id)).size).toBe(4);
  const party = [hero(3), hero(3)];
  faces(4, 11);
  expect(totals(rollFor(campaign, board(...party), party), party)).toEqual([7, 14]);
  // Without a card the name without its number tells the kind.
  const own = [mob('Страж 1'), mob('Страж 2'), mob('Лучник')];
  faces(5, 6);
  expect(totals(rollFor(campaign, board(...own), own), own)).toEqual([5, 5, 6]);
});

// PHB 2014 p. 291. Exhaustion hampers ability checks from its first level.
it('бросает истощённому герою и истощённому волку с помехой', () => {
  const tired = hero(3), wolf = mob('Волк', 'wolf');
  for (const t of [tired, wolf]) t.effects = fromFlags(t.id, { exhaustion: 1 });
  faces(18, 4, 10, 14);
  const rolls = rollFor(campaign, board(tired, wolf), [tired, wolf]);
  expect(rolls[tired.id]).toMatchObject({ mode: 'disadvantage', faces: [18, 4], bonus: 3, total: 7 });
  expect(rolls[wolf.id]).toMatchObject({ mode: 'disadvantage', faces: [10, 14], total: 12 });
});

// PHB RU pp. 49, 173, 291. «Дикий инстинкт» comes with the sheet, exhaustion hangs on the figure.
it('бросает герою с преимуществом на инициативу две кости, а истощение его гасит', () => {
  const abilities: HeroProfile['abilities'] = [{ id: 'feral-instinct#0', economy: 'passive', perTurn: null, cost: null, addsAction: false }];
  const keen = hero(3, { abilities }), spent = hero(3, { abilities }), plain = hero(3), sick = hero(3), party = [keen, spent, plain, sick];
  spent.effects = fromFlags(spent.id, { exhaustion: 1 });
  sick.effects = fromFlags(sick.id, { poisoned: true });
  faces(4, 15, 9, 10, 18, 6);
  const rolls = rollFor(campaign, board(...party), party);
  expect(rolls[keen.id]).toMatchObject({ mode: 'advantage', faces: [4, 15], bonus: 3, total: 18 });
  expect(rolls[spent.id]).toMatchObject({ mode: 'normal', faces: [9], total: 12 });
  expect(rolls[plain.id]).toMatchObject({ mode: 'normal', faces: [10], total: 13 });
  // PHB RU p. 292. Poison hampers ability checks, and initiative is one.
  expect(rolls[sick.id]).toMatchObject({ mode: 'disadvantage', faces: [18, 6], total: 9 });
});

it('ставит новичков в идущий бой по итогу, не трогая ход и остальных', () => {
  const [a, b, c, x, y] = ['Первый', 'Второй', 'Третий', 'Лучник', 'Страж'].map(name => mob(name)) as [Token, Token, Token, Token, Token];
  const scene = board(a, b, c);
  scene.turn = b.id;
  scene.initiative = { order: [a.id, b.id, c.id], round: 3, scores: { [a.id]: 20, [b.id]: 12, [c.id]: 8 } };
  scene.tokens.push(x, y);
  // The common loop of the table has already put them at the end.
  syncRoster(campaign, scene);
  expect(scene.initiative.order).toEqual([a.id, b.id, c.id, x.id, y.id]);
  faces(15, 10);
  enroll(campaign, scene, [x.id, y.id]);
  expect(scene.initiative).toEqual({ order: [a.id, x.id, b.id, y.id, c.id], round: 3,
    scores: { [a.id]: 20, [x.id]: 15, [b.id]: 12, [y.id]: 10, [c.id]: 8 } });
  expect(scene.turn).toBe(b.id);
  // Nobody rolls twice.
  enroll(campaign, scene, [a.id, x.id]);
  expect(random).toHaveBeenCalledTimes(2);
});

it('Опоздавший самурай возвращает Боевой дух только при первом броске с пустым запасом. XGE RU, с. 21', () => {
  const abilities: HeroProfile['abilities'] = [{ id: 'samurai-tireless-spirit#0', economy: 'passive', perTurn: null, cost: null, addsAction: false }];
  const spirit = (used: number) => hero(3, { abilities, resources: [{ id: 'samurai-fighting-spirit', used, max: 3, reset: 'long', unlimited: false }] });
  const a = mob('Волк'), x = spirit(3), y = spirit(1), scene = board(a, x, y);
  scene.turn = a.id;
  scene.initiative = { order: [a.id], round: 2, scores: { [a.id]: 18 } };
  const sheet = (t: Token) => campaign.sheets![t.id]!;
  const spent = (t: Token) => sheet(t).profile.resources[0]!;
  faces(12, 9);
  enroll(campaign, scene, [x.id, y.id]);
  expect([spent(x).used, spent(y).used, sheet(x).revision, sheet(y).revision]).toEqual([2, 1, 1, 0]);
  spent(x).used = 3;
  enroll(campaign, scene, [x.id]);
  expect([spent(x).used, sheet(x).revision]).toEqual([3, 1]);
});

it('во время сбора дописывает новичков в его записи, а без боя и сбора не бросает', () => {
  const [a, x] = [mob('Первый'), mob('Лучник')];
  const scene = board(a, x);
  faces(15);
  enroll(campaign, scene, [x.id]);
  expect(random).not.toHaveBeenCalled();
  const done = { id: randomUUID(), kind: 'physical' as const, total: 11 };
  scene.initiativeCall = { id: randomUUID(), revision: 4, entries: { [a.id]: done }, muster: { from: scene.id, stay: true } };
  enroll(campaign, scene, [a.id, x.id]);
  expect(scene.initiativeCall).toMatchObject({ revision: 5, entries: { [a.id]: done, [x.id]: { faces: [15], total: 15 } } });
  expect([scene.initiative, scene.turn]).toEqual([null, null]);
});
