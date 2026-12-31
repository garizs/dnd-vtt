import { play } from './battle-play.ts';
import { randomInt } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid, maxGroup, type Command } from '@vtt/shared/table/protocol.ts';
import { portableCampaign } from '../src/archive.ts';
import { settleAside } from '../src/aside.ts';
import { freshHero, type Campaign } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { parseCampaign } from '../src/validate-campaign.ts';
import { profile as base, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, lastSave, gather, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const refused = (reason: string) => ({ type: 'reject', reason });
afterEach(() => { vi.useRealTimers(); random.mockReset(); });

const mira: HeroProfile = { ...base, characterId: 'mira', name: 'Мира', ac: 13, hp: { current: 40, max: 40, temp: 0 },
  slots: { max: [2, 0, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 0,
  spells: [{ id: 'shield', level: 1, classId: 'wizard', economy: 'reaction', concentration: false, attack: null, save: null, resourceId: null,
    fixedSlot: null, ritual: false, ritualOnly: false, feature: null }] };
const lev: HeroProfile = { ...base, characterId: 'lev', name: 'Лев', ac: 16, spells: [] };

/** Мира и Лев с телефонами, рядом волк. Время обрыва проматывается. */
async function table() {
  // Настоящее время тоже идёт: на нём запускается сам сервер.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  const path = database(), first = await setup(path);
  for (const t of [...first.gm.view.tokens]) ack(await first.gm.send({ type: 'remove', id: t.id }));
  const now = { app: first.app, gm: first.gm, tv: first.tv, key: first.key, mira: first.player, lev: await connect(first.app) };
  const join = async (client: Client, profile: HeroProfile, color: number) =>
    ack(await client.send({ type: 'join', code: first.code, name: profile.name, speed: 30, color: colors[color]!, profile }));
  const a = await join(now.mira, mira, 0), b = await join(now.lev, lev, 1), ids = { mira: a.id!, lev: b.id! };
  const put = async (id: string, x: number, y: number) => {
    const from = token(now.gm, id);
    if (from.x !== x || from.y !== y) ack(await now.gm.send({ type: 'move', id, turn: now.gm.view.turn, relocate: true, from: { x: from.x, y: from.y }, at: { x, y } }));
  };
  await put(ids.mira, 2, 4);
  await put(ids.lev, 2, 6);
  const add = async (x: number, y: number, more: object = {}) =>
    ack(await now.gm.send({ ...monsterDetails('wolf')!.mob, type: 'add', hidden: false, at: { x, y }, ...more })).id!;
  const wolf = await add(3, 4);
  const roll = async (id: string, total: number) => ack(await now.gm.send({ type: 'initiativeRoll', context: now.gm.view.locationId!, call: now.gm.view.initiativeCall!.id, id,
    previous: now.gm.view.initiativeCall!.entries[id]?.id ?? null, roll: { kind: 'physical', total } }));
  const finish = (more: object = {}) => now.gm.send({ type: 'finishInitiative', context: now.gm.view.locationId!, start: true, call: now.gm.view.initiativeCall!.id,
    revision: now.gm.view.initiativeCall!.revision, ...more });
  const game = {
    ids, wolf, put, add, roll, finish, path,
    get gm() { return now.gm; }, get tv() { return now.tv; }, get mira() { return now.mira; }, get lev() { return now.lev; },
    wait: (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000),
    aside: (on = true, client = now.gm, id = ids.mira) => client.send({ type: 'aside', id, on }),
    /** Телефон Миры пропал, и это уже заметили. */
    async lose() { await now.mira.close(); await game.wait(12); },
    async back() {
      now.mira = await connect(now.app);
      ack(await now.mira.send({ type: 'login', key: a.key! }));
    },
    /** Выбрать кампанию. Без номера: завести новую. */
    async open(id?: string) {
      const { version, name, rules } = now.gm.view.campaign!;
      const { statusCode } = await now.app.inject({ method: 'POST', url: '/api/table/campaigns', payload: id ? { kind: 'select', id } : { kind: 'create', name: name + ' 2', rules },
        headers: { authorization: 'Bearer ' + now.key, 'if-match': String(version) } });
      expect(statusCode).toBe(204);
    },
    /** Программу закрыли и открыли. Телефоны ещё не пришли. */
    async restart() {
      await now.app.close();
      Object.assign(now, await setup(path));
    },
    /** Бой по броскам. Без скольких-то бросков участники встают в конец. */
    async fight(scores: Record<string, number>) {
      await gather(now.gm);
      for (const [id, total] of Object.entries(scores)) await roll(id, total);
      ack(await finish());
    },
    advance: async () => ack(await now.gm.send({ type: 'advance', id: now.gm.view.turn!, revision: now.gm.view.initiative!.revision })),
    async bite(face: number, target = ids.mira) {
      dice(face);
      return play(now.gm, wolf, /укус/i, { targets: [target] });
    },
    /** Мастер отвечает за всех: последний выбор, у спасброска он один. */
    async answers() {
      for (let q; (q = now.gm.view.prompts?.[0]);) ack(await now.gm.send({ type: 'answerPrompt', id: q.to, prompt: q.id, choice: q.choices.at(-1)!.id, context: now.gm.view.locationId! }));
    },
    queue: () => [now.gm.view.turn, now.gm.view.initiative?.round, now.gm.view.initiative?.order],
    /** Номера сцен последнего сохранения, где герой стоит на карте. */
    stands: (id = ids.mira) => lastSave(path).scenes.filter(s => s.tokens.some(t => t.id === id && !t.away)).map(s => s.name),
    /** Запрещённое не меняет ни сохранения, ни экрана мастера. */
    async refuses(why: string, send: () => Promise<unknown>) {
      const before = lastSave(path);
      expect(await send()).toEqual(refused(why));
      expect(lastSave(path)).toEqual(before);
    },
  };
  return game;
}

it('убран посреди своего хода: ход у следующего, убран последний: новый раунд', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.fight({ [ids.lev]: 18, [ids.mira]: 14, [wolf]: 12 });
  await game.advance();
  expect(game.queue()).toEqual([ids.mira, 1, [ids.lev, ids.mira, wolf]]);
  const revision = gm.view.initiative!.revision;
  ack(await game.aside());
  expect(game.queue()).toEqual([wolf, 1, [ids.lev, wolf]]);
  expect([gm.view.initiative!.revision > revision, gm.view.initiative!.scores, gm.view.aside]).toEqual([true, { [ids.lev]: 18, [wolf]: 12 }, [ids.mira]]);
  // На карте её нет ни у кого, бой идёт без неё.
  for (const { view } of [game.tv, game.lev]) expect([view.tokens.map(t => t.name).sort(), view.aside]).toEqual([['Волк', 'Лев'], undefined]);
  expect(token(gm, ids.mira)).toMatchObject({ away: true, health: { current: 40, max: 40, temp: 0 } });
  expect(gm.view.log!.at(-1)).toMatchObject({ cause: 'aside', by: 'gm', name: 'Мира', notes: expect.arrayContaining(['Мира: не с нами']), locked: expect.any(String) });

  ack(await game.aside(false));
  await game.put(ids.mira, 2, 4);
  ack(await gm.send({ type: 'initiative', order: [ids.lev, wolf, ids.mira], scores: {}, revision: gm.view.initiative!.revision }));
  await game.advance();
  expect(gm.view.turn).toBe(ids.mira);
  ack(await game.aside());
  expect(game.queue()).toEqual([ids.lev, 2, [ids.lev, wolf]]);
  // Быстрая отмена берёт прежнюю правку. Ушедшей ход не возвращается.
  const last = gm.view.log!.findLast(e => e.cause === 'advance')!;
  expect(await gm.send({ type: 'undo', id: last.id })).toMatchObject({ ...refused('stale'), kept: [expect.stringContaining('Ход уже ушёл дальше')] });
  expect([gm.view.turn, token(gm, ids.mira).away]).toEqual([ids.lev, true]);
});

it('убран вне боя: за краем во всех сценах со всем своим, новые сцены и копии его не ставят', async () => {
  const game = await table(), { gm, ids } = game;
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [ids.mira], what: { condition: 'poisoned' }, until: [{ rest: 'long' }] } }));
  const home = gm.view.activeId!, cellar = ack(await gm.send({ type: 'createScene', name: 'Подвал', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id: home }));
  expect(game.stands()).toHaveLength(2);
  // Привычка удара вслед показана только у стоящего на поле.
  const { x: _x, y: _y, away: _away, chase: _chase, ...before } = token(gm, ids.mira), sheet = lastSave(game.path).sheets![ids.mira];
  ack(await game.aside());
  expect(game.stands()).toEqual([]);
  expect(token(gm, ids.mira)).toEqual({ ...before, x: 0, y: 0, away: true });
  expect(lastSave(game.path).sheets![ids.mira]).toEqual(sheet);

  ack(await gm.send({ type: 'createScene', name: 'Мост', music: null }));
  ack(await gm.send({ type: 'copyScene', id: gm.view.locationId! }));
  const { scenes } = lastSave(game.path);
  expect(scenes.map(s => [s.name, s.prep, s.tokens.filter(t => t.kind === 'hero' && !t.away).map(t => t.name)])).toEqual([
    [scenes[0]!.name, undefined, ['Лев']], ['Подвал', undefined, ['Лев']], ['Мост', undefined, ['Лев']], ['Мост (копия)', undefined, ['Лев']]]);
  // Убирают и возвращают там, где группа.
  await game.refuses('party', () => game.aside(false));
  ack(await gm.send({ type: 'showScene', id: cellar }));
  expect(token(gm, ids.mira).away).toBe(true);
  await game.refuses('stale', () => game.aside());
  await game.refuses('access', () => game.aside(true, game.lev, ids.lev));
  await game.refuses('access', () => game.aside(true, game.tv));
  ack(await game.aside(false));
  await game.refuses('stale', () => game.aside(false));
  expect(game.stands()).toHaveLength(4);
  expect([gm.view.aside, lastSave(game.path).aside]).toEqual([undefined, undefined]);
});

it.each([true, false])('расстановка его не ждёт и не бросает за него, герои на той же карте: %s', async stay => {
  const game = await table(), { gm, ids } = game;
  if (!stay) {
    const id = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
    ack(await gm.send({ type: 'selectScene', id, prep: true }));
    await game.add(9, 4);
  }
  const start = gm.view.locationId!;
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  ack(await game.aside());
  ack(await gm.send({ type: 'startScene', id: start }));
  expect(gm.view.muster!.heroes.map(h => h.name)).toEqual(['Лев']);
  expect(gm.view.initiativeCall!.waiting).toEqual([ids.lev]);
  await game.refuses('access', () => gm.send({ type: 'placeHero', id: ids.mira, at: { x: 1, y: 1 }, call: gm.view.muster!.call, context: gm.view.locationId! }));
  if (!stay) ack(await gm.send({ type: 'placeHero', id: ids.lev, at: { x: 2, y: 2 }, call: gm.view.muster!.call, context: gm.view.locationId! }));
  await game.roll(ids.lev, 15);
  ack(await game.finish());
  expect([gm.view.initiative!.order.includes(ids.mira), gm.view.initiative!.order.length, token(gm, ids.mira).away]).toEqual([false, 2, true]);
  expect(Object.keys(gm.view.initiative!.scores!)).not.toContain(ids.mira);
});

it('убран и возвращён посреди расстановки: снова выбирает место сам', async () => {
  const game = await table(), { gm, ids } = game;
  const id = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id, prep: true }));
  await game.add(9, 4);
  ack(await gm.send({ type: 'startScene', id }));
  const place = () => game.mira.send({ type: 'placeHero', id: ids.mira, at: { x: 2, y: 2 }, call: game.mira.view.muster!.call, context: game.mira.view.locationId! });
  ack(await place());
  await game.roll(ids.mira, 11);
  const { revision } = gm.view.initiativeCall!;
  ack(await game.aside());
  expect([gm.view.initiativeCall!.revision > revision, gm.view.initiativeCall!.entries[ids.mira]]).toEqual([true, undefined]);
  expect(game.mira.view.aside).toEqual([ids.mira]);
  expect(await place()).toEqual(refused('access'));
  ack(await game.aside(false));
  expect(gm.view.muster!.heroes.map(h => [h.name, h.state])).toEqual([['Мира', 'place'], ['Лев', 'place']]);
  ack(await place());
});

it('вопрос к нему и незаконченное действие с ним: сначала ответ', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.fight({ [wolf]: 18, [ids.mira]: 14, [ids.lev]: 12 });
  ack(await game.bite(12));
  expect(gm.view.prompts).toMatchObject([{ kind: 'reaction', to: ids.mira }]);
  await game.refuses('answer', () => game.aside());
  // Кого это не касается, того убрать можно.
  ack(await game.aside(true, gm, ids.lev));
  dice(5);
  ack(await game.aside(false, gm, ids.lev));
  await game.answers();
  ack(await game.aside());
  expect(game.queue()).toEqual([wolf, 1, [wolf, ids.lev]]);
});

it('решение о реакциях на его ход: сначала решение', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  await game.fight({ [ids.mira]: 18, [wolf]: 14, [ids.lev]: 12 });
  const { actions } = token(gm, ids.mira);
  ack(await game.mira.send({ type: 'move', id: ids.mira, turn: ids.mira, from: { x: 2, y: 4 }, at: { x: 0, y: 4 },
    revision: actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision, preview: { path: [{ x: 2, y: 4 }, { x: 1, y: 4 }, { x: 0, y: 4 }], cost: 10, risk: true } }));
  expect(gm.view.prompts).toMatchObject([{ kind: 'target', to: 'gm', choices: expect.arrayContaining([expect.objectContaining({ at: wolf })]) }]);
  expect(lastSave(game.path).scenes[0]!.waiting?.command).toMatchObject({ type: 'move', actor: ids.mira });
  await game.refuses('pending', () => game.aside());
});

it('вернулась кнопкой посреди боя: бросает заново и встаёт по итогу, ход и раунд прежние', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.fight({ [ids.lev]: 18, [ids.mira]: 20, [wolf]: 12 });
  await game.advance();
  ack(await game.aside());
  expect(game.queue()).toEqual([ids.lev, 1, [ids.lev, wolf]]);
  // Телефон Миры всё это время на связи: 11 на кости и 3 с листа.
  dice(11);
  ack(await game.aside(false));
  expect(game.queue()).toEqual([ids.lev, 1, [ids.lev, ids.mira, wolf]]);
  expect(gm.view.initiative!.scores).toEqual({ [ids.lev]: 18, [ids.mira]: 14, [wolf]: 12 });
  expect([token(gm, ids.mira).away, token(game.mira, ids.mira).away, game.mira.view.aside, game.stands().length]).toEqual([undefined, undefined, undefined, 1]);
  expect(gm.view.log!.at(-1)!.notes).toContain('Мира снова с нами');
});

it('живой телефон её не возвращает, обрыв дольше десяти секунд возвращает', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  ack(await game.aside());
  await game.wait(60);
  expect([game.stands(), game.mira.view.aside, token(game.mira, ids.mira).away]).toEqual([[], [ids.mira], true]);
  // Короткий обрыв ничего не меняет.
  await game.mira.close();
  await game.wait(5);
  await game.back();
  expect([game.stands(), game.mira.view.aside]).toEqual([[], [ids.mira]]);
  await game.fight({ [ids.lev]: 18, [wolf]: 12 });
  await game.lose();
  const entries = gm.view.log!.length;
  dice(11);
  await game.back();
  expect(game.queue()).toEqual([ids.lev, 1, [ids.lev, ids.mira, wolf]]);
  expect([game.stands().length, game.mira.view.aside, gm.view.log!.length, gm.view.log!.at(-1)]).toEqual([1, undefined, entries + 1,
    expect.objectContaining({ cause: 'aside', name: 'Мира', notes: ['Мира снова с нами'] })]);
});

it('телефон вернулся, а места на карте нет: ничего не изменилось, потом возвращает мастер', async () => {
  const game = await table(), { gm, ids, wolf } = game, { cols, rows } = defaultGrid;
  ack(await game.aside());
  // Всё поле занято: большие фигуры и по одному волку на остаток.
  const taken = new Set([token(gm, ids.lev), token(gm, wolf)].map(t => t.y * cols + t.x)), crowd: string[] = [];
  const count = cols * rows - taken.size;
  for (let left = count; left > 0; left -= maxGroup) {
    const free = [...Array(cols * rows).keys()].find(i => !gm.view.tokens.some(t => !t.away && t.x === i % cols && t.y === Math.floor(i / cols)))!;
    crowd.push(await game.add(free % cols, Math.floor(free / cols), { count: Math.min(maxGroup, left) }));
  }
  expect(gm.view.tokens.filter(t => !t.away)).toHaveLength(cols * rows);
  await game.fight({ [ids.lev]: 18, [wolf]: 12 });
  await game.lose();
  const before = lastSave(game.path);
  await game.back();
  expect([lastSave(game.path), game.mira.view.aside]).toEqual([before, [ids.mira]]);
  await game.refuses('fit', () => game.aside(false));
  ack(await gm.send({ type: 'remove', id: crowd[0]! }));
  ack(await game.aside(false));
  expect([game.stands().length, gm.view.aside, gm.view.initiative!.order.includes(ids.mira)]).toEqual([1, undefined, true]);
});

it('перезапуск: убрана, как была, а позже десяти секунд её возвращает телефон', async () => {
  const game = await table(), { ids } = game;
  ack(await game.aside());
  await game.restart();
  expect([game.gm.view.aside, game.stands()]).toEqual([[ids.mira], []]);
  // Для вернувшегося сразу это не обрыв.
  await game.back();
  expect(game.mira.view.aside).toEqual([ids.mira]);
  await game.restart();
  await game.wait(12);
  await game.back();
  expect([game.mira.view.aside, game.stands().length]).toEqual([undefined, 1]);
});

it('открывали другую кампанию и вернулись: телефон на связи её не вывел, список тот же', async () => {
  const game = await table(), { ids } = game, { id } = game.gm.view.campaign!;
  ack(await game.aside());
  await game.open();
  expect(game.gm.view.aside).toBeUndefined();
  await game.open(id);
  expect([game.gm.view.aside, game.mira.view.aside, game.stands()]).toEqual([[ids.mira], [ids.mira], []]);
});

it('архив туда и обратно: за краем, список тот же, чужой номер не принимается', async () => {
  const game = await table(), { ids } = game;
  ack(await game.aside());
  const pack = (change: Partial<Campaign> = {}) => parseCampaign(JSON.parse(JSON.stringify({ ...portableCampaign(lastSave(game.path)), ...change })));
  const back = pack();
  expect([back.aside, back.scenes.flatMap(s => s.tokens.filter(t => t.away).map(t => t.id))]).toEqual([[ids.mira], [ids.mira]]);
  expect(() => pack({ aside: [ids.mira, game.wolf] })).toThrow(/Некорректная кампания/);
  expect(() => pack({ aside: undefined })).toThrow(/Некорректная кампания/);
});

it('отдых её не ждёт, хотя телефон на связи', async () => {
  const game = await table(), { gm, ids } = game;
  ack(await game.aside());
  const call = (client: Client, id: string, change: Extract<Command, { type: 'rest' }>['change']) => client.send({ type: 'rest', id, change, context: client.view.locationId! });
  ack(await call(game.lev, ids.lev, { kind: 'call', what: 'short' }));
  const rows = () => Object.fromEntries(gm.view.rest!.heroes.map(h => [h.name, [h.state, h.byGm]]));
  expect([gm.view.rest!.phase, rows()]).toEqual(['rest', { Мира: ['done', true], Лев: ['ready', undefined] }]);
  // Вернулась посреди отдыха: дальше выбирает сама.
  ack(await game.aside(false));
  expect(rows()).toEqual({ Мира: ['ready', undefined], Лев: ['ready', undefined] });
  // Телефон остался только у неё, и это не «пропал роутер»: группа всё равно не ждёт.
  ack(await game.aside());
  expect(rows().Мира).toEqual(['done', true]);
});

it('бой ждал её хода: убрали, и он идёт дальше', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.fight({ [ids.lev]: 18, [ids.mira]: 14, [wolf]: 12 });
  await game.lose();
  await game.advance();
  expect(gm.view.hold).toMatchObject([{ id: ids.mira, why: 'turn' }]);
  ack(await game.aside());
  expect([gm.view.hold, gm.view.turn, lastSave(game.path).hold]).toEqual([undefined, wolf, undefined]);
});

it('отмена удара, сделанного раньше: хиты вернулись, герой за краем', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.fight({ [wolf]: 18, [ids.lev]: 14, [ids.mira]: 12 });
  await game.put(ids.lev, 2, 5);
  ack(await game.bite(19, ids.lev));
  await game.answers();
  const strike = gm.view.log!.at(-1)!;
  expect(token(gm, ids.lev).health!.current).toBeLessThan(60);
  ack(await game.aside(true, gm, ids.lev));
  ack(await gm.send({ type: 'undo', id: strike.id }));
  expect(token(gm, ids.lev)).toMatchObject({ away: true, health: { current: 60, max: 60, temp: 0 } });
  // Удалённая раньше локация возвращается уже без него.
  ack(await game.aside(false, gm, ids.lev));
  const id = ack(await gm.send({ type: 'createScene', name: 'Подвал', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  ack(await gm.send({ type: 'deleteScene', id }));
  const removed = gm.view.log!.at(-1)!;
  ack(await game.aside(true, gm, ids.lev));
  ack(await gm.send({ type: 'undo', id: removed.id }));
  expect([lastSave(game.path).scenes.length, game.stands(ids.lev)]).toEqual([2, []]);
});

it('места без команды и записи: герой из списка уходит из обеих сцен, очередь верна', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  ack(await gm.send({ type: 'createScene', name: 'Подвал', music: null }));
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  await game.fight({ [ids.mira]: 18, [ids.lev]: 14, [wolf]: 12 });
  const draft = lastSave(game.path), notes: string[] = [];
  draft.aside = [ids.mira, 'nobody'];
  expect(settleAside(draft, notes)).toBe(true);
  expect(draft.aside).toEqual([ids.mira]);
  expect(draft.scenes.map(s => s.tokens.filter(t => t.kind === 'hero' && !t.away).map(t => t.name))).toEqual([['Лев'], ['Лев']]);
  expect(draft.scenes[0]).toMatchObject({ turn: ids.lev, initiative: { round: 1, order: [ids.lev, wolf], scores: { [ids.lev]: 14, [wolf]: 12 } } });
  // Героя в сохранении не было: его кладут во все сцены и сразу убирают.
  const lone = lastSave(game.path), hero = lone.scenes[0]!.tokens.find(t => t.id === ids.mira)!;
  for (const scene of lone.scenes) scene.tokens = [...scene.tokens.filter(t => t !== hero && t.id !== ids.mira), freshHero(hero)];
  lone.aside = [ids.mira];
  expect(settleAside(lone)).toBe(true);
  expect(lone.scenes.map(s => s.tokens.find(t => t.id === ids.mira)!.away)).toEqual([true, true]);
  // Никого нет в списке, и менять нечего.
  const same = lastSave(game.path);
  expect(settleAside(same, notes)).toBe(true);
  expect(same).toEqual(lastSave(game.path));
});

it('кого нет на карте, того не достают ни удар, ни область, и клетку он не занимает', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.put(wolf, 1, 1);
  await game.fight({ [wolf]: 18, [ids.lev]: 14, [ids.mira]: 12 });
  ack(await game.aside());
  await game.refuses('access', () => game.bite(12));
  // За краем он записан в клетке A1.
  await game.put(ids.lev, 0, 0);
  await game.refuses('place', () => gm.send({ type: 'move', id: ids.mira, turn: gm.view.turn, relocate: true, from: { x: 0, y: 0 }, at: { x: 5, y: 5 } }));
  expect(token(gm, ids.lev)).toMatchObject({ x: 0, y: 0 });
});

it('удалили убранного героя, а локаций две: списка больше нет, отмена его возвращает', async () => {
  const game = await table(), { gm, ids } = game;
  ack(await gm.send({ type: 'createScene', name: 'Подвал', music: null }));
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  ack(await game.aside());
  ack(await game.aside(true, gm, ids.lev));
  ack(await gm.send({ type: 'remove', id: ids.mira }));
  expect([lastSave(game.path).aside, gm.view.aside]).toEqual([[ids.lev], [ids.lev]]);
  const removed = gm.view.log!.at(-1)!;
  ack(await gm.send({ type: 'remove', id: ids.lev }));
  expect([lastSave(game.path).aside, gm.view.aside]).toEqual([undefined, undefined]);
  // Отмена удаления возвращает его в список, и за краем он на всех картах. Новая карта появилась уже без него.
  ack(await gm.send({ type: 'createScene', name: 'Мост', music: null }));
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  ack(await gm.send({ type: 'undo', id: removed.id }));
  expect([gm.view.aside, lastSave(game.path).aside, game.stands()]).toEqual([[ids.mira], [ids.mira], []]);
  expect(lastSave(game.path).scenes.map(s => s.tokens.find(t => t.id === ids.mira)?.away)).toEqual([true, true, true]);
  ack(await game.aside(false));
  expect([gm.view.aside, game.stands().length]).toEqual([undefined, 3]);
});

it('отменили появление героя, которого потом убрали, а локация создана позже: списка больше нет', async () => {
  const game = await table(), { gm } = game;
  const id = ack(await gm.send({ type: 'addHero', at: { x: 0, y: 0 }, name: 'Кай', color: colors[3]!, speed: 30 })).id!, added = gm.view.log!.at(-1)!;
  ack(await gm.send({ type: 'createScene', name: 'Подвал', music: null }));
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  ack(await game.aside(true, gm, id));
  ack(await gm.send({ type: 'undo', id: added.id }));
  const { aside, scenes } = lastSave(game.path);
  expect([aside, scenes.filter(s => s.tokens.some(t => t.id === id))]).toEqual([undefined, []]);
});

it('сбор инициативы убранного героя не зовёт, а возвращённого зовёт снова', async () => {
  const game = await table(), { gm, ids } = game;
  ack(await game.aside());
  await gather(gm);
  expect([game.mira.view.aside, game.mira.view.initiativeCall]).toEqual([[ids.mira], undefined]);
  expect(game.lev.view.initiativeCall).toBeDefined();
  expect(gm.view.initiativeCall!.waiting).toEqual([ids.lev]);
  ack(await game.aside(false));
  expect(game.mira.view.initiativeCall).toMatchObject({ id: gm.view.initiativeCall!.id, entries: {} });
  // Убран уже посреди сбора.
  ack(await game.aside());
  expect(game.mira.view.initiativeCall).toBeUndefined();
  ack(await game.finish({ start: false }));
  // Расстановка на той же карте.
  ack(await gm.send({ type: 'startScene', id: gm.view.locationId! }));
  expect(game.mira.view.initiativeCall).toBeUndefined();
  expect(game.lev.view.initiativeCall).toBeDefined();
  ack(await game.aside(false));
  const { id: call } = game.mira.view.initiativeCall!;
  ack(await game.mira.send({ type: 'initiativeRoll', context: game.mira.view.locationId!, call, id: ids.mira, previous: null, roll: { kind: 'physical', total: 12 } }));
  expect(gm.view.initiativeCall!.entries[ids.mira]).toMatchObject({ total: 12 });
});

it('отмена удаления: герой снова не с нами, а не на карте', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.fight({ [wolf]: 18, [ids.mira]: 14, [ids.lev]: 12 });
  ack(await game.aside());
  ack(await gm.send({ type: 'remove', id: ids.mira }));
  const undo = () => gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id });
  expect(ack(await undo()).kept).toBeUndefined();
  expect([gm.view.aside, game.stands()]).toEqual([[ids.mira], []]);
  expect(gm.view.initiative!.order).toEqual([wolf, ids.lev]);
  // Отмену тоже можно отменить, и туда и обратно.
  ack(await undo());
  expect([gm.view.aside, gm.view.tokens.some(t => t.id === ids.mira)]).toEqual([undefined, false]);
  ack(await undo());
  expect([gm.view.aside, game.stands(), game.queue()]).toEqual([[ids.mira], [], [wolf, 1, [wolf, ids.lev]]]);
  dice(11);
  ack(await game.aside(false));
  expect(game.queue()).toEqual([wolf, 1, [wolf, ids.mira, ids.lev]]);
});

it('удалили посреди расстановки: кто выбирал место, встаёт на карту, а кто не с нами, остаётся за краем', async () => {
  const game = await table(), { gm, ids } = game;
  const id = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id, prep: true }));
  await game.add(9, 4);
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  ack(await gm.send({ type: 'addHero', at: { x: 0, y: 0 }, name: 'Кай', color: colors[3]!, speed: 30 }));
  ack(await game.aside());
  ack(await gm.send({ type: 'startScene', id }));
  const gone: string[] = [];
  for (const hero of [ids.mira, ids.lev]) {
    ack(await gm.send({ type: 'remove', id: hero }));
    gone.push(gm.view.log!.at(-1)!.id);
  }
  ack(await game.finish({ force: true }));
  for (const entry of gone) ack(await gm.send({ type: 'undo', id: entry }));
  expect([gm.view.aside, token(gm, ids.mira).away, token(gm, ids.lev).away]).toEqual([[ids.mira], true, undefined]);
  expect([gm.view.initiative!.order.includes(ids.mira), gm.view.initiative!.order.includes(ids.lev)]).toEqual([false, true]);
});
