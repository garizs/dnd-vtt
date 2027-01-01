import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { prepareDice, seedDice, stepDice, throwDie, thrownDice } from './hero-live-dice.ts';
import { chosenSteps, disagreements, hiddenHeard, lateTile, unlike } from './sim-checks.ts';

const view = (tokens: object[], more: object = {}) => ({ tokens, ...more }) as unknown as View;
const wolf = { id: 'в1', name: 'Соляной пёс', kind: 'mob', x: 3, y: 4, health: { current: 11, max: 11 } };

it('С-13. Заданная грань достаётся своему броску, остальные берутся из посева и повторяются', () => {
  const folder = mkdtempSync(join(tmpdir(), 'dice-')), never = () => { throw Error('случай'); };
  const play = () => {
    prepareDice(join(folder, 'dice.json'));
    seedDice('кусок');
    stepDice('2.1', [{ d: 20, face: 17, title: 'Сабля', who: 'рябой' }]);
    const other = throwDie(20, { title: 'Сабля', who: 'пёс' }, never), own = throwDie(20, { title: 'Сабля. Удар', who: 'рябой' }, never);
    return [other, own, throwDie(8, { title: 'Урон' }, never), stepDice('2.2', [{ d: 6, face: 2 }]).length, stepDice('2.3').length];
  };
  const first = play();
  expect(first[1]).toBe(17);
  expect(first.slice(3)).toEqual([0, 1]);
  expect(thrownDice().map(({ from }) => from)).toEqual(['посев', 'задана', 'посев']);
  expect(play()).toEqual(first);
  rmSync(folder, { recursive: true });
});

it('С-15. Разница состояний видит хиты и сторону, но не счётчики правок', () => {
  const was = { ГМ: { revision: 4, tokens: [{ health: { current: 9 }, healthRevision: 2 }], battle: [{ cards: [{ id: 'а', name: 'Меч' }] }] } };
  expect(unlike(was, { ГМ: { revision: 9, tokens: [{ health: { current: 9 }, healthRevision: 5 }], battle: [{ cards: [{ id: 'б', name: 'Меч' }] }] } })).toEqual([]);
  expect(unlike(was, { ГМ: { revision: 9, tokens: [{ health: { current: 7 }, healthRevision: 5 }], battle: [{ cards: [{ id: 'б', name: 'Лук' }] }] } })).toHaveLength(2);
  expect(unlike({ стол: { lighting: { sources: [{ at: { x: 1, y: 1 } }] } } }, { стол: { lighting: { sources: [{ at: { x: 2, y: 1 } }] } } })).toEqual(['стол.lighting.sources.0.at.x: 1 → 2']);
});

it('С-17. Скрытый, «???» и волна не слышны игрокам, тёзка на виду не мешает', () => {
  const gm = view([wolf, { ...wolf, id: 'в2', name: 'Стрелок', hidden: true }, { ...wolf, id: 'в3', name: 'Мимик', reveal: { name: false } }], { waves: [{ tokens: [{ ...wolf, id: 'в4', name: 'Соляной пёс 2' }] }] });
  expect(hiddenHeard(gm, view([wolf, { id: 'в3', name: '???' }]))).toEqual([]);
  expect(hiddenHeard(gm, view([wolf]), 'Вас видит Стрелок')).toEqual(['видно имя «Стрелок»']);
  expect(hiddenHeard(gm, view([wolf, { id: 'в4' }, { id: 'в3', name: 'Мимик' }]))).toEqual(['слышна скрытая фигура «Соляной пёс 2»', 'видно имя «Мимик»']);
});

it('С-17. Моб под туманом — секрет, пока его имя не названо открытой фигурой, целой карты под туманом нет', () => {
  const grid = { cols: 5, rows: 5 }, fog = fillFog(grid, false), hero = { id: 'г', name: 'Мара', kind: 'hero', x: 0, y: 0 }, grey = { id: 'в1', name: 'Волк', kind: 'mob', x: 3, y: 4 };
  const gm = view([hero, grey], { grid, fog });
  expect(hiddenHeard(gm, view([hero, grey], { grid, fog, map: 'карта' }), 'Волк')).toEqual(['слышна скрытая фигура «Волк»', 'видно имя «Волк»', 'целая карта под туманом']);
  expect(hiddenHeard(gm, view([hero], { grid, fog, map: null }))).toEqual([]);
  // Карта ушла, а туман нет: о нём знает мастер.
  expect(hiddenHeard(gm, view([hero], { grid, map: 'карта' }))).toEqual(['целая карта под туманом']);
  expect(hiddenHeard(view([hero, grey], { grid }), view([hero, grey], { grid, map: 'карта' }), 'Волк')).toEqual([]);
  // Открыта одна клетка, на ней «Волк 1». Большой моб закрыт, пока открыт не весь.
  const part = paintFog(fog, grid, { kind: 'rect', points: [{ x: 3, y: 4 }, { x: 3, y: 4 }], radius: 0 }, true), first = { ...grey, name: 'Волк 1' };
  const ogre = { id: 'огр', name: 'Огр', kind: 'mob', x: 3, y: 3, figure: { size: 'large' } }, pack = view([hero, first, { ...grey, id: 'в2', name: 'Волк 2', x: 1 }, ogre], { grid, fog: part });
  expect(hiddenHeard(pack, view([hero, first], { grid, fog: part, map: null }), 'Волк 1')).toEqual([]);
  expect(hiddenHeard(pack, view([hero, first, { id: 'в2' }], { grid, fog: part, map: null }), 'Огр')).toEqual(['слышна скрытая фигура «Волк 2»', 'видно имя «Огр»']);
  // Союзника вплотную стол называет герою сам, спутника игроки знают и под туманом.
  expect(hiddenHeard(gm, view([hero], { grid, fog, map: null, atHand: [{ id: 'в1', name: 'Волк', x: 3, y: 4 }] }))).toEqual([]);
  expect(hiddenHeard(view([hero, { ...grey, master: { id: 'г' }, figure: { side: 'party' } }], { grid, fog }), view([hero], { grid, fog, map: null }), 'Волк')).toEqual([]);
});

it('С-17. Пока мастер готовит другую сцену, её мобы и название игрокам не слышны', () => {
  const hero = { id: 'г', name: 'Мара', kind: 'hero' }, live = view([hero, wolf], { locationName: 'Белый Брод' }), shown = { image: 'рисунок', caption: 'Голем стережёт Соляной ход' };
  const gm = view([{ ...wolf, id: 'п1', name: 'Голем' }, { ...wolf, id: 'п2' }], { activeId: 'брод', locationId: 'ход', locationName: 'Соляной ход', prep: true, live, waves: [{ tokens: [{ ...wolf, id: 'п3', name: 'Рой' }] }] });
  expect(hiddenHeard(gm, live, 'Белый Брод, Соляной пёс')).toEqual([]);
  expect(hiddenHeard(gm, view([hero, { id: 'п2' }]), 'Соляной ход, Голем и Рой')).toEqual(['слышна скрытая фигура «Соляной пёс»', 'видно имя «Голем»', 'видно имя «Рой»', 'видно название сцены «Соляной ход»']);
  // Название ищется целым словом, и то же слово у показанной сцены или на показанной картинке не секрет.
  expect(hiddenHeard({ ...gm, locationName: 'Ход' }, live, 'Ходок')).toEqual([]);
  expect(hiddenHeard({ ...gm, locationName: 'Брод' }, live)).toEqual([]);
  expect(hiddenHeard({ ...gm, live: undefined, presentation: shown }, view([], { presentation: shown }))).toEqual([]);
  // Заставка: на экране ни одного имени.
  expect(hiddenHeard({ ...gm, live: undefined, curtain: true }, view([], { curtain: true, map: null }), 'Голем')).toEqual(['видно имя «Голем»']);
  // Туман готовящейся сцены ничего не говорит о карте показанной.
  expect(hiddenHeard({ ...gm, fog: '0' }, view([hero], { map: 'карта' }))).toEqual([]);
  // В сцене, где уже был бой, секретом остаётся только скрытое.
  expect(hiddenHeard({ ...gm, sceneStatus: 'done' }, view([hero]), 'Голем и Рой')).toEqual(['видно имя «Рой»']);
});

it('С-17. Экраны сверяются по месту, хитам, эффектам, кругу и ходу', () => {
  const gm = view([wolf], { initiative: { round: 2 }, turn: 'в1' });
  expect(disagreements(gm, view([wolf], { initiative: { round: 2 }, turn: 'в1' }))).toEqual([]);
  // На ТВ письмо: карты под ним нет, и сличать нечего.
  expect(disagreements(gm, { ...view([]), presentation: {} } as never)).toEqual([]);
  expect(disagreements(gm, view([{ ...wolf, x: 5, health: { current: 3, max: 11 } }], { initiative: { round: 1 }, turn: null }))).toHaveLength(4);
});

it('С-17. Телефоны и ТВ сверяются по очереди, открытым хитам, состояниям и своим эффектам', () => {
  const hero = { id: 'г', name: 'Мара', kind: 'hero', x: 1, y: 1, health: { current: 9, max: 9 } }, grey = { id: 'в1', name: 'Волк', kind: 'mob', x: 3, y: 4, health: { current: 1, max: 11 } };
  const farHero = { id: 'г', name: 'Мара', kind: 'hero', x: 1, y: 1 }, far = { id: 'в1', name: 'Волк', kind: 'mob', x: 3, y: 4 }, fight = (...order: string[]) => ({ initiative: { round: 1, order }, turn: 'г' });
  expect(disagreements(view([hero, grey], fight('г', 'в1')), view([farHero, far], fight('в1', 'г')))).toEqual(['очередь Волк, Мара, а у мастера Мара, Волк']);
  // Кого игрок не видит, того нет и в его очереди.
  const hidden = { ...grey, id: 'в2', name: 'Стрелок', hidden: true }, gone = { exiled: true, away: true, id: 'в3', name: 'Рой', kind: 'mob', x: 4, y: 0 };
  expect(disagreements(view([hero, grey, hidden, gone], fight('в2', 'г', 'в3', 'в1')), view([farHero, far, gone], fight('г', 'в3', 'в1')))).toEqual([]);
  expect(disagreements(view([hero, grey], fight('г')), view([farHero, far], { ...fight('г'), turn: 'в1' }))).toEqual(['ход не того: Волк, а у мастера Мара']);
  // Хиты моба игроки видят так, как открыл мастер.
  const open = (health: string, more = {}) => view([{ ...grey, reveal: { health }, ...more }]), told = (hp?: object, more = {}) => view([{ ...far, enemy: hp && { hp }, ...more }]);
  expect(disagreements(view([grey]), told({ mode: 'status', value: 'whole' }))).toHaveLength(1);
  expect(disagreements(open('status'), told({ mode: 'status', value: 'whole' }))).toEqual(['о хитах Волк сказано «цел», а по мастеру «ранен»']);
  expect(disagreements(open('exact'), told())).toHaveLength(1);
  for (const [health, hp] of [['status', { mode: 'status', value: 'wounded' }], ['bar', { mode: 'bar', percent: 10 }], ['exact', { mode: 'exact', current: 1, max: 11 }], ['hidden', undefined]] as const) expect(disagreements(open(health), told(hp))).toEqual([]);
  expect(disagreements(open('status', { defeated: true }), told({ mode: 'status', value: 'defeated' }))).toEqual(['Волк не повержен, а у мастера наоборот']);
  expect(disagreements(view([{ ...hero, health: { ...hero.health, temp: 5 } }]), view([hero]))).toEqual(['у Мара хиты 9/9, а у мастера 9/9 и временных 5']);
  // Состояния: главные без входящих в них, скрытое мастером не в счёт.
  const held = (...conditions: string[]) => ({ uid: 'э', name: 'Сбит с ног', conditions }), under = (...effects: object[]) => view([{ ...grey, effects }]);
  expect(disagreements(under(held('prone')), view([{ ...far, states: [] }]))).toEqual(['состояния Волк: ничего, а у мастера Лёжа']);
  expect(disagreements(under(), view([{ ...far, states: ['prone'] }]))).toHaveLength(1);
  expect(disagreements(under(held('paralyzed', 'incapacitated')), view([{ ...far, states: ['paralyzed'] }]))).toEqual([]);
  expect(disagreements(under({ ...held('prone'), hide: 'gm' }), view([far]))).toEqual([]);
  // Своя фигура: свой эффект обязан быть, вражеский показан одним состоянием под другим номером.
  const shield = { uid: 'щ', name: 'Щит', from: 'г', conditions: [] }, gm = view([{ ...hero, effects: [shield, { ...held('prone'), from: 'в1' }] }]);
  const phone = (...effects: object[]) => view([{ ...hero, effects, states: ['prone'] }], { self: 'г' });
  expect(disagreements(gm, phone(shield, { uid: 'другой', key: 'prone', name: 'Лёжа', conditions: ['prone'] }))).toEqual([]);
  expect(disagreements(gm, phone({ uid: 'ушёл', key: 'bless', name: 'Благословение', conditions: [] }))).toEqual(['на Мара «Благословение», а у мастера этого нет', 'на Мара нет «Щит», а у мастера есть']);
});

it('С-17. Пропавшая фигура замечена, а скрытое, туман и стена не тревожат', () => {
  const grid = { cols: 5, rows: 5 }, hero = { id: 'г', name: 'Мара', kind: 'hero', x: 1, y: 1 }, grey = { id: 'в1', name: 'Волк', kind: 'mob', x: 3, y: 4 };
  const miss = (gm: object[], seen: object[], more: object = {}, there: object = {}) => disagreements(view(gm, { grid, ...more }), view(seen, { grid, ...there }));
  expect(miss([hero, grey], [grey])).toEqual(['Мара не виден, а у мастера стоит на 1:1']);
  expect(miss([hero, grey], [hero])).toHaveLength(1);
  expect(miss([hero, { ...grey, hidden: true }], [hero])).toEqual([]);
  expect(miss([hero, { ...grey, away: true }], [hero])).toEqual([]);
  expect(miss([hero, grey], [hero], { fog: paintFog(fillFog(grid, true), grid, { kind: 'rect', points: [{ x: 3, y: 4 }, { x: 3, y: 4 }], radius: 0 }, false) })).toEqual([]);
  // В бою моб за стеной законно не виден: его клетка тёмная в маске этого экрана. Героя ТВ показывает всегда.
  const fight = { initiative: { round: 1, order: [] } }, dark = { ...fight, sightMask: fillFog(grid, false) };
  expect(miss([hero, grey], [hero], fight, dark)).toEqual([]);
  expect(miss([hero, grey], [hero], fight, fight)).toHaveLength(1);
  expect(miss([hero, grey], [], fight, dark)).toEqual(['Мара не виден, а у мастера стоит на 1:1']);
  expect(miss([hero, { ...hero, id: 'т', name: 'Торвальд' }], [hero], fight, { ...dark, self: 'г' })).toEqual([]);
});

it('С-17. Опоздавший кусок рисунка прежней сцены не ошибка, а нынешнего ошибка', () => {
  const text = 'ГМ: Failed to load resource: the server responded with a status of 404 (Not Found) /api/table/tiles/ход/0/0/0';
  expect([lateTile(text, view([], { art: { id: 'брод' } })), lateTile(text, view([], { art: { id: 'ход' } })), lateTile(text.replace('404', '500'), view([], { art: { id: 'брод' } })), lateTile('ГМ: сломалось', view([]))]).toEqual([true, false, false, false]);
});

it('Часть куска выбирают номерами, чужого номера нет', () => {
  expect([...chosenSteps(['2.1', '2.2', '2.3'], '2.2-2.3')]).toEqual(['2.2', '2.3']);
  expect(() => chosenSteps(['2.1'], '2.9')).toThrow('Шагов «2.9»');
});

// Сверка живёт рядом с запуском сцен. На домашней копии стола папки run нет.
const checker = join(import.meta.dirname, '../../../run/sim-check.mjs');
it.skipIf(!existsSync(checker))('С-16. Сверка без браузера ловит имя, кнопку, клетку и порядок шагов', async () => {
  const { simulation, wrongWords } = await import(checker), found: string[] = [], size = { heroes: 0, enemies: 0, deeds: 0, rounds: 0, waits: 0 } as Record<string, unknown>;
  const { prep, home, table, steps } = simulation({ bad: (text: string) => found.push(text), note() {}, near: () => '', cell: ({ x, y }: { x: number; y: number }) => x + ':' + y, hero() {}, act() {}, size, span: () => 1,
    book: (kind: string) => kind === 'wolf' ? { name: 'Волк', hp: 11 } : undefined, view: { tokens: [] }, phones: new Map(), stand: { gm: {}, tv: {} }, words: { mobs: ['wolf'], places: new Set() } });
  const step = (n: string, run: () => unknown, who = 'Мастер') => ({ n, who, does: 'дело', run });
  await steps.play({ name: 'К0', steps: [
    step('0.1', () => home.makeCampaign({}, 'Соль')), step('0.2', () => home.makeLocation({}, { name: 'Брод', cols: 5, rows: 5, enemies: [['wolf', { x: 1, y: 1 }]] })),
    step('0.4', () => prep.openScene({}, 'Брот')), step('0.3', () => home.makeLocation({}, { name: 'Склеп', cols: 5, rows: 5, enemies: [['volk', { x: 1, y: 1 }], ['wolf', { x: 7, y: 1 }]] })),
    step('0.5', () => table.sideTo({}, 'Волк', 'enemy')), step('0.6', () => table.beginFight({}), 'Рябой'),
  ] });
  expect(found).toEqual([expect.stringContaining('Шаг 0.3 стоит после 0.4'), 'Шаг 0.4: сцены «Брот» нет', 'Шаг 0.3: моба «volk» нет ни среди собранных, ни в бестиарии', 'Шаг 0.3: wolf: клетка 7:1 за краем поля 5 × 5',
    'Шаг 0.6: Начать бой: сбор на бой не объявлен', expect.stringContaining('Шаг 0.6: «Рябой» не мастер')]);
  // Целый кусок — полный бой. Часть куска короткая, пока дело в бою одно.
  expect(size.short).toBe(false);
  const was = process.argv[2], part = async (words: string, ...deeds: number[]) => {
    process.argv[2] = words;
    await steps.play({ name: 'К2', steps: ['2.1', '2.2', '2.3'].map((n, i) => ({ n, who: 'Мастер', does: 'дело', run: deeds[i] ? () => table.strikeAll() : () => home.curtain({}) })) });
    return size.short;
  };
  expect([await part('2.1-2.2', 0, 1), await part('2.1-2.2', 1, 1), await part('2.1-2.3', 0, 1)]).toEqual([true, false, false]);
  process.argv[2] = was!;
  expect(wrongWords(join(checker, '../..'), "part(page, 'show-menu'); page.locator('[data-part=shwo-menu]'); page.getByRole('button', { name: 'Начать бой' }); page.getByRole('button', { name: 'Начать драку' })", () => ''))
    .toEqual(['Части экрана «shwo-menu» ни на одном экране нет', 'Кнопки «Начать драку» ни на одном экране нет']);
});
