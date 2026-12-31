import { play, answer as respond } from './battle-play.ts';
import { scene as example } from '@garizs/dnd-core/data/examples';
import { onField } from './battle-place-fixture.ts';
import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { CustomPlace, PlaceChange } from '@vtt/shared/table/field.ts';
import { statesOf } from '@vtt/shared/table/effects.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { defaultGrid, type Cell, type Command } from '@vtt/shared/table/protocol.ts';
import { portableCampaign } from '../src/archive.ts';
import { holdOf } from './spell-fixture.ts';
import type { Campaign } from '../src/locations.ts';
import { handlers, type Ctx } from '../src/modules.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const same = (n: number, face: number) => Array<number>(n).fill(face);
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
/** Лава бьёт 10к10: 50 — это десять пятёрок. */
const lava = (...damage: number[]) => dice(...damage.flatMap(n => same(10, n / 10)));
const row = (y: number, ...xs: number[]): Cell[] => xs.map(x => ({ x, y }));
const refused = (reason: string) => ({ type: 'reject', reason });
const push = handlers.place!;
afterEach(() => { handlers.place = push; random.mockReset(); });

const step = (client: Client, id: string, at: Cell): Command => {
  const { x, y, actions } = token(client, id), { turn, initiative, initiativeRevision } = client.view;
  return { type: 'move', id, turn, from: { x, y }, at, context: client.view.locationId,
    ...(turn && { revision: actions?.revision ?? 0, initiativeRevision: initiativeRevision ?? initiative!.revision }),
    // Прямо по клеткам: сам стол повёл бы в обход, см. route-places.test.ts.
    waypoints: Array.from({ length: Math.max(0, Math.abs(at.x - x) - 1) }, (_, i) => ({ x: x + (i + 1) * Math.sign(at.x - x), y })) };
};
/** Лия в (2, 4), Ивар в (2, 6), гоблин в (3, 4). */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle(options), { gm, foe } = game;
  const place = (change: PlaceChange) => gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change });
  /** Прямо в черновик обычной команды: наложение заклинаний — не дело этого файла. */
  const run = async (work: (ctx: Ctx) => void) => {
    handlers.place = (_cmd, ctx) => { work(ctx); };
    ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', what: {preset:'smoke'}, cells: [{x:0,y:0}] } }));
    handlers.place = push;
  };
  return {
    ...game, place, run,
    hp: (id: string) => token(gm, id).health!.current,
    at: (id: string, client: Client = gm) => { const { x, y } = token(client, id); return [x, y]; },
    spent: (id: string) => token(gm, id).movement!.spent,
    states: (id: string) => statesOf(token(gm, id)),
    walk: async (id: string, x: number, y: number, by: Client = gm, extra: object = {}) => {
      if (by === game.player && !token(by,id).dice) ack(await by.send({type:'habit',id,dice:'hand'}));
      return by.send({ ...step(by,id,{x,y}),...extra } as Command);
    },
    shove: (id: string, x: number, y: number) => gm.send({ type: 'push', id, at: { x, y }, context: gm.view.locationId }),
    draw: async (preset: string, cells: Cell[], more: { dc?: number; secret?: true } = {}) => ack(await place({ kind: 'put', what: { preset }, cells, ...more })).id!,
    custom: async (what: CustomPlace, cells: Cell[]) => ack(await place({ kind: 'put', what: { custom: what }, cells })).id!,
    cast: (from: string, id: string, cells?: Cell[]) =>
      run(({ campaign, scene }) => onField(campaign, scene, from, id, cells)),
    undo: async (id = gm.view.undo!.id) => ack(await gm.send({ type: 'undo', id })),
    /** События на поле по порядку: что ударило и сколько вышло. */
    hits: (client: Client = gm) => events(client).filter(e => !e.undone && !e.waiting).flatMap(e=>e.results.map(r=>[e.label,r.amount])),
    log: () => gm.view.log!.map(({ title, notes }) => [title, ...notes ?? []]),
  };
}
const events = (client: Client) => client.traffic.flatMap(m => m.type === 'view' && m.view.outcome?.cause === 'place' ? [m.view.outcome] : []);
/** Клетки следа, который сейчас лежит на экране. */
const trail = (client: Client) => client.view.trail?.path.map(({ x }) => x);
const saved = (path: string): Campaign => {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return JSON.parse(String(db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!.snapshot)); } finally { db.close(); }
};
const fire = { name: 'Огонь', art: 'damage:fire', damage: { dice: '1d10', type: 'fire' } } as const;

it('M-9: каждая клетка лавы бьёт отдельно, выход и начало хода на чистой — нет, удар отменяется сам по себе', async () => {
  const { given, faces, after } = example('M-9'), hurts = (after.hurts as number[]).map(n => ['Лава', n]);
  const { gm, tv, foe, put, turn, walk, draw, hp, at, spent, hits, undo, log } = await table({ foe: { hp: given.hp } });
  await put(foe, 8, 4);
  await draw('lava', row(4, 9, 10, 11));
  await turn(foe);
  lava(...faces);
  ack(await walk(foe, 12, 4));
  expect([hits(), hits(tv), hp(foe), at(foe), spent(foe)]).toEqual([
    hurts, hurts, after.hp, [12, 4], 20]);
  expect(log().slice(-7).map(([title]) => title)).toEqual(['Перемещение', 'Место на поле', 'Перемещение', 'Место на поле', 'Перемещение', 'Место на поле', 'Перемещение']);
  await turn(foe);
  expect(hits()).toHaveLength(3);
  await undo(events(gm)[1]!.id);
  expect([hp(foe), at(foe)]).toEqual([90, [12, 4]]);
});

it('ТВ: след пути через лаву виден целиком', async () => {
  const { gm, tv, player, foe, put, turn, walk, draw, undo } = await table({ foe: { hp: 200 } });
  await put(foe, 8, 4);
  await draw('lava', row(4, 9, 10, 11));
  await turn(foe);
  lava(10, 10, 10);
  ack(await walk(foe, 12, 4));
  expect(trail(tv)).toEqual([8, 9, 10, 11, 12]);
  expect(gm.view.preview).toEqual(tv.view);
  expect(JSON.stringify(player.traffic)).not.toContain('"trail"');
  await undo();
  expect([trail(tv), gm.view.preview?.trail]).toEqual([undefined, undefined]);
});

it('ТВ: путь кончился на лаве — след есть', async () => {
  const { tv, foe, put, turn, walk, draw } = await table({ foe: { hp: 200 } });
  await put(foe, 8, 4);
  await turn(foe);
  ack(await walk(foe, 9, 4));
  expect(trail(tv)).toEqual([8, 9]);
  await draw('lava', row(4, 11));
  lava(10);
  ack(await walk(foe, 11, 4));
  expect(trail(tv)).toEqual([9, 10, 11]);
});

it('ТВ: после ответа игрока след начинается заново', async () => {
  const { tv, player, hero, foe, put, turn, walk, draw, answer } = await table();
  await put(foe, 9, 8);
  await draw('gas', row(4, 4));
  await turn(hero);
  ack(await walk(hero, 6, 4, player));
  expect(trail(tv)).toEqual([2, 3, 4]);
  dice(15);
  ack(await answer('roll'));
  expect(trail(tv)).toEqual([4, 5, 6]);
});

it('ТВ: одна клетка пути через лаву в тумане — следа нет, даже от открытых кусков после неё', async () => {
  const { gm, tv, foe, put, turn, walk, draw } = await table({ foe: { hp: 200 } });
  await put(foe, 8, 4);
  await draw('lava', row(4, 10, 11));
  const mask = paintFog(fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', points: [{ x: 9, y: 4 }], radius: 0 }, false);
  ack(await gm.send({ type: 'fog', mask, context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! }));
  await turn(foe);
  lava(10, 10);
  ack(await walk(foe, 12, 4));
  expect([token(tv, foe).x, tv.traffic.some(m => m.type === 'view' && m.view.trail)]).toEqual([12, false]);
});

it('M-23: толчок бьёт за клетку, без цены и реакций; начало хода и своя клетка — отдельно', async () => {
  const { given, faces: [first, second, start, next], after } = example('M-23');
  const { gm, foe, put, turn, walk, shove, draw, hp, at, spent, hits, log } = await table({ foe: { hp: given.hp } });
  // Рядом с Лией: своим ходом отсюда был бы удар вслед.
  await draw('lava', row(4, 4, 5, 6));
  await turn(foe);
  lava(first!, second!);
  ack(await shove(foe, 5, 4));
  expect([hp(foe), at(foe), spent(foe), gm.view.pendingMove]).toEqual([given.hp! - first! - second!, [5, 4], 0, undefined]);
  expect(log().slice(-4)).toEqual([['Толчок', 'Сдвинут чужой силой'], ['Место на поле'], ['Перемещение'], ['Место на поле']]);
  lava(start!);
  await turn(foe);
  expect(hp(foe)).toBe(given.hp! - first! - second! - start!);
  lava(next!);
  ack(await walk(foe, 6, 4));
  expect([hp(foe), spent(foe), hits().map(([, n]) => n)]).toEqual([after.hp, 5, after.hurts]);
  expect(gm.view.tokens.every(t => !t.actions?.reaction)).toBe(true);
  await put(foe, 9, 8);
  expect(hits()).toHaveLength(4);
});

it('M-24: герой упал на первой клетке и дальше не идёт', async () => {
  const { given, faces, after } = example('M-24');
  const { gm, player, hero, foe, put, turn, walk, draw, hp, at, spent, hits, log } = await table({ hp: { current: given.hp!, max: given.hp!, temp: 0 } });
  await put(foe, 9, 8);
  await draw('lava', row(4, 3, 4, 5));
  await turn(hero);
  lava(...faces);
  ack(await walk(hero, 6, 4, player));
  expect([hp(hero), at(hero), spent(hero), hits()]).toEqual([after.hp, [3, 4], 5, (after.hurts as number[]).map(n => ['Лава', n])]);
  expect(log().slice(-2)).toEqual([['Перемещение', 'Движение прервано'], ['Место на поле']]);
  await turn(foe);
  // Мастер тащит упавшего дальше: это чужая сила, до конца, и каждый урон на нуле — провал смерти.
  lava(20, 20);
  ack(await walk(hero, 6, 4, gm, { override: true }));
  expect([at(hero), spent(hero), hits().length, player.view.sheet!.deathSaves]).toEqual([[6, 4], 5, 3, { ok: 0, fail: 2 }]);
});

it('путь после решения о реакциях идёт по клеткам, с ценой каждой, и второй раз никого не спрашивает', async () => {
  const { gm, foe, turn, walk, draw, hp, at, spent, hits } = await table({ foe: { hp: 200 } });
  await draw('lava', row(4, 5, 6));
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  await turn(foe);
  ack(await walk(foe, 7, 4));
  const {request,exits}=gm.view.pendingMove!,guard=exits![0]!.id;
  expect([at(foe), hits()]).toEqual([[3, 4], []]);
  lava(50, 40);
  ack(await gm.send({type:'answerPrompt',id:'gm',prompt:request,choice:'choices',choices:[guard],context:gm.view.locationId}));
  expect([at(foe), spent(foe), hp(foe), hits().length, gm.view.pendingMove]).toEqual([[7, 4], 20, 110, 2, undefined]);
  expect(token(gm, guard).actions?.reaction).toBe(true);
});

it('во время спасброска переставить идущего можно после отмены, старый ответ не продолжит путь', async () => {
  const { gm, player, hero, foe, put, turn, walk, draw, undo, at } = await table();
  await put(foe, 9, 8);
  await draw('gas', row(4, 3, 4));
  await turn(hero);
  ack(await walk(hero, 5, 4, player));
  const prompt=player.view.prompts![0]!.id;
  expect(await gm.send({type:'move',id:hero,turn:hero,relocate:true,from:{x:3,y:4},at:{x:3,y:7}})).toEqual(refused('waiting'));
  expect(player.view.prompts![0]?.id).toBe(prompt);
  await undo(gm.view.combatUndo!);
  await put(hero, 3, 7);
  expect(await player.send({type:'answerPrompt',id:hero,prompt,choice:'roll',context:gm.view.locationId})).toEqual(refused('stale'));
  expect([at(hero), player.view.prompts]).toEqual([[3, 7], undefined]);
});

it('закрытое место, о котором герой не знал, останавливает его перед собой', async () => {
  const { gm, player, hero, foe, put, turn, walk, custom, place, at, spent } = await table();
  await put(foe, 9, 8);
  const uid = await custom({ name: 'Силовая стена', art: 'damage:force', closed: true }, [{ x: 4, y: 3 }, { x: 4, y: 4 }, { x: 4, y: 5 }]);
  ack(await place({ kind: 'secret', uid, on: true }));
  await turn(hero);
  ack(await walk(hero, 5, 4, player));
  expect([at(hero), spent(hero), player.view.field?.map(one => one.name), gm.view.field?.length]).toEqual([[3, 4], 5, ['Силовая стена'], 1]);
});

it('M-25: «Духовные стражи» — раз за ход и в начале хода, скорость падает сразу, отменённый вход считается заново', async () => {
  const { given, after } = example('M-25'), [whole, half] = after.hurts as number[];
  const { gm, hero, foe, put, turn, walk, cast, hp, at, spent, undo, hits, log } = await table({ foe: { hp: given.hp } });
  // Реакция Лии на гоблина рядом с ней не нужна: он только подходит.
  await put(foe, 7, 4);
  await cast(hero, 'spirit-guardians');
  await turn(foe);
  dice(6, 5, 5, 4);
  ack(await walk(foe, 3, 4));
  // Аура начинается со второго шага: там скорость стала 15, и хватило ещё на один.
  expect([hp(foe), at(foe), spent(foe)]).toEqual([given.hp! - whole!, [4, 4], 15]);
  expect(log().slice(-3)).toEqual([['Перемещение', 'Движение прервано'], ['Место на поле'], ['Перемещение']]);

  await turn(null);
  await put(foe, 6, 4);
  await turn(foe);
  dice(6, 5, 5, 4);
  ack(await walk(foe, 5, 4));
  expect(hp(foe)).toBe(given.hp! - 2 * whole!);
  await undo();
  await undo();
  expect([hp(foe), at(foe)]).toEqual([46, [6, 4]]);
  dice(6, 5, 5, 4);
  ack(await walk(foe, 3, 4));
  expect([hp(foe), at(foe), spent(foe)]).toEqual([32, [3, 4], 15]);
  dice(19, 5, 5, 4);
  await turn(foe);
  expect(hp(foe)).toBe(25);
  expect(hits().at(-1)).toEqual(['Духовные стражи', half]);
  expect(gm.view.outcome).toMatchObject({cause:'place',label:'Духовные стражи'});
  expect(gm.view.log!.at(-1)).toMatchObject({title:'Место на поле',name:'Лия'});
  expect(gm.view.log!.at(-1)?.outcome?.results[0]?.amount).toEqual(half);
});

it('M-26: «Шипы», о которых герой знает, бьют за каждую клетку', async () => {
  const { after } = example('M-26');
  const { player, hero, foe, put, turn, walk, cast, run, hp, at, hits } = await table();
  await put(foe, 9, 8);
  await cast(foe, 'spike-growth', row(4, 3, 4, 5));
  await run(({ scene }) => {
    scene.engine!.active = scene.engine!.active.map(area => area.kind === 'zone' ? { ...area, known:[hero] } : area);
  });
  expect(player.view.field?.map(one => one.name)).toContain('Шипы');
  await turn(hero);
  dice(2, 3, 1, 3, 3, 3);
  ack(await walk(hero, 5, 4, player));
  expect([hits().map(([, n]) => n), hp(hero), at(hero)]).toEqual([after.hurts, 60 - (after.total as number), [5, 4]]);
});

it('M-27: газ спрашивает героя на каждой клетке, пока не отравил, и отпускает на выходе; до ответа ход не передать', async () => {
  // Телосложение Лии +1.
  const { given, faces: [passed, failed], after } = example('M-27');
  const { gm, player, hero, foe, put, turn, walk, draw, answer, at, states } = await table();
  await put(foe, 9, 8);
  await draw('gas', row(4, 3, 4, 5));
  await turn(hero);
  ack(await walk(hero, 6, 4, player));
  expect(at(hero)).toEqual([3, 4]);
  expect(player.view.prompts).toMatchObject([{ kind: 'save', to: hero, label: 'Ядовитый газ', ability: 'con', plan: {} }]);
  expect(player.view.prompts![0]).not.toHaveProperty('dc');
  expect(gm.view.prompts![0]).toMatchObject({ dc: given.dc });
  expect(await gm.send({ type: 'turn', id: foe })).toEqual(refused('waiting'));
  dice(passed! - 1);
  ack(await answer('roll'));
  expect([at(hero), states(hero), player.view.prompts?.length]).toEqual([[4, 4], [], 1]);
  dice(failed! - 1);
  ack(await answer('roll'));
  // Третья клетка ничего не добавит, на чистой отравление снято.
  expect([at(hero), states(hero), player.view.prompts]).toEqual([[6, 4], [], undefined]);
  const asked = player.traffic.flatMap(m => m.type==='view' ? (m.view.prompts ?? []).filter(p=>p.kind==='save').map(p=>p.id) : []);
  expect(new Set(asked).size).toEqual(after.asked);
  expect(events(player).filter(e => !e.waiting)).toHaveLength(after.asked as number);
});

it('два места бьют на одной клетке: до ответа отменяется весь шаг, после — каждый удар отдельно', async () => {
  const { gm, player, hero, foe, put, turn, walk, draw, answer, at, hp, undo, log } = await table();
  await put(foe, 9, 8);
  await draw('lava', row(4, 3));
  await draw('gas', row(4, 3));
  await turn(hero);
  lava(20);
  ack(await walk(hero, 4, 4, player));
  expect([at(hero), player.view.prompts?.map(p => p.label)]).toEqual([[3, 4], ['Ядовитый газ']]);
  // Удар лавы уже виден на экранах, хотя шаг ещё ждёт спасброска.
  expect(events(player).filter(e => !e.waiting).map(e => e.label)).toEqual(['Лава']);
  // Отмена, пока вопрос открыт, забирает шаг целиком.
  await undo(gm.view.combatUndo!);
  expect([at(hero), hp(hero), player.view.prompts]).toEqual([[2, 4], 60, undefined]);

  lava(20);
  ack(await walk(hero, 4, 4, player));
  dice(1);
  ack(await answer('roll'));
  expect([at(hero), hp(hero), log().slice(-4).map(([title]) => title)]).toEqual([[4, 4], 40, ['Перемещение', 'Место на поле', 'Место на поле', 'Перемещение']]);
  // Каждое последствие снимается само: рана ушла, фигура дошла.
  await undo(events(gm).findLast(e => e.label === 'Лава')!.id);
  expect([at(hero), hp(hero), gm.view.log!.filter(e => e.undone).length]).toEqual([[4, 4], 60, 1]);
});

it('стол закрыли на вопросе посреди пути: клетка не повторяется и не теряется', async () => {
  const path = database(), { app, login, player, hero, foe, put, turn, walk, draw, at } = await table({ path });
  await put(foe, 9, 8);
  await draw('gas', row(4, 3, 4));
  await turn(hero);
  ack(await walk(hero, 5, 4, player));
  await app.close();
  const next = await setup(path), phone = await connect(next.app);
  ack(await phone.send({ type: 'login', key: login.key! }));
  const reply = async (face: number) => {
    dice(face);
    ack(await phone.send({ type: 'answerPrompt', id: hero, prompt: phone.view.prompts![0]!.id, choice: 'roll', context: next.gm.view.locationId }));
  };
  expect(at(hero, next.gm)).toEqual([3, 4]);
  await reply(15);
  expect(at(hero, next.gm)).toEqual([4, 4]);
  await reply(15);
  expect([at(hero, next.gm), token(next.gm, hero).movement!.spent]).toEqual([[5, 4], 15]);
  expect(saved(path).scenes.some(s => s.waiting)).toBe(false);
});

it('скрытая лава останавливает героя на первой клетке, и с этой минуты её видят все', async () => {
  const { gm, tv, player, guest, hero, foe, put, turn, walk, draw, at, spent, log } = await table();
  await put(foe, 9, 8);
  await draw('lava', row(4, 3, 4, 5), { secret: true });
  await turn(hero);
  lava(20);
  expect(await walk(hero, 6, 4, player)).toEqual({ type: 'ack' });
  expect([at(hero), spent(hero)]).toEqual([[3, 4], 5]);
  expect(log()).toContainEqual(['Перемещение', 'Движение прервано']);
  expect([gm, player, guest, tv].map(client => client.view.field?.map(one => one.name))).toEqual([['Лава'], ['Лава'], ['Лава'], ['Лава']]);
  expect(gm.view.field![0]).not.toHaveProperty('secret');
  // Теперь он идёт по ней сознательно.
  lava(10, 10);
  ack(await walk(hero, 6, 4, player));
  expect(at(hero)).toEqual([6, 4]);
});

// Решение владельца от 26 декабря, docs/decisions.md. Числа ловушки: SRD 5.1, раздел «Ловушки».
it('ловушка вне боя: провал ранит и останавливает, успех не ранит, а видят её после броска все; отмена шага прячет снова', async () => {
  const { gm, tv, player, guest, hero, friend, foe, put, walk, draw, answer, undo, hp, at } = await table();
  await put(foe, 9, 8);
  const uid = await draw('trap', row(4, 4), { secret: true }), out = [player, guest, tv];
  const seen = () => [gm, ...out].map(client => client.view.field?.map(one => one.name));
  const unknown = () => { for (const client of out) expect(JSON.stringify(client.traffic)).not.toMatch(new RegExp('Ловушка|"field"|2к10|' + uid)); };
  expect(gm.view.field).toMatchObject([{ secret: true, dc: 12, note: 'Каждая клетка: спасбросок ЛОВ, Сл 12, при провале 2к10 колющего урона' }]);
  // Игрок подходит вплотную. О том, что впереди, ему не сказано ничего.
  ack(await walk(hero, 3, 4, player));
  unknown();
  ack(await walk(hero, 6, 4, player));
  expect([at(hero), player.view.prompts]).toMatchObject([[4, 4], [{ kind: 'save', to: hero, label: 'Ловушка', ability: 'dex' }]]);
  expect(player.view.prompts![0]).not.toHaveProperty('dc');
  dice(8, 7, 6);
  ack(await answer('roll'));
  // 8 + 3 против 12.
  expect([hp(hero), at(hero), player.view.prompts ?? []]).toEqual([47, [4, 4], []]);
  expect(seen()).toEqual([['Ловушка'], ['Ловушка'], ['Ловушка'], ['Ловушка']]);
  expect(gm.view.field![0]).not.toHaveProperty('secret');
  for (const client of out) for (const key of ['secret', 'known', 'dc', 'note']) expect(client.view.field![0]).not.toHaveProperty(key);
  // Снята рана, но не шаг: ловушка ещё открыта. Снят и шаг — снова не знает никто.
  const back = () => undo(gm.view.log!.findLast(e => !e.undone && !e.undoes)!.id);
  await back();
  expect([hp(hero), at(hero), seen()]).toEqual([60, [4, 4], Array(4).fill(['Ловушка'])]);
  await back();
  expect([at(hero), seen(), gm.view.field![0]!.secret]).toEqual([[3, 4], [['Ловушка'], undefined, undefined, undefined], true]);
  ack(await walk(hero, 6, 4, player));
  dice(9);
  ack(await answer('roll'));
  expect([hp(hero), at(hero), seen()]).toEqual([60, [4, 4], [['Ловушка'], ['Ловушка'], ['Ловушка'], ['Ловушка']]]);
  // Второй герой видит её и идёт сознательно, останавливать его незачем.
  await put(hero, 4, 7);
  await put(friend, 3, 4);
  ack(await walk(friend, 6, 4, guest));
  // Листа у Ивара нет: спасбросок бросают руками, исход отмечает мастер.
  ack(await respond(gm, 'Успех'));
  expect(at(friend)).toEqual([6, 4]);
});

it('ловушка в бою: шаг в неё стоит как обычный, в начале хода она молчит', async () => {
  const { player, hero, foe, put, turn, walk, draw, answer, spent, at } = await table();
  await put(foe, 9, 8);
  await draw('trap', row(4, 3, 4), { secret: true });
  await turn(hero);
  ack(await walk(hero, 6, 4, player));
  dice(5, 1, 1);
  ack(await answer('roll'));
  expect([at(hero), spent(hero)]).toEqual([[3, 4], 5]);
  await turn(hero);
  expect(player.view.prompts ?? []).toEqual([]);
});

it('своя ловушка на 4к10 в бою бьёт один раз', async () => {
  const { player, hero, foe, put, turn, walk, place, answer, hp } = await table();
  await put(foe, 9, 8);
  ack(await place({ kind: 'put', what: { custom: { name: 'Ловушка 4к10', art: 'damage:poison', damage: { dice: '4d10', type: 'poison' }, save: { ability: 'con', dc: 15 }, trap: true } }, cells: row(4, 3), secret: true }));
  await turn(hero);
  ack(await walk(hero, 5, 4, player));
  dice(2, 5, 5, 5, 5);
  ack(await answer('roll'));
  expect(hp(hero)).toBe(40);
  await turn(foe);
  await turn(hero);
  expect(player.view.prompts ?? []).toEqual([]);
});

it('ловушка в клетке союзника: ZIP собирается и открывается с теми же клетками, пока герой ждёт спасброска, когда он там упал и когда его подняли', async () => {
  const { app, gm, key, player, hero, friend, foe, put, walk, draw, answer, health, hp, at } = await table({ hp: { current: 1, max: 60, temp: 0 } });
  const call = async (payload: object | Buffer, suffix = '') => {
    const answer = await app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload, headers: { authorization: 'Bearer ' + key,
      'if-match': String(gm.view.campaign!.version), 'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
    expect(answer.statusCode, answer.body).toBe(suffix === '/export' ? 200 : 204);
    return answer.rawPayload;
  };
  const places = () => gm.view.tokens.map(({ id, x, y, health, defeated }) => ({ id, x, y, current: health?.current, defeated }));
  /** Выгрузить, открыть копию, сравнить и вернуться к игре. */
  const copied = async () => {
    const { id } = gm.view.campaign!, before = places(), known = gm.view.campaigns!.map(game => game.id);
    const provisional=!!gm.view.prompts?.length;
    await call(await call({ kind: 'export' }, '/export'), '/import');
    await call({ kind: 'select', id: gm.view.campaigns!.find(game => !known.includes(game.id))!.id });
    // В копии без незавершённой команды остаётся последняя подтверждённая клетка.
    expect(places()).toEqual(before.map(t=>t.id===hero && provisional ? {...t,x:2} : t));
    // Из общей клетки в копии можно уйти.
    ack(await walk(friend, 4, 5));
    await call({ kind: 'select', id });
    expect([at(hero), at(friend)]).toEqual([[4, 4], [4, 4]]);
  };
  await put(foe, 9, 8);
  await put(friend, 4, 4);
  await draw('trap', row(4, 4, 5));
  ack(await walk(hero, 6, 4, player));
  expect([at(hero), at(friend), gm.view.prompts]).toMatchObject([[4, 4], [4, 4], [{ kind: 'save', to: hero, label: 'Ловушка' }]]);
  await copied();
  expect(gm.view.prompts).toHaveLength(1);
  dice(1, 5, 5);
  ack(await answer('roll', gm));
  expect([hp(hero), at(hero)]).toEqual([0, [4, 4]]);
  await copied();
  ack(await health(hero, { kind: 'heal', amount: 5 }));
  await copied();
});

it('моб погиб в клетке другого моба: такая партия тоже проходит проверку архива', async () => {
  const path = database(), { gm, foe, put, turn, walk, draw, at } = await table({ path });
  await put(foe, 9, 8);
  const other = ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: false, at: { x: 10, y: 8 } })).id!;
  await draw('lava', row(8, 10));
  await turn(foe);
  lava(50);
  ack(await walk(foe, 11, 8));
  expect([at(foe), at(other), token(gm, foe).defeated]).toEqual([[10, 8], [10, 8], true]);
  const { tokens } = portableCampaign(saved(path)).scenes[0]!;
  expect(tokens.filter(t => t.x === 10 && t.y === 8).map(t => t.id).sort()).toEqual([foe, other].sort());
});

it('живой моб застрял в клетке другого: аура отняла скорость посреди прохода, и такая партия тоже проходит проверку архива', async () => {
  const path = database(), { gm, hero, foe, put, turn, walk, cast, at } = await table({ path, foe: { hp: 200 } });
  await put(foe, 9, 4);
  const other = ack(await gm.send({ ...monsterDetails('goblin')!.mob, hp: 200, type: 'add', hidden: false, at: { x: 5, y: 4 } })).id!;
  await cast(hero, 'spirit-guardians');
  await turn(foe);
  ack(await walk(foe, 4, 4));
  expect([at(foe), at(other), token(gm, foe).defeated, gm.view.prompts]).toEqual([[5, 4], [5, 4], undefined, undefined]);
  const { tokens } = portableCampaign(saved(path)).scenes[0]!;
  expect(tokens.filter(t => t.x === 5 && t.y === 4).map(t => t.id).sort()).toEqual([foe, other].sort());
});

it('гость без листа тоже открывает ловушку всем, моб — никому, туман закрывает её и открытую, а перезапуск ничего не прячет', async () => {
  const path = database(), { app, gm, tv, player, guest, friend, foe, put, walk, draw } = await table({ path }), out = [player, guest, tv];
  await put(foe, 8, 8);
  const uid = await draw('trap', row(8, 9), { secret: true });
  dice(1, 5, 5);
  ack(await walk(foe, 10, 8));
  expect(events(gm)).toMatchObject([{ label: 'Ловушка', private: true }]);
  expect(gm.view.field).toMatchObject([{ uid, secret: true }]);
  for (const client of out) expect(JSON.stringify(client.traffic)).not.toMatch(new RegExp('Ловушка|' + uid));

  await draw('trap', row(6, 3), { secret: true });
  ack(await walk(friend, 3, 6, guest));
  // Бонуса гостя стол не знает, поэтому исход решает мастер, а ловушка уже открыта.
  expect(gm.view.prompts).toMatchObject([{kind:'choose',to:'gm',label:expect.stringContaining('Сл 12')}]);
  expect(guest.view.prompts).toBeUndefined();
  ack(await respond(gm,'Успех'));
  for (const client of out) expect(client.view.field).toMatchObject([{ name: 'Ловушка', cells: row(6, 3) }]);
  const grid = gm.view.grid ?? defaultGrid, fog = (x: number, y: number) => gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!,
    mask: paintFog(fillFog(grid, true), grid, { kind: 'rect', points: [{ x, y }, { x, y }], radius: 0 }, false) });
  ack(await fog(3, 6));
  for (const client of out) expect(client.view).not.toHaveProperty('field');
  ack(await fog(15, 0));
  for (const client of out) expect(client.view.field).toHaveLength(1);

  await app.close();
  const next = await setup(path);
  expect(next.gm.view.field!.map(one => !!one.secret)).toEqual([true, false]);
});

it('моб в скрытой лаве не выдаёт её ни именем, ни событием', async () => {
  const { gm, tv, player, guest, foe, put, turn, walk, draw, hp } = await table({ foe: { hp: 200 } });
  await put(foe, 8, 4);
  const uid = await draw('lava', row(4, 9, 10), { secret: true });
  await turn(foe);
  lava(50, 40);
  ack(await walk(foe, 11, 4));
  expect([hp(foe), events(gm).length]).toEqual([110, 2]);
  for (const client of [tv, player, guest]) {
    expect(events(client)).toEqual([]);
    expect(JSON.stringify(client.traffic)).not.toMatch(new RegExp('Лава|' + uid));
  }
});

it('невидимый хозяину моб не выдан ударом его места, а невидимый хозяин не назван', async () => {
  const { gm, tv, player, hero, foe, put, turn, walk, cast, answer, hp } = await table({ foe: { hp: 60 } });
  await put(foe, 6, 4);
  await cast(hero, 'spirit-guardians');
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  await turn(foe);
  dice(6, 5, 5, 4);
  ack(await walk(foe, 5, 4));
  expect(hp(foe)).toBe(46);
  for (const client of [player, tv]) expect(events(client)).toEqual([]);
  await turn(null);
  await put(foe, 9, 4);
  await cast(foe, 'spike-growth', row(4, 1));
  await turn(hero);
  dice(1, 1);
  ack(await walk(hero, 1, 4, player));
  // Лия держит «Духовных стражей»: ранена, проверяет концентрацию.
  dice(15);
  ack(await answer('roll'));
  expect(events(player)).toMatchObject([{ actor: hero, label: 'Шипы' }]);
  // И место заклинания, задев героя, открыто всем. Кто его поставил, по-прежнему не сказано.
  for (const client of [player, tv]) expect(client.view.field!.filter(one => one.name === 'Шипы')).toEqual([expect.not.objectContaining({ from: foe })]);
});

it('концентрация проверяется от каждой клетки', async () => {
  const { gm, player, hero, foe, put, turn, walk, custom, run, answer, at } = await table();
  await put(foe, 9, 8);
  await custom(fire, row(4, 3, 4));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { known: 'shield-of-faith', slot: 1 }, from: hero, concentration: true } }));
  await turn(hero);
  dice(5);
  ack(await walk(hero, 5, 4, player));
  expect([at(hero), player.view.prompts?.map(p => p.kind)]).toEqual([[3, 4], ['save']]);
  dice(15, 5);
  ack(await answer('roll'));
  expect([at(hero), player.view.prompts?.map(p => p.kind)]).toEqual([[4, 4], ['save']]);
  dice(15);
  ack(await answer('roll'));
  expect([at(hero), player.view.prompts, !!holdOf(token(player))]).toEqual([[5, 4], undefined, true]);
});

it('моб погиб от начала хода — ход ушёл дальше', async () => {
  const { gm, hero, foe, put, turn, draw } = await table();
  await put(foe, 8, 4);
  await draw('lava', row(4, 8));
  await turn(hero);
  lava(20);
  await turn(foe);
  expect(token(gm, foe).defeated).toBe(true);
  expect(gm.view.turn).not.toBe(foe);
});

it('«Страж веры» нанёс 60 урона и исчез той же записью', async () => {
  const { gm, foe, hero, put, turn, walk, cast, hp, undo } = await table({ foe: { hp: 200 } });
  await put(foe, 12, 4);
  await cast(hero, 'guardian-of-faith', row(4, 8));
  // Три захода по 20: каждый новый ход первый вход.
  for (const [i, face] of [[0, 2], [1, 2], [2, 2]] as const) {
    await put(foe, 12, 4);
    await turn(foe);
    expect(gm.view.field).toHaveLength(1);
    dice(face);
    ack(await walk(foe, 11, 4));
    expect(hp(foe)).toBe(180 - 20 * i);
  }
  expect(gm.view.field).toBeUndefined();
  expect(gm.view.log!.slice(-2).map(e => [e.title, e.notes])).toEqual([['Перемещение', ['Кончилось: «Страж веры»']], ['Место на поле', undefined]]);
  await undo();
  expect([hp(foe), gm.view.field?.length]).toEqual([160, 1]);
});

it('толчок: до стены, только мастером, не в занятую клетку', async () => {
  const { gm, player, hero, friend, foe, put, turn, shove, draw, hp, at } = await table({ foe: { hp: 200 } });
  await put(foe, 8, 4);
  await draw('lava', row(4, 9, 10));
  ack(await gm.send({ type: 'terrain', context: gm.view.locationId!, revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0,
    change: { kind: 'draw', material: 'wall', points: [{ x: 10, y: 3 }, { x: 10, y: 6 }] } }));
  await turn(hero);
  lava(50);
  ack(await shove(foe, 11, 4));
  expect([hp(foe), at(foe)]).toEqual([150, [9, 4]]);
  expect(await shove(foe, 11, 4)).toEqual(refused('blocked'));
  expect(await shove(foe, 9, 4)).toEqual(refused('blocked'));
  expect(await player.send({ type: 'push', id: foe, at: { x: 8, y: 4 }, context: gm.view.locationId })).toEqual(refused('access'));
  await put(friend, 6, 4);
  ack(await shove(foe, 5, 4));
  expect(at(foe)).toEqual([7, 4]);
});

// SRD 5.1, с. 398: «Волна грома» друида, провал отбрасывает на 10 футов.
it('действие, которое отбрасывает, само двигает цель через лаву, и слов мастеру об этом нет', async () => {
  const { gm, player, hero, foe, put, turn, draw, answer, hp, at, hits, log } = await table({ kind: 'druid', foe: { at: { x: 5, y: 4 } } });
  ack(await player.send({type:'habit', id:hero, dice:'hand'}));
  await put(hero, 4, 4);
  await draw('lava', row(4, 2, 3));
  await turn(foe);
  ack(await play(gm, foe, /Волна грома/, { point: {x:5, y:4}, direction: {x:4, y:4} }));
  dice(5, 2, 2);
  lava(20, 10);
  ack(await answer('roll'));
  expect([hp(hero), at(hero), hits()]).toEqual([26, [2, 4], [['Лава', 20], ['Лава', 10]]]);
  expect(log().slice(-4).map(([title]) => title)).toEqual(['Действие', 'Место на поле', 'Перемещение', 'Место на поле']);
  expect(gm.view.log!.flatMap(r=>r.outcome?.results.map(t=>t.amount)??[])).toContain(4);
  expect(gm.view.prompts).toBeUndefined();
});

/** Друид в (7, 4) бьёт «Волной грома» влево, ближний гоблин в (6, 4), дальний в (5, 4). */
async function wave({ nearFirst = true, path }: { nearFirst?: boolean; path?: string } = {}) {
  const game = await table({ path, kind: 'druid', foe: { at: { x: 7, y: 4 } } }), { gm, hero, friend, foe, put } = game;
  await put(hero, 0, 0);
  await put(friend, 0, 1);
  const mob = async (x: number) => ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: false, at: { x, y: 4 }, hp: 60 } as Command)).id!;
  const first = await mob(nearFirst ? 6 : 5), second = await mob(nearFirst ? 5 : 6);
  return { ...game, near: nearFirst ? first : second, far: nearFirst ? second : first,
    /** Спасброски обеих целей, затем общий урон. */
    thunder: async (...faces: number[]) => {
      await game.turn(foe);
      dice(...faces);
      ack(await play(gm, foe, /Волна грома/, { point: {x:7, y:4}, direction: {x:6, y:4} }));
    } };
}

it('«Волна грома»: двое на одной прямой, оба провалили — отлетают оба, в каком бы порядке ни вышли на карту', async () => {
  for (const nearFirst of [true, false]) {
    const { near, far, at, thunder, undo } = await wave({ nearFirst });
    await thunder(1, 1, 2, 2);
    expect([at(near), at(far)]).toEqual([[4, 4], [3, 4]]);
    // Помех на пути не было: одно действие, одна отмена.
    await undo();
    expect([at(near), at(far)]).toEqual([[6, 4], [5, 4]]);
  }
});

it('«Волна грома»: кто остался на месте, тот держит ближнего; у стены ближний встаёт вплотную', async () => {
  const kept = await wave(), before = kept.log().length;
  await kept.thunder(2, 20, 1, 1);
  expect([kept.at(kept.near), kept.at(kept.far)]).toEqual([[6, 4], [5, 4]]);
  // Сдвинуться некуда — записи о движении нет: только ход и сама «Волна».
  expect(kept.log().slice(before).filter(([title]) => title === 'Перемещение')).toEqual([]);

  const { gm, near, far, at, thunder } = await wave();
  ack(await gm.send({ type: 'terrain', context: gm.view.locationId!, revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0,
    change: { kind: 'draw', material: 'wall', points: [{ x: 4, y: 3 }, { x: 4, y: 6 }] } }));
  await thunder(1, 1, 2, 2);
  expect([at(near), at(far)]).toEqual([[5, 4], [4, 4]]);
});

it('ближний отлетает вслед за дальним, когда того уже ударила лава; отмена с конца возвращает обоих', async () => {
  const { near, far, at, hp, thunder, draw, undo, log } = await wave();
  await draw('lava', row(4, 3));
  dice(2, 2, 1, 1);
  lava(20);
  await thunder();
  expect([at(near), at(far), hp(far)]).toEqual([[4, 4], [3, 4], 38]);
  expect(log().slice(-3).map(([title]) => title)).toEqual(['Действие', 'Место на поле', 'Перемещение']);
  await undo();
  expect([at(near), at(far)]).toEqual([[6, 4], [3, 4]]);
  await undo();
  expect([at(far), hp(far)]).toEqual([[3, 4], 58]);
  await undo();
  expect([at(near), at(far), hp(far)]).toEqual([[6, 4], [5, 4], 60]);
});

it('стол закрыли, пока дальний отвечает газу: ближний ждёт его и после запуска встаёт за ним', async () => {
  const path = database(), { app, login, player, hero, near, far, put, draw, thunder, answer, at } = await wave({ path });
  ack(await player.send({type:'habit', id:hero, dice:'hand'}));
  await put(far, 9, 8);
  await put(hero, 5, 4);
  await draw('gas', row(4, 4));
  await thunder(2);
  dice(2, 1, 1);
  ack(await answer('roll'));
  expect([at(near), at(hero)]).toEqual([[6, 4], [4, 4]]);
  await app.close();
  const next = await setup(path), phone = await connect(next.app);
  ack(await phone.send({ type: 'login', key: login.key! }));
  dice(15);
  ack(await phone.send({ type: 'answerPrompt', id: hero, prompt: phone.view.prompts![0]!.id, choice: 'roll', context: next.gm.view.locationId }));
  expect([at(near, next.gm), at(hero, next.gm)]).toEqual([[4, 4], [3, 4]]);
  expect(saved(path).scenes.some(s => s.waiting)).toBe(false);
});

// SRD 5.1, с. 342: веревочник подтягивает всех, кого держит, на 25 футов.
it('«Подтягивание»: дальний не упирается в ближнего, которого ещё не подтянули', async () => {
  const { gm, hero, friend, foe, put, turn, at } = await table({ kind: 'roper', foe: { at: { x: 3, y: 4 } } });
  await put(hero, 0, 0);
  await put(friend, 0, 1);
  const mob = async (x: number) => ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: false, at: { x, y: 4 }, hp: 60 } as Command)).id!;
  const far = await mob(10), near = await mob(9);
  await turn(foe);
  const act = async (act: string, ...targets: string[]) => ack(await play(gm, foe, 'mob:' + act, { targets }));
  for (const id of [far, near]) {
    if (id === near) await turn(foe);
    dice(19);
    await act('tendril', id);
  }
  await turn(foe);
  await act('reel');
  expect([at(near), at(far)]).toEqual([[5, 4], [6, 4]]);
});
