import { play, answer } from './battle-play.ts';
import { randomInt, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { ActionChange } from '@vtt/shared/table/actions.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { fillFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';
import { inspection } from '../src/journal.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { ack, connect, database, framesOf, gather, setup } from './table-fixture.ts';
import { profile as base, token, type Client } from './battle-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const refused = (reason: string) => ({ type: 'reject', reason });

const spell = (id: string, level: number, rest: Partial<HeroProfile['spells'][number]> = {}) => ({ id, level, classId: 'wizard',
  economy: 'action' as const, concentration: false, attack: null, save: null, resourceId: null, fixedSlot: null, ritual: false,
  ritualOnly: false, feature: null, ...rest });
const mira: HeroProfile = { ...base, characterId: 'mira', name: 'Мира', ac: 13, hp: { current: 40, max: 40, temp: 0 },
  slots: { max: [2, 0, 1, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
  spells: [spell('shield', 1, { economy: 'reaction' }), spell('fireball', 3, { save: { ability: 'dex', dc: 15 } })] };
const lev: HeroProfile = { ...base, characterId: 'lev', name: 'Лев', ac: 16, spells: [], inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 0 };

const saving = inspection.saving!;
afterEach(() => { vi.useRealTimers(); random.mockReset(); inspection.saving = saving; });

/** Мира и Лев с телефонами, рядом волк. Время обрыва проматывается, записи на диск считаются. */
async function table() {
  // Настоящее время тоже идёт: на нём запускается сам сервер.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  const path = database(), first = await setup(path);
  let saves = 0;
  inspection.saving = snapshot => { saves++; saving(snapshot); };
  for (const t of [...first.gm.view.tokens]) ack(await first.gm.send({ type: 'remove', id: t.id }));
  const guest = await connect(first.app);
  const join = async (client: Client, profile: HeroProfile, color: number) =>
    ack(await client.send({ type: 'join', code: first.code, name: profile.name, speed: 30, color: colors[color]!, profile }));
  const a = await join(first.player, mira, 0), b = await join(guest, lev, 1), ids = { mira: a.id!, lev: b.id! };
  const now = { app: first.app, gm: first.gm, tv: first.tv, key: first.key, mira: first.player, lev: guest };
  const put = async (id: string, x: number, y: number) => {
    const from = token(now.gm, id);
    if (from.x !== x || from.y !== y) ack(await now.gm.send({ type: 'move', id, turn: now.gm.view.turn, relocate: true, from: { x: from.x, y: from.y }, at: { x, y } }));
  };
  await put(ids.mira, 2, 4);
  await put(ids.lev, 2, 6);
  const wolf = ack(await now.gm.send({ ...monsterDetails('wolf')!.mob, type: 'add', hidden: false, at: { x: 3, y: 4 } })).id!;
  const game = {
    ids, wolf, put, path, code: first.code,
    get app() { return now.app; }, get gm() { return now.gm; }, get tv() { return now.tv; }, get mira() { return now.mira; }, get lev() { return now.lev; },
    wait: (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000),
    saves: () => { const n = saves; saves = 0; return n; },
    /** Телефон пропал, и это уже заметили. */
    async lose(who: 'mira' | 'lev' = 'mira') { await now[who].close(); await game.wait(12); },
    async back(who: 'mira' | 'lev' = 'mira') {
      now[who] = await connect(now.app);
      ack(await now[who].send({ type: 'login', key: (who === 'mira' ? a : b).key! }));
    },
    /** Программу закрыли и открыли. Телефоны ещё не пришли. */
    async restart() {
      await now.app.close();
      const { app, gm, tv, key } = await setup(path);
      Object.assign(now, { app, gm, tv, key });
    },
    /** Выбрать кампанию. Без номера: завести новую. */
    async open(id?: string) {
      const { version, name, rules } = now.gm.view.campaign!;
      const { statusCode } = await now.app.inject({ method: 'POST', url: '/api/table/campaigns', payload: id ? { kind: 'select', id } : { kind: 'create', name: name + ' 2', rules },
        headers: { authorization: 'Bearer ' + now.key, 'if-match': String(version) } });
      expect(statusCode).toBe(204);
      return now.gm.view.campaign!.id;
    },
    turn: async (id: string | null) => ack(await now.gm.send({ type: 'turn', id })),
    bite: () => play(now.gm, wolf, /укус/i, { targets: [ids.mira] }),
    /** Волк ударил так, что «Щит» ещё спасает: у Миры вопрос. */
    async question() {
      await game.turn(wolf);
      dice(12);
      ack(await game.bite());
      expect(now.gm.view.prompts).toMatchObject([{ kind: 'reaction', to: ids.mira }]);
      return now.gm.view.prompts![0]!;
    },
    answer: (client: Client, choice: string, prompt = now.gm.view.prompts![0]!) =>
      client.send({ type: 'answerPrompt', id: prompt.to, prompt: prompt.id, choice, context: now.gm.view.locationId }),
    dash: (client: Client, id: string) => client.send({ type: 'action', id, change: { kind: 'dash' }, revision: token(now.gm, id).actions?.revision ?? 0,
      initiativeRevision: now.gm.view.initiative!.revision }),
    step: (client: Client, id: string) => { const { x, y, actions } = token(now.gm, id); return client.send({ type: 'move', id, turn: now.gm.view.turn,
      from: { x, y }, at: { x: x - 1, y }, revision: actions?.revision ?? 0, initiativeRevision: now.gm.view.initiative!.revision }); },
    without: (ids: string[], client = now.gm) => client.send({ type: 'without', ids }),
    /** Кого ждут и за кого ходит мастер. */
    state: () => [now.gm.view.hold?.map(h => h.name + ': ' + h.why), now.gm.view.without],
    /** Что лежит в последнем сохранении. */
    saved() {
      const db = new DatabaseSync(path, { readOnly: true });
      const { hold, without } = JSON.parse(String(db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!.snapshot));
      db.close();
      return [hold, without];
    },
  };
  return game;
}
const quiet = [undefined, undefined];

it('пропал не в свой ход: через десять секунд все видят «нет связи», бой идёт', async () => {
  const game = await table(), { gm, tv, lev, ids } = game, screens = [gm, tv, lev];
  await game.turn(game.wolf);
  const both = [{ id: ids.mira, name: 'Мира', on: true }, { id: ids.lev, name: 'Лев', on: true }];
  for (const { view } of [...screens, game.mira]) expect(view.links).toEqual(both);
  const frames = screens.map(framesOf), entries = gm.view.log!.length;
  game.saves();
  await game.mira.close();
  await game.wait(9);
  expect([screens.map(framesOf), game.saves()]).toEqual([frames, 0]);
  await game.wait(3);
  for (const { view } of screens) expect([view.links, view.hold]).toEqual([[{ ...both[0], on: false }, both[1]], undefined]);
  expect(gm.view.preview!.links).toEqual(tv.view.links);
  expect([game.saves(), gm.view.log!.length, game.state()]).toEqual([0, entries, quiet]);
  dice(2);
  ack(await game.bite());
  expect(gm.view.outcome!.results).toMatchObject([{ id: ids.mira, hit: false }]);
  await game.back();
  for (const { view } of [...screens, game.mira]) expect(view.links).toEqual(both);
});

it('короткий обрыв в свой ход: ни кадра, ни записи', async () => {
  const game = await table(), { gm, tv, lev, ids } = game;
  await game.turn(ids.mira);
  const frames = [gm, tv, lev].map(framesOf);
  game.saves();
  await game.mira.close();
  await game.wait(5);
  await game.back();
  await game.wait(20);
  expect([[gm, tv, lev].map(framesOf), game.saves(), game.state()]).toEqual([frames, 0, quiet]);
});

it('очередь дошла до пропавшей: бой ждёт, игроки не действуют, а лист работает; вернулась — идёт дальше сам', async () => {
  const game = await table(), { gm, tv, lev, ids } = game;
  await game.turn(game.wolf);
  await game.lose();
  await game.turn(ids.mira);
  expect(game.state()).toEqual([['Мира: turn'], undefined]);
  for (const { view } of [tv, lev]) expect(view.hold).toEqual([{ id: ids.mira, name: 'Мира' }]);
  const { sheet } = lev.view;
  expect(await lev.send({ type: 'battle', id: ids.lev, context: gm.view.locationId, card: 'предыдущий ход', revision: 0,
    initiativeRevision: gm.view.initiative!.revision, pick: { targets: [game.wolf] } })).toEqual(refused('waiting'));
  expect(await game.step(lev, ids.lev)).toEqual(refused('waiting'));
  expect(await game.dash(lev, ids.lev)).toEqual(refused('waiting'));
  ack(await lev.send({ type: 'health', id: ids.lev, revision: token(lev).healthRevision ?? 0, change: { kind: 'temp', amount: 4 } }));
  ack(await lev.send({ type: 'inventory', id: ids.lev, revision: lev.view.sheet!.revision, inventory: [], money: { ...sheet!.money!, gp: 4 } }));
  ack(await lev.send({ type: 'roll', visibility: 'public', roll: { kind: 'digital', formula: '1d20', mode: 'normal' } }));
  expect(game.state()[0]).toEqual(['Мира: turn']);

  await game.back();
  expect([game.state(), game.mira.view.hold, tv.view.hold, gm.view.turn]).toEqual([quiet, undefined, undefined, ids.mira]);
  ack(await game.dash(game.mira, ids.mira));
});

it('пропала посреди своего хода: ждут через десять секунд, а сделанное остаётся', async () => {
  const game = await table(), { gm, ids } = game;
  // Подальше от волка, чтобы шаг не ждал решения о реакции.
  await game.put(game.wolf, 9, 4);
  await game.turn(ids.mira);
  ack(await game.step(game.mira, ids.mira));
  ack(await game.dash(game.mira, ids.mira));
  const before = token(gm, ids.mira);
  await game.mira.close();
  await game.wait(9);
  expect(game.state()).toEqual(quiet);
  const entries = gm.view.log!.length;
  await game.wait(3);
  expect([game.state(), token(gm, ids.mira), gm.view.log!.length]).toEqual([[['Мира: turn'], undefined], before, entries]);
  expect(before).toMatchObject({ x: 1, y: 4, movement: { spent: 5 }, actions: { action: 'dash' } });
});

it('вопрос пропавшей сам за неё не отвечает, даже через час; вернулась — отвечает на тот же', async () => {
  const game = await table(), { gm, ids } = game;
  const prompt = await game.question();
  await game.lose();
  await game.wait(3600);
  const { slots, health, actions } = token(gm, ids.mira);
  expect([game.state(), gm.view.prompts, slots!.levels[0]!.current, health!.current, actions?.reaction ?? false]).toEqual([[['Мира: question'], undefined], [prompt], 2, 40, false]);
  await game.back();
  expect([game.state(), game.mira.view.prompts![0]!.id]).toEqual([quiet, prompt.id]);
  ack(await game.answer(game.mira, '0'));
  expect(gm.view.outcome!.results).toMatchObject([{ id: ids.mira, hit: false }]);
});

it('спросили двоих, одной нет: второй отвечает, не дожидаясь', async () => {
  const game = await table(), { gm, ids } = game;
  await game.put(ids.lev, 3, 5);
  await game.turn(ids.mira);
  for (const [client, id] of [[game.mira, ids.mira], [game.lev, ids.lev]] as const)
    ack(await client.send({ type: 'habit', id, dice: 'hand' }));
  dice(...Array(8).fill(3));
  ack(await play(game.mira, ids.mira, 'fireball', { point: { x: 4, y: 5 }, slot: 3 }));
  if (game.mira.view.prompts?.[0]?.kind === 'damage') ack(await game.answer(game.mira, 'roll'));
  expect(gm.view.prompts!.map(p => p.to).sort()).toEqual([ids.mira, ids.lev].sort());
  await game.lose();
  expect(game.state()).toEqual([['Мира: question'], undefined]);
  dice(14);
  ack(await game.answer(game.lev, 'roll', gm.view.prompts!.find(p => p.to === ids.lev)!));
  expect([game.state(), gm.view.prompts!.map(p => p.to)]).toEqual([[['Мира: question'], undefined], [ids.mira]]);
});

it('мастер продолжил без ожидания: ходит он, а вернувшуюся в следующий раз снова ждут', async () => {
  const game = await table(), { gm, tv, ids } = game;
  await game.turn(ids.mira);
  await game.lose();
  const entries = gm.view.log!.length;
  ack(await game.without([ids.mira]));
  expect(game.state()).toEqual([undefined, [ids.mira]]);
  expect(gm.view.log!.slice(entries)).toMatchObject([{ title: 'Бой без ожидания', about: 'Мира', by: 'gm' }]);
  expect([tv.view.hold, tv.view.without, game.lev.view.without]).toEqual([undefined, undefined, undefined]);
  ack(await game.dash(gm, ids.mira));
  await game.turn(game.wolf);
  await game.turn(ids.mira);
  expect(game.state()).toEqual([undefined, [ids.mira]]);
  await game.back();
  expect(game.state()).toEqual(quiet);
  await game.lose();
  expect(game.state()).toEqual([['Мира: turn'], undefined]);
});

it('без ожидания: только мастер, только в бою и только о тех, кого нет', async () => {
  const game = await table(), { ids, wolf } = game;
  await game.lose();
  expect(await game.without([ids.mira])).toEqual(refused('access'));
  await game.turn(wolf);
  await game.back();
  for (const who of [[ids.mira], [wolf], [randomUUID()]]) expect(await game.without(who)).toEqual(refused('stale'));
  await game.lose();
  // Один не подошёл — не меняется ничего.
  expect(await game.without([ids.mira, ids.lev])).toEqual(refused('stale'));
  expect(await game.without([ids.mira], game.lev)).toEqual(refused('access'));
  expect(game.state()).toEqual(quiet);
  ack(await game.without([ids.mira]));
  await game.turn(ids.mira);
  expect(game.state()).toEqual([undefined, [ids.mira]]);
});

it('мастер просто ответил или сходил за пропавшую: это и есть «без ожидания»', async () => {
  const game = await table(), { gm, ids } = game;
  await game.question();
  await game.lose();
  // Пока не принят ответ, менять хиты и позицию цели нельзя.
  expect(await gm.send({ type: 'health', id: ids.mira, revision: token(gm, ids.mira).healthRevision ?? 0, change: { kind: 'damage', amount: 1 } })).toEqual(refused('waiting'));
  expect(await gm.send({ type: 'move', id: ids.mira, turn: gm.view.turn, relocate: true, from: { x: 2, y: 4 }, at: { x: 2, y: 3 } })).toEqual(refused('waiting'));
  expect(game.state()).toEqual([['Мира: question'], undefined]);
  ack(await game.answer(gm, '0'));
  expect(game.state()).toEqual([undefined, [ids.mira]]);
  await game.back();
  await game.turn(ids.mira);
  await game.lose();
  expect(game.state()).toEqual([['Мира: turn'], undefined]);
  ack(await game.step(gm, ids.mira));
  expect(game.state()).toEqual([undefined, [ids.mira]]);
});

/** Мастер правит пометки героя: «Быстрая правка», «Снять «Лёжа»», пройденный путь. */
const fix = ({ gm, ids }: Awaited<ReturnType<typeof table>>, change: ActionChange) => gm.send({ type: 'action', id: ids.mira,
  revision: token(gm, ids.mira).actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision, change });

it('правка мастера ожидания не отменяет', async () => {
  const drags: ActionChange = { kind: 'conditions', conditions: { dragging: 'medium' }, fearSource: null };
  for (const changes of [[{ kind: 'reaction' }, { kind: 'restoreReaction' }], [drags], [{ kind: 'prone' }, { kind: 'upright' }]] satisfies ActionChange[][]) {
    const game = await table(), { ids, wolf } = game;
    await game.turn(wolf);
    await game.lose();
    for (const change of changes) ack(await fix(game, change));
    await game.turn(ids.mira);
    expect.soft(game.state(), changes[0]!.kind).toEqual([['Мира: turn'], undefined]);
  }
});

it('мастер закрыл свою скрытую проверку Миры, а её хода всё равно ждут', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.turn(wolf);
  ack(await game.mira.send({ type: 'habit', id: ids.mira, dice: 'hand' }));
  ack(await gm.send({ type: 'askCheck', ids: [ids.mira], skill: 'perception', dc: 12, secret: true }));
  // Игрок бросает сам, итог узнаёт один мастер.
  expect(gm.view.prompts).toMatchObject([{ kind: 'check', to: ids.mira }]);
  expect(game.mira.view.prompts).toMatchObject([{ kind: 'check', quiet: true }]);
  await game.lose();
  expect(game.state()).toEqual(quiet);
  ack(await game.answer(gm, 'roll'));
  await game.turn(ids.mira);
  expect(game.state()).toEqual([['Мира: turn'], undefined]);
});

it('правка пути и потраченного во время ожидания его не снимает, а рывок за неё снимает', async () => {
  const game = await table(), { gm, ids } = game;
  await game.put(game.wolf, 9, 4);
  await game.turn(ids.mira);
  ack(await game.step(game.mira, ids.mira));
  for (const kind of ['action', 'bonus', 'interact'] as const) ack(await fix(game, { kind }));
  await game.lose();
  for (const change of [{ kind: 'movement', spent: 0 }, { kind: 'restoreAction' }, { kind: 'restoreBonus' }, { kind: 'restoreInteract' }] satisfies ActionChange[]) {
    ack(await fix(game, change));
    expect.soft(game.state(), change.kind).toEqual([['Мира: turn'], undefined]);
  }
  ack(await game.dash(gm, ids.mira));
  expect(game.state()).toEqual([undefined, [ids.mira]]);
});

it('кого нет с начала боя, за того ходит мастер; то же в сцене, где бой уже идёт', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  await game.lose();
  expect(game.state()).toEqual(quiet);
  await game.turn(wolf);
  expect(game.state()).toEqual([undefined, [ids.mira]]);
  await game.turn(ids.mira);
  expect(game.state()).toEqual([undefined, [ids.mira]]);

  await game.back();
  const first = gm.view.locationId!, second = ack(await gm.send({ type: 'createScene', name: 'Лес', music: null })).id!;
  ack(await gm.send({ type: 'showScene', id: second }));
  await game.lose();
  // На показанной сцене боя нет: там никого не ждут.
  expect(game.state()).toEqual(quiet);
  ack(await gm.send({ type: 'showScene', id: first }));
  expect([gm.view.turn, game.state()]).toEqual([ids.mira, [undefined, [ids.mira]]]);
});

it('перезапуск посреди ожидания: ждут сразу, без новых десяти секунд', async () => {
  const game = await table(), { ids } = game;
  await game.turn(ids.mira);
  await game.lose();
  await game.restart();
  expect(game.state()).toEqual([['Мира: turn'], undefined]);
  expect(game.tv.view.hold).toEqual([{ id: ids.mira, name: 'Мира' }]);
  // Лев ещё не подключался, но и пропавшим пока не считается.
  expect(game.gm.view.links).toEqual([{ id: ids.mira, name: 'Мира', on: false }]);
  ack(await game.dash(game.gm, ids.mira));
  expect(game.state()).toEqual([undefined, [ids.mira]]);
  await game.wait(12);
  expect([game.state(), game.gm.view.links!.map(l => l.on)]).toEqual([[undefined, [ids.mira]], [false, false]]);
  await game.back();
  expect(game.state()).toEqual(quiet);

  // «За неё ходит мастер» тоже переживает перезапуск, а телефон так и не пришёл.
  await game.lose();
  ack(await game.without([ids.mira]));
  await game.restart();
  await game.wait(60);
  expect([game.state(), game.saved()]).toEqual([[undefined, [ids.mira]], [undefined, [ids.mira]]]);
});

it('ждать больше некого: удар с вопросом отменён, бой кончился, место закрыто', async () => {
  const game = await table(), { gm, ids } = game;
  await game.question();
  await game.lose();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect([game.state(), game.saved()]).toEqual([quiet, quiet]);
  await game.turn(ids.mira);
  expect(game.state()).toEqual([['Мира: turn'], undefined]);
  await game.turn(null);
  expect([game.state(), game.saved()]).toEqual([quiet, quiet]);
  await game.back();
  await game.turn(ids.mira);
  await game.lose();
  ack(await gm.send({ type: 'revoke', id: ids.mira }));
  expect([game.state(), gm.view.links]).toEqual([quiet, [{ id: ids.lev, name: 'Лев', on: true }]]);
});

it('героя без телефона, сбор инициативы и просьбу о проверке бой не ждёт', async () => {
  const game = await table(), { gm, ids, wolf } = game;
  const guest = ack(await gm.send({ type: 'addHero', name: 'Ума', speed: 30, color: colors[4]!, at: { x: 6, y: 6 } })).id!;
  await game.turn(wolf);
  ack(await gm.send({ type: 'askCheck', ids: [ids.mira], skill: 'perception', dc: 12, secret: false }));
  await game.lose();
  expect([game.state(), gm.view.prompts!.map(p => p.kind)]).toEqual([quiet, ['check']]);
  ack(await game.answer(gm, 'roll'));
  await game.turn(guest);
  expect(game.state()).toEqual(quiet);
  await game.turn(null);
  await gather(gm);
  expect(game.state()).toEqual(quiet);
});

it('другая кампания и обратно: ожидание уходит и возвращается вместе со своей', async () => {
  const game = await table(), { gm, ids } = game, first = gm.view.campaign!.id;
  await game.turn(ids.mira);
  await game.lose();
  const second = await game.open();
  expect(game.state()).toEqual(quiet);
  // Во второй кампании свой бой и своя пропавшая: «без ожидания».
  ack(await gm.send({ type: 'curtain', closed: false }));
  ack(await gm.send({ type: 'qr', show: true }));
  const player = await connect(game.app), { id } = ack(await player.send({ type: 'join', code: gm.view.invite!.slice(-4), name: 'Ума', speed: 30, color: colors[4]! }));
  await game.turn(id!);
  await player.close();
  await game.wait(12);
  ack(await game.without([id!]));
  await game.open(first);
  expect(game.state()).toEqual([['Мира: turn'], undefined]);
  await game.open(second);
  expect(game.state()).toEqual([undefined, [id]]);
  await game.wait(12);
  expect(game.state()).toEqual([undefined, [id]]);
  await game.open(first);
  await game.back();
  expect(game.state()).toEqual(quiet);
});

it('расстановка: о пропавшем телефоне знает и ТВ', async () => {
  const game = await table(), { gm, tv, lev, ids } = game;
  const crypt = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  ack(await gm.send({ type: 'zone', layer: 'entry', on: true, context: crypt, mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [{ x: 1, y: 3 }, { x: 3, y: 6 }], radius: 0 } }));
  ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: false, at: { x: 8, y: 4 } }));
  ack(await gm.send({ type: 'startScene', id: crypt }));
  expect(tv.view.muster!.heroes.map(h => h.name)).toEqual(['Мира', 'Лев']);
  // Места ещё не выбраны: на карте ТВ героев нет, есть только их имена.
  expect(tv.view.tokens.filter(t => t.kind === 'hero')).toEqual([]);
  const others = () => [gm.view, tv.view, lev.view, gm.view.preview!].map(v => v.links?.find(l => l.id === ids.mira));
  await game.lose();
  expect(others()).toEqual(Array(4).fill({ id: ids.mira, name: 'Мира', on: false }));
  await game.back();
  expect(others()).toEqual(Array(4).fill({ id: ids.mira, name: 'Мира', on: true }));
});

it('скрытого туманом чужие экраны в связи не видят, а ждать его могут', async () => {
  const game = await table(), { gm, tv, lev, ids } = game;
  await game.turn(ids.mira);
  // Закрыта одна клетка: та, где стоит Мира.
  const { x, y } = token(gm, ids.mira), cell = y * defaultGrid.cols + x, digits = [...fillFog(defaultGrid, true)];
  digits[cell >> 2] = (0xf & ~(8 >> cell % 4)).toString(16);
  ack(await gm.send({ type: 'fog', context: gm.view.locationId!, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask: digits.join('') }));
  await game.lose();
  for (const { view } of [tv, lev]) expect([view.links!.map(l => l.name), view.hold!.map(h => h.name)]).toEqual([['Лев'], ['Мира']]);
  expect(gm.view.links!.map(l => [l.name, l.on])).toEqual([['Мира', false], ['Лев', true]]);
});

it('героем владеет привидение: ходит мастер, игроку сказано только это, пропавшего игрока бой не ждёт', async () => {
  const game = await table(), { gm, mira, lev, ids } = game;
  const ghost = ack(await gm.send({ ...monsterDetails('ghost')!.mob, type: 'add', hidden: false, at: { x: 1, y: 4 } })).id!;
  await game.turn(ghost);
  dice(1);
  ack(await play(gm, ghost, 'Одержимость', { targets: [ids.mira] }));
  await game.turn(ids.mira);
  expect([gm.view.ruled, mira.view.ruled, lev.view.ruled]).toEqual([[ids.mira], [ids.mira], undefined]);
  expect(mira.view.battle?.some(row => row.id === ids.mira) ?? false).toBe(false);
  expect(gm.view.battle!.find(row => row.id === ids.mira)!.cards.some(card => !card.reason)).toBe(true);
  expect((await game.step(mira, ids.mira)).type).toBe('reject');
  await game.lose();
  expect(game.state()).toEqual(quiet);
  ack(await game.dash(gm, ids.mira));
  await game.back();
  await game.turn(ghost);
  ack(await play(gm, ghost, /Выйти/));
  // Стол спрашивает, где привидение появится рядом с телом.
  ack(await answer(gm, 'point', { point: { x: 1, y: 4 } }));
  await game.turn(ids.mira);
  expect([gm.view.ruled, game.mira.view.ruled]).toEqual([undefined, undefined]);
  expect(game.mira.view.battle?.some(row => row.id === ids.mira)).toBe(true);
});
