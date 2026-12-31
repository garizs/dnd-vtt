import { play } from './battle-play.ts';
import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { fallen } from '@vtt/shared/table/effects.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Area, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
/** Грани по порядку. Лишняя или недостающая кость — ошибка: значит, стол бросил не то, что ждали. */
async function thrown<T>(faces: number[], run: () => Promise<T>): Promise<T> {
  for (const face of faces) random.mockReturnValueOnce(face);
  const before = random.mock.calls.length, result = await run();
  expect(random.mock.calls.length - before, 'сколько костей брошено').toBe(faces.length);
  return result;
}
const at = (x: number, y: number): Cell => ({ x, y });
const refused = (reason: string) => ({ type: 'reject', reason });

const spell = (id: string, rest: Partial<HeroProfile['spells'][number]>) => ({ ...profile.spells[0]!, id, level: 1, save: null, ...rest });
const hp = { current: 30, max: 30, temp: 0 };
// Мира стреляет и знает «Щит», Лев держит «Щит веры». Ивар приходит без листа.
const mira: HeroProfile = { ...profile, characterId: 'mira', name: 'Мира', ac: 13, hp, spells: [spell('shield', { classId: 'wizard', economy: 'reaction' })] };
const lev: HeroProfile = { ...profile, characterId: 'lev', name: 'Лев', hp, attacks: [], spells: [spell('shield-of-faith', { economy: 'bonus', concentration: true })] };

/** Чего игроку и ТВ знать нельзя, ни именем поля, ни формулой урона. */
const secret = /"(?:dc|ac|creatureActs|heroTurn|heroCards|activeWeapons|stats|spent|wards|scores|dex|notes|undo|log|casts)":|\d[dк]\d/;
/** Номера случайны и сами бывают похожи на кости. */
const numbers = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|[\da-f]{32,}/g;
const open = new Set(['states', 'defeated', 'id', 'x', 'y', 'kind', 'color', 'figure', 'art', 'name', 'portrait', 'enemy']);
function hush(view: View) {
  // Свою фигуру, свой лист и кости своего вопроса игрок знает, а броски героев видит весь стол.
  const { sheet: _, battle, prompts, tokens, outcome, ...rest } = view, others = tokens.filter(t => t.id !== view.self);
  if (!view.self) expect(battle, 'карточки только у хозяина').toBeUndefined();
  const hero = (id: string) => tokens.some(t => t.id === id && t.kind === 'hero');
  const event = outcome && !hero(outcome.actor) && { ...outcome, results: outcome.results.map(row => hero(row.id) ? { ...row, save: undefined, after: row.after && { ...row.after, save: undefined } } : row) };
  const text = JSON.stringify([rest, others, event]).replace(numbers, '').replace(/"id":"[a-zA-Z0-9_-]{43}","name":/g, '"name":'), found = secret.exec(text);
  expect(found && text.slice(Math.max(0, found.index - 200), found.index + 100), 'чужое знание').toBeNull();
  for (const prompt of prompts ?? []) expect(prompt).not.toHaveProperty('dc');
  for (const other of others) for (const key of Object.keys(other)) {
    // Одно исключение: отметки спасбросков от смерти, только ТВ, только герой и только в его ход.
    if (key === 'deathSaves' && !view.self && other.kind === 'hero' && other.id === view.turn) continue;
    expect(open, 'поле чужой фигуры').toContain(key);
  }
}

it('первый живой бой: от сцены до победы', async () => {
  const path = database(), first = await setup(path);
  const now = { app: first.app, gm: first.gm, tv: first.tv, mira: first.player, ivar: await connect(first.app), lev: await connect(first.app) };
  const others = () => [now.tv, now.mira, now.ivar, now.lev];
  const seen = new Map<Client, number>();
  /** После каждого шага: всё новое, что ушло игрокам и на ТВ. Возвращает это же текстом. */
  function told(): string {
    return others().map(client => {
      const fresh = client.traffic.slice(seen.get(client) ?? 0);
      seen.set(client, client.traffic.length);
      for (const message of fresh) if (message.type === 'view') hush(message.view);
      return JSON.stringify(fresh);
    }).join('\n');
  }

  // 1. Группа на первой сцене, засада готова на второй.
  const join = async (client: Client, name: string, color: typeof colors[number], profile?: HeroProfile) =>
    ack(await client.send({ type: 'join', code: first.code, name, color, speed: 30, profile }));
  const seats = { mira: await join(now.mira, 'Мира', colors[0], mira), ivar: await join(now.ivar, 'Ивар', colors[1]), lev: await join(now.lev, 'Лев', colors[2], lev) };
  const [Mira, Ivar, Lev] = [seats.mira.id!, seats.ivar.id!, seats.lev.id!];
  ack(await play(now.lev, Lev, 'shield-of-faith', { slot: 1, targets: [Lev] }));
  expect(now.lev.view.sheet!.concentration).toEqual({ id: 'shield-of-faith', slot: 1 });
  const camp = now.gm.view.locationId!, draft = ack(await now.gm.send({ type: 'createScene', name: 'Засада', music: null })).id!;
  ack(await now.gm.send({ type: 'selectScene', id: draft, prep: true }));
  ack(await now.gm.send({ type: 'zone', layer: 'entry', on: true, context: draft, mapRevision: now.gm.view.mapRevision!,
    shape: { kind: 'rect', points: [at(1, 3), at(4, 7)], radius: 0 } }));
  for (const [kind, x, y, hidden] of [['veteran', 8, 3], ['hell-hound', 8, 4], ['wolf', 8, 6], ['wolf', 11, 7, true]] as const) {
    ack(await now.gm.send({ ...monsterDetails(kind)!.mob, type: 'add', at: at(x, y), hidden: !!hidden }));
  }
  expect(now.mira.view.locationId).toBe(camp);
  expect(told()).not.toContain('Ветеран');

  // 2–3. Герои выбирают места и бросают. Ветеран 21, гончая 19, Мира 17, Ивар 12, Лев 8, волки 5.
  await thrown([20, 18, 3], async () => ack(await now.gm.send({ type: 'startScene', id: draft })));
  const mob = (name: string, hidden = false) => now.gm.view.tokens.find(t => t.kind === 'mob' && t.name.startsWith(name) && !!t.hidden === hidden)!.id;
  const [veteran, hound, wolf, sneak] = [mob('Ветеран'), mob('Адская гончая'), mob('Волк'), mob('Волк', true)];
  const place = (client: Client, cell: Cell) => client.send({ type: 'placeHero', id: client.view.self!, at: cell, context: client.view.locationId, call: client.view.muster!.call });
  const roll = (client: Client, total: number) => client.send({ type: 'initiativeRoll', id: client.view.self!, context: client.view.locationId,
    call: client.view.initiativeCall!.id, previous: null, roll: { kind: 'physical', total } });
  ack(await place(now.mira, at(4, 4)));
  expect(await place(now.ivar, at(4, 4))).toEqual(refused('occupied'));
  ack(await place(now.ivar, at(1, 7)));
  ack(await place(now.lev, at(3, 4)));
  const start = () => now.gm.send({ type: 'finishInitiative', start: true, context: now.gm.view.locationId, call: now.gm.view.initiativeCall!.id, revision: now.gm.view.initiativeCall!.revision });
  ack(await roll(now.mira, 17));
  ack(await roll(now.ivar, 12));
  expect(await start()).toEqual(refused('unready'));
  ack(await roll(now.lev, 8));
  ack(await start());
  expect(now.gm.view).toMatchObject({ turn: veteran, initiative: { round: 1 } });
  expect(now.gm.view.initiative!.order.slice(0, 5)).toEqual([veteran, hound, Mira, Ivar, Lev]);
  expect(told()).not.toContain(sneak);

  const strike = (id: string, act: string, target: string, extra?: { targets: string[]; area: Area }) =>
    play(now.gm, id, 'mob:' + act, extra ? { point: extra.area.origin, direction: at(extra.area.origin.x - 1, extra.area.origin.y) } : { targets: [target] });
  const walk = (client: Client, id: string, to: Cell) => {
    const { x, y } = token(now.gm, id);
    return client.send({ type: 'move', id, turn: now.gm.view.turn, from: at(x, y), at: to, revision: actionsOf(token(now.gm, id)).revision, initiativeRevision: now.gm.view.initiative!.revision });
  };
  const next = (client: Client = now.gm) => client.send({ type: 'advance', id: now.gm.view.turn!, revision: now.gm.view.initiative!.revision });
  const answer = (client: Client, choice: string) => {
    const prompt = now.gm.view.prompts!.find(p => p.to === client.view.self)!;
    return client.send({ type: 'answerPrompt', id: prompt.to, prompt: prompt.id, choice, context: now.gm.view.locationId });
  };
  const hits = (id: string) => token(now.gm, id).health!.current;
  const canMultiattack = () => !!now.gm.view.battle?.find(r => r.id === veteran)?.cards.some(c => c.name === 'Мультиатака' && !c.reason);
  const multiattack = () => play(now.gm, veteran, 'Мультиатака');
  const word = () => now.gm.view.outcome!.results[0]!;

  // 4. Три удара ветерана. «Щит» останавливает первый и держит КД 18 до хода Миры. PHB RU, с. 288.
  ack(await walk(now.gm, veteran, at(5, 3)));
  await thrown([10], async () => ack(await multiattack()));
  expect(now.mira.view.prompts).toMatchObject([{ kind: 'reaction', by: veteran }]);
  expect(now.mira.view.prompts![0]!.label).toBe('Щит');
  for (const client of [now.tv, now.ivar, now.lev]) expect(client.view.prompts).toBeUndefined();
  expect(await next()).toEqual(refused('waiting'));
  const shield = now.mira.view.prompts![0]!.choices.find(c => !c.pass)!;
  await thrown([15, 5], async () => ack(await answer(now.mira, shield.id)));
  expect(hits(Mira)).toBe(30);
  const optional = now.gm.view.prompts![0]!;
  await thrown([2], async () => ack(await now.gm.send({ type: 'answerPrompt', context: now.gm.view.locationId,
    id: optional.to, prompt: optional.id, choice: optional.choices.find(c => !c.pass)!.id })));
  expect(now.gm.view.outcome!.results.map(r => r.hit)).toEqual([false, true, false]);
  expect([now.gm.view.outcome!.results[1]!.amount, hits(Mira), canMultiattack()]).toEqual([8, 22, false]);
  told();

  // 5. Одни кости огня на двоих, каждому свой спасбросок. Урон спрашивает концентрацию Льва.
  ack(await next());
  ack(await walk(now.gm, hound, at(5, 4)));
  const breath: Area = { kind: 'cone', origin: at(5, 4), size: 15, width: 5, angle: 180 };
  const answerHero = (by: Client, die: number) => by.send({ type: 'answerPrompt', id: by.view.self!,
    prompt: by.view.prompts![0]!.id, choice: 'roll', context: by.view.locationId, roll: { by: 'hand', faces: [die] } });
  const heroes = [now.mira, now.lev];
  for (const by of heroes) ack(await by.send({ type: 'habit', id: by.view.self!, dice: 'hand' }));
  await thrown([], async () => ack(await strike(hound, 'fire-breath', Mira, { targets: [], area: breath })));
  const waiting = new Set([Mira, Lev]);
  for (let i = 0; i < 2; i++) {
    const question = now.gm.view.prompts![0]!;
    expect(question).toMatchObject({ kind: 'save', dc: 12 });
    expect(waiting.delete(question.to)).toBe(true);
    await thrown(i ? [1, 2, 3, 4, 5, 6] : [], async () => ack(await answerHero(question.to === Mira ? now.mira : now.lev, question.to === Mira ? 12 : 2)));
  }
  expect(now.gm.view.prompts).toMatchObject([{ kind: 'save', to: Lev, dc: 10 }]);
  expect(now.mira.view.prompts).toBeUndefined();
  expect([hits(Mira), hits(Lev)]).toEqual([22, 30]);
  await thrown([15], async () => ack(await answer(now.lev, 'roll')));
  expect([hits(Mira), hits(Lev)]).toEqual([12, 9]);
  for (const by of heroes) ack(await by.send({ type: 'habit', id: by.view.self!, dice: 'table' }));
  expect(now.lev.view.sheet!.concentration).toEqual({ id: 'shield-of-faith', slot: 1 });
  told();

  // 6. Мира шагает и стреляет. Вплотную стоит не цель, а сосед, поэтому помеху она берёт сама. Волк погиб и ходов больше не получает.
  ack(await next());
  expect(now.gm.view.turn).toBe(Mira);
  ack(await walk(now.mira, Mira, at(4, 3)));
  expect(token(now.tv, Mira)).toMatchObject(at(4, 3));
  await thrown([10, 11, 7], async () => ack(await play(now.mira, Mira, 'bow', { targets: [wolf] })));
  expect(token(now.gm, wolf)).toMatchObject({ defeated: true, health: { current: 0 } });
  expect(token(now.tv, wolf).defeated).toBe(true);
  expect(await next(now.lev)).toEqual(refused('access'));
  ack(await next(now.mira));

  // 7. Телефон Ивара молчит, за него ходит ГМ.
  expect(now.gm.view.turn).toBe(Ivar);
  ack(await walk(now.gm, Ivar, at(1, 6)));
  ack(await now.gm.send({ type: 'action', id: Ivar, change: { kind: 'dash' }, revision: actionsOf(token(now.gm, Ivar)).revision, initiativeRevision: now.gm.view.initiative!.revision }));
  expect(token(now.ivar)).toMatchObject({ ...at(1, 6), actions: { action: 'dash' } });
  ack(await next());
  ack(await next(now.lev));
  // Волк, которого никто не видел: у игроков просто ход мастера.
  expect(now.gm.view.turn).toBe(sneak);
  expect(now.mira.view).toMatchObject({ turn: null, masterTurn: true });
  expect(told()).not.toContain(sneak);
  ack(await next());
  expect(now.gm.view).toMatchObject({ turn: veteran, initiative: { round: 2 } });

  // 10. Перезапуск посреди вопроса, ответ с того же места.
  await thrown([10], async () => ack(await strike(veteran, 'longsword', Mira)));
  const asked = now.gm.view.prompts!;
  told();
  await now.app.close();
  const again = await setup(path);
  Object.assign(now, { app: again.app, gm: again.gm, tv: again.tv, mira: again.player, ivar: await connect(again.app), lev: await connect(again.app) });
  for (const who of ['mira', 'ivar', 'lev'] as const) ack(await now[who].send({ type: 'login', key: seats[who].key! }));
  expect(now.gm.view.prompts).toEqual(asked);
  expect(now.mira.view.prompts).toMatchObject([{ id: asked[0]!.id, kind: 'reaction', label: 'Щит', by: veteran }]);
  expect(now.mira.view.prompts![0]!.strike).toEqual({ total: 15, armor: 13 });
  await thrown([5], async () => ack(await answer(now.mira, 'pass')));
  expect(word().attack?.total).toBe(15);
  expect([hits(Mira), canMultiattack()]).toEqual([4, false]);

  // 11. Отмена отдельного удара возвращает хиты и возможность всей мультиатаки.
  ack(await now.gm.send({ type: 'undo', id: now.gm.view.outcome!.id }));
  expect([hits(Mira), canMultiattack()]).toEqual([12, true]);
  told();

  // 8. Крит роняет Миру до 0. Её ход — спасбросок от смерти, 20 поднимает с 1 хитом. PHB RU, с. 197.
  await thrown([20], async () => ack(await strike(veteran, 'longsword', Mira)));
  await thrown([6, 6], async () => ack(await answer(now.mira, 'pass')));
  expect([hits(Mira), fallen(token(now.gm, Mira))]).toEqual([0, true]);
  expect(token(now.tv, Mira).states).toEqual(expect.arrayContaining(['unconscious']));
  // Огонь перезаряжается на 5–6: на 1 гончая остаётся с укусом. Лев падает и теряет «Щит веры».
  await thrown([1], async () => ack(await next()));
  ack(await walk(now.gm, hound, at(4, 4)));
  await thrown([15, 4, 3, 5], async () => ack(await strike(hound, 'bite', Lev)));
  expect(hits(Lev)).toBe(0);
  expect(now.lev.view.sheet!.concentration).toBeNull();
  await thrown([20], async () => ack(await next()));
  expect(now.gm.view.turn).toBe(Mira);
  expect([hits(Mira), fallen(token(now.gm, Mira))]).toEqual([1, false]);
  ack(await next(now.mira));
  await thrown([12], async () => ack(await next()));
  expect(now.lev.view.sheet!.deathSaves).toMatchObject({ ok: 1, fail: 0 });
  // The shared screen draws the marks in the hero's own turn and learns no hit points, the other phones learn nothing.
  expect(token(now.tv, Lev).deathSaves).toEqual({ ok: 1, fail: 0 });
  expect(token(now.mira, Lev)).not.toHaveProperty('deathSaves');
  for (const client of [now.tv, now.mira]) expect(token(client, Lev)).not.toHaveProperty('health');
  ack(await next(now.lev));
  ack(await next());
  ack(await next());
  told();

  // 9. Попадание вплотную по лежащему без сознания — крит, а на нуле это два провала. PHB RU, с. 197 и 292.
  expect(now.gm.view).toMatchObject({ turn: hound, initiative: { round: 3 } });
  await thrown([12, 8, 1, 1, 1, 1, 1, 1], async () => ack(await strike(hound, 'bite', Lev)));
  expect(word()).toMatchObject({ hit: true, critical: true });
  expect(token(now.gm, Lev).deathSaves).toMatchObject({ ok: 1, fail: 2 });
  expect(told()).not.toContain(sneak);

  // 12. Последний враг падает, слово говорит ГМ.
  for (const id of [sneak, veteran, hound]) {
    ack(await now.gm.send({ type: 'health', id, revision: token(now.gm, id).healthRevision ?? 0, change: { kind: 'damage', amount: 100 } }));
  }
  expect(now.gm.view.tokens.filter(t => t.kind === 'mob').every(t => t.defeated)).toBe(true);
  expect(now.gm.view.initiative, 'сам бой не кончается').toBeDefined();
  expect(now.tv.view.ending).toBeUndefined();
  ack(await now.gm.send({ type: 'turn', id: null, verdict: 'victory', context: now.gm.view.locationId, revision: now.gm.view.initiative!.revision,
    remove: [veteran, hound, wolf, sneak] }));
  for (const client of others()) expect(client.view).toMatchObject({ turn: null, ending: { verdict: 'victory' } });
  expect(now.gm.view.tokens.some(t => t.kind === 'mob')).toBe(false);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8001);
  ack(await now.gm.send({ type: 'move', id: Ivar, turn: null, relocate: true, from: at(1, 6), at: at(1, 5) }));
  for (const client of others()) expect(client.view.ending).toBeUndefined();
  clock.mockRestore();
  told();
});
