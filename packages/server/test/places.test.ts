import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { putWorld, tableWorld } from '../src/battle-world.ts';
import { bind } from '@garizs/dnd-core/engine/life';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { seed } from '@garizs/dnd-core/engine/frame';
import { zoneId } from '../src/places.ts';
import { onField } from './battle-place-fixture.ts';
import type { OnField } from '@garizs/dnd-core/mechanic';
import { unzipSync, zipSync } from 'fflate';
import { afterEach, expect, it } from 'vitest';
import type { PlaceChange } from '@vtt/shared/table/field.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { statesOf } from '@vtt/shared/table/effects.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import { defaultGrid, type Cell } from '@vtt/shared/table/protocol.ts';
import type { Campaign } from '../src/locations.ts';
import { handlers, type Ctx } from '../src/modules.ts';
import { customPlaced, layoutOf, maxPlaces, putPlace } from '../src/places.ts';
import { battle, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

const refused = (reason: string) => ({ type: 'reject', reason });
const row = (y: number, ...xs: number[]): Cell[] => xs.map(x => ({ x, y }));
const push = handlers.place;
afterEach(() => { if (push) handlers.place = push; else delete handlers.place; });

function gasOn({ campaign, scene }: Pick<Ctx, 'campaign'|'scene'>, actor: string, key: string) {
  const world = tableWorld(campaign, scene);
  const target = world.state.actors[actor]!, before = target.position;
  target.position = world.sites!.find(s => s.key === key)!.at;
  const command = { type: 'manual', actor, change: { op: 'trigger', key } } as const;
  const first = resolve(world, command);
  if (first.kind !== 'ask') throw Error(JSON.stringify(first.kind));
  const result = resolve(world, command, { [first.questions[0]!.key]: [1] });
  if (result.kind !== 'done') throw Error(result.kind);
  const state = applyChanges(world.state, result.changes);
  target.position = state.actors[actor]!.position = before;
  putWorld(campaign, scene, world.state, state);
}

type Cast = { cells?: Cell[]; exempt?: string[] };
/** Лия в (2, 4), Ивар в (2, 6), гоблин в (3, 4). Наложение заклинаний — не дело этого файла: run кладёт место прямо
 * в черновик обычной команды, а сохранение, запись и виды настоящие. */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle(options), { gm, foe } = game;
  const place = (change: PlaceChange, by: Client = gm, revision = gm.view.fieldRevision!) =>
    by.send({ type: 'place', context: gm.view.locationId, revision, change });
  const run = async (work: (ctx: Ctx) => void) => {
    handlers.place = (_cmd, ctx) => { work(ctx); };
    try {
      ack(await gm.send({ type:'place', context:gm.view.locationId, revision:gm.view.fieldRevision!, change:{ kind:'put', what:{preset:'smoke'}, cells:[{x:0,y:0}] } }));
    } finally {
      handlers.place = push;
    }
  };
  return {
    ...game, place, run,
    draw: async (preset: string, cells: Cell[], more: { dc?: number; secret?: true } = {}) =>
      ack(await place({ kind: 'put', what: { preset }, cells, ...more })).id!,
    cast: (from: string, id: string, { cells, exempt }: Cast = {}) =>
      run(({ campaign, scene }) => onField(campaign, scene, from, id, cells, exempt)),
    names: (client: Client = gm) => client.view.field?.map(one => one.name) ?? [],
    own: (id: string, client: Client = gm) => token(client, id).effects ?? [],
    speed: (id: string, client: Client = gm) => effectiveSpeed(token(client, id)),
    undo: async (id = gm.view.undo!.id) => ack(await gm.send({ type: 'undo', id })),
  };
}

it('ГМ ставит лаву и газ: ему числа, игрокам и ТВ — клетки и угроза', async () => {
  const { gm, tv, player, guest, draw, place, undo, names } = await table();
  const lava = await draw('lava', [...row(5, 5, 6, 7), { x: 5, y: 5 }]);
  const seen = { uid: lava, kind: 'zone', name: 'Лава', art: 'damage:fire', at: { x: 5, y: 5 }, cells: row(5, 5, 6, 7), hurts: true, height: 0 };
  expect(gm.view.field).toEqual([{ ...seen, note: 'Каждая клетка и начало хода: 10к10 огнём' }]);
  for (const client of [tv, player, guest]) expect(client.view.field).toEqual([seen]);
  expect(gm.view.log!.at(-1)).toMatchObject({ cause: 'place', by: 'gm', notes: ['Поставлено: «Лава», клеток: 3'] });

  await draw('gas', row(1, 5), { dc: 14 });
  expect(gm.view.field![1]).toMatchObject({ dc: 14, height: 10, note: 'Каждая клетка и начало хода: спасбросок ТЕЛ, Сл 14, при провале «Отравлен газом»' });
  expect(player.view.field![1]).not.toHaveProperty('dc');
  // Дым ничем не грозит, но заслоняет.
  await draw('smoke', row(0, 5));
  expect(player.view.field![2]).toMatchObject({ heavy: true });
  expect(player.view.field![2]).not.toHaveProperty('hurts');

  // Дорисовать, передвинуть, стереть.
  ack(await place({ kind: 'cells', uid: lava, cells: row(5, 6, 7, 8) }));
  expect(player.view.field![0]).toMatchObject({ at: { x: 6, y: 5 }, cells: row(5, 6, 7, 8) });
  ack(await place({ kind: 'move', uid: lava, at: { x: 7, y: 6 } }));
  expect(player.view.field![0]).toMatchObject({ at: { x: 7, y: 6 }, cells: row(6, 7, 8, 9) });
  ack(await place({ kind: 'cells', uid: lava, cells: [] }));
  expect(names(player)).toEqual(['Ядовитый газ', 'Дым']);
  await undo();
  expect(names(player)).toEqual(['Лава', 'Ядовитый газ', 'Дым']);
});

// Круг стоит вокруг пересечения, клетка справа внизу от него в мазок не попала: сдвиг считается всё равно от точки.
it('ГМу у места его настоящая точка, игроку — первая клетка', async () => {
  const { gm, player, run, place } = await table(), what = customPlaced({ name: 'Пар', art: 'damage:fire', heavy: true });
  await run(({ campaign, scene, notes }) => { putPlace(campaign, scene, { what, power: 0, at: { x: 5, y: 5 }, cells: row(7, 5, 6) }, notes); });
  expect([gm, player].map(client => client.view.field![0]!.at)).toEqual([{ x: 5, y: 5 }, { x: 5, y: 7 }]);
  ack(await place({ kind: 'move', uid: gm.view.field![0]!.uid, at: { x: 6, y: 5 } }));
  expect(gm.view.field).toMatchObject([{ at: { x: 6, y: 5 }, cells: row(7, 6, 7) }]);
});

it('отказывает команде, которую нельзя выполнить, и ничего не меняет', async () => {
  const { gm, player, tv, place, draw, cast, hero } = await table();
  const { cols } = gm.view.grid ?? defaultGrid, lava = await draw('lava', row(5, 5));
  const what = { preset: 'lava' }, custom = { name: 'Пар', art: 'damage:fire' }, before = gm.view.field;
  for (const by of [player, tv]) expect(await place({ kind: 'put', what, cells: row(5, 5) }, by)).toEqual(refused('access'));
  expect(await place({ kind: 'remove', uid: lava }, gm, gm.view.fieldRevision! - 1)).toEqual(refused('stale'));
  expect(await place({ kind: 'remove', uid: 'нет такого' })).toEqual(refused('stale'));
  expect(await gm.send({ type: 'place', revision: gm.view.fieldRevision!, change: { kind: 'remove', uid: lava } })).toEqual(refused('sceneChanged'));
  for (const change of [
    { kind: 'put', what, cells: row(5, 5, cols) }, { kind: 'put', what: { preset: 'constructor' }, cells: row(5, 5) }, { kind: 'put', what, cells: [] },
    ...['огонь', '2d1', '51d6', '-1d6', '0'].map(dice => ({ kind: 'put' as const, what: { custom: { ...custom, damage: { dice, type: 'fire' as const } } }, cells: row(5, 5) })),
    { kind: 'cells', uid: lava, cells: row(5, cols) }, { kind: 'move', uid: lava, at: { x: cols, y: 5 } },
  ] satisfies PlaceChange[]) expect(await place(change), JSON.stringify(change)).toEqual(refused('invalid'));
  expect(gm.view.field).toEqual(before);
  // Аура идёт за хозяином: ни клеток, ни места у неё нет.
  await cast(hero, 'spirit-guardians');
  const { uid } = gm.view.field![1]!;
  expect(await place({ kind: 'move', uid, at: { x: 5, y: 5 } })).toEqual(refused('invalid'));
  expect(await place({ kind: 'cells', uid, cells: row(5, 5) })).toEqual(refused('invalid'));
});

it('мест в сцене не больше двухсот', async () => {
  const { gm, run, place } = await table(), what = customPlaced({ name: 'Пар', art: 'damage:fire' });
  await run(({ campaign, scene, notes }) => { for (let i = 0; i < maxPlaces; i++) putPlace(campaign, scene, { what, power: 0, at: { x: 5, y: 5 }, cells: row(5, 5) }, notes); });
  expect(await place({ kind: 'put', what: { preset: 'lava' }, cells: row(5, 5) })).toEqual(refused('invalid'));
  expect(gm.view.field).toHaveLength(maxPlaces);
});

it('туман закрывает клетки, а место без открытых клеток не уходит вовсе', async () => {
  const { gm, tv, player, draw, names } = await table(), grid = gm.view.grid ?? defaultGrid;
  const fog = async (x: number) => ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!,
    mask: paintFog(fillFog(grid, false), grid, { kind: 'rect', points: [{ x: 0, y: 0 }, { x, y: grid.rows - 1 }], radius: 0 }, true) }));
  await fog(5);
  await draw('lava', row(5, 7, 8));
  for (const client of [player, tv]) expect(client.view).not.toHaveProperty('field');
  await fog(8);
  await draw('gas', row(6, 10, 9, 8));
  for (const client of [player, tv]) expect(client.view.field).toMatchObject([{ cells: row(5, 7, 8) }, { at: { x: 8, y: 6 }, cells: row(6, 8) }]);
  expect(names()).toEqual(['Лава', 'Ядовитый газ']);
});

it('о скрытом месте знает мастер, а открытое им видят все', async () => {
  const { app, gm, tv, player, guest, hero, friend, draw, place, run, names } = await table();
  const uid = await draw('lava', row(5, 5), { secret: true });
  expect(gm.view.field).toMatchObject([{ uid, secret: true }]);
  for (const client of [tv, player, guest]) {
    expect(client.view).not.toHaveProperty('field');
    expect(JSON.stringify(client.traffic)).not.toMatch(new RegExp('Лава|' + uid));
  }
  // Узнал один герой: его телефон покажет, ТВ — только когда знают все.
  const learn = (known: string[]) => run(({ scene }) => { scene.field = scene.field!.map(one => ({ ...one, known })); });
  await learn([hero]);
  expect([player, guest, tv].map(client => names(client))).toEqual([['Лава'], [], []]);
  // Мастер видит, кто уже знает. Остальным об этом не говорят.
  expect(gm.view.field).toMatchObject([{ secret: true, known: [hero] }]);
  // Ни сейчас, ни при входе заново, ни в окошке ТВ у мастера.
  const late = await connect(app);
  ack(await late.send({ type: 'login', key: gm.view.displayKey! }));
  for (const { traffic } of [player, guest, tv, late]) expect(JSON.stringify(traffic)).not.toMatch(/"known":|"secret":true/);
  expect(JSON.stringify(gm.view.preview)).not.toContain('"known":');
  await learn([hero, friend]);
  expect([player, guest, tv].map(client => names(client))).toEqual([['Лава'], ['Лава'], ['Лава']]);
  expect(player.view.field![0]).not.toHaveProperty('secret');
  // Скрыли заново — забыли все.
  ack(await place({ kind: 'secret', uid, on: true }));
  expect(names(player)).toEqual([]);
  ack(await place({ kind: 'secret', uid, on: false }));
  expect([player, guest, tv].map(client => names(client))).toEqual([['Лава'], ['Лава'], ['Лава']]);
});

// PHB RU, с. 224; правило 2.11.
it('аура замедляет стоящих внутри, своих не трогает и в журнал не пишет', async () => {
  const { gm, tv, player, guest, hero, friend, foe, cast, own, speed, put, undo } = await table();
  await cast(foe, 'spirit-guardians', { exempt: [foe, friend] });
  expect([hero, friend, foe].map(id => speed(id))).toEqual([15, 30, 30]);
  expect(speed(hero, player)).toBe(15);
  expect(own(hero, player)).toMatchObject([{ name: 'Духовные стражи', from: foe }]);
  expect(own(hero, player)[0]).not.toHaveProperty('zone');
  expect(player.view.field).toMatchObject([{ from: foe, follows: true, once: true, hurts: true, spares: [friend, foe], left: 100 }]);
  expect(player.view.field![0]).not.toHaveProperty('order');

  const { n } = gm.view.log!.at(-1)!;
  await put(hero, 9, 7);
  expect([speed(hero), own(hero)]).toEqual([30, []]);
  // Аура пришла следом за хозяином.
  await put(foe, 8, 6);
  expect([speed(hero), own(hero).length]).toEqual([15, 1]);
  await gm.send({ type: 'health', id: friend, revision: token(gm, friend).healthRevision ?? 0, change: { kind: 'clear' } });
  expect(own(hero)).toHaveLength(1);
  expect(gm.view.log!.filter(entry => entry.n > n).flatMap(entry => entry.notes ?? [])).toEqual([]);
  // Хозяина не видно: ни ауры, ни его имени, а скорость героя игрок знает.
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  for (const client of [player, guest, tv]) expect(client.view).not.toHaveProperty('field');
  expect(own(hero, player)[0]).not.toHaveProperty('from');
  expect(speed(hero, player)).toBe(15);
  ack(await gm.send({ type: 'remove', id: foe }));
  expect([gm.view.field, own(hero)]).toEqual([undefined, []]);
  await undo();
  expect([gm.view.field!.length, speed(hero)]).toEqual([1, 15]);
});

// Правило 6.4, PHB RU, с. 203.
it('концентрация прервана — место ушло той же записью, отмена вернула оба', async () => {
  const { gm, player, foe, hero, cast, own, names, undo, place, health } = await table();
  await cast(foe, 'web', { cells: row(6, 5, 6) });
  await cast(foe, 'spiritual-weapon', { cells: row(7, 5) });
  const entries = gm.view.log!.length, held = own(foe);
  expect(held).toHaveLength(1);
  ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: [held[0]!.uid] } }));
  expect([names(), own(foe), gm.view.log!.length]).toEqual([['Божественное оружие'], [], entries + 1]);
  expect(gm.view.log!.at(-1)!.notes).toEqual(['Кончилось: «Паутина»']);
  await undo();
  expect([names(), own(foe)]).toEqual([['Паутина', 'Божественное оружие'], held]);

  // И наоборот: держать больше нечего — концентрация кончилась.
  ack(await place({ kind: 'remove', uid: gm.view.field![0]!.uid }));
  expect(own(foe)).toEqual([]);
  await undo();
  expect([names(), own(foe)]).toEqual([['Паутина', 'Божественное оружие'], held]);
  // Гибель хозяина обрывает только концентрацию (7.7).
  ack(await health(foe, { kind: 'damage', amount: 99 }));
  expect(names(player)).toEqual(['Божественное оружие']);
  // Новое наложение того же хозяина убирает прежнее, чужое не трогает: PHB RU, с. 212.
  await cast(hero, 'spiritual-weapon', { cells: row(1, 5) });
  await cast(hero, 'spiritual-weapon', { cells: row(1, 7) });
  expect(gm.view.field!.map(({ from, at }) => [from, at.x])).toEqual([[foe, 5], [hero, 7]]);
});

it('приказ предмету видят хозяин и мастер', async () => {
  const { gm, tv, player, guest, hero, cast, turn } = await table();
  await turn(hero);
  await cast(hero, 'spiritual-weapon', { cells: row(7, 5) });
  // Попадание с +7 и урон 1к8+4 проверяются на самом приказе в spell-places, пример M-8.
  const order = { feet: 20, cost: 'bonus', spell: 'spiritual-weapon' };
  for (const client of [gm, player]) expect(client.view.field).toMatchObject([{ kind: 'thing', width: 1, cells: row(7, 5), from: hero, left: 10, order }]);
  for (const client of [guest, tv]) expect(client.view.field![0]).not.toHaveProperty('order');
  ack(await player.send({ type: 'action', id: hero, change: { kind: 'bonus' }, revision: token(player).actions!.revision, initiativeRevision: player.view.initiative!.revision }));
  expect(player.view.field![0]!.order).toEqual({ ...order, spent: true });
});

// Правило 7.8, PHB RU, с. 255.
it('вырвался последний опутанный — «Паутина» и концентрация на месте; вышел или паутина кончилась — свободен', async () => {
  const { gm, hero, friend, foe, cast, run, own, names, put, place } = await table();
  await cast(foe, 'web', { cells: [...row(4, 1, 2), ...row(6, 1, 2)] });
  const states = (id: string) => statesOf(token(gm, id));
  const catches = (...targets: string[]) => run(({ campaign, scene }) => {
    const r=new Run(tableWorld(campaign,scene)), zone = r.state.active.find(e => e.kind === 'zone')!;
    const entry = r.book.of('zone',zone.ref)!;
    const step = entry.parts[0]!.do!.find(s=>s.do==='apply')!;
    for (const id of targets) {
      const f={...seed(r,zone.source),entry,live:zone,slot:zone.slot,focus:zone.focus,cast:zone.cast,target:id};
      const active=bind(f,step.what,id,step.lasts,step);
      r.state.active.push({...active,kind:'effect'});
    }
    scene.engine=r.state;
  });
  await catches(hero);
  expect(states(hero)).toEqual(['restrained']);
  ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: own(hero).map(e => e.uid) } }));
  expect([states(hero), names(), own(foe).length]).toEqual([[], ['Паутина'], 1]);

  await catches(hero, friend);
  await put(hero, 3, 5);
  expect([states(hero), states(friend), names()]).toEqual([[], ['restrained'], ['Паутина']]);
  ack(await place({ kind: 'remove', uid: gm.view.field![0]!.uid }));
  expect([states(friend), own(foe)]).toEqual([[], []]);
});

it('конец боя убирает заклинание на минуту, а лаву ГМа и долгое оставляет; срок кончается и сам', async () => {
  const { gm, foe, hero, turn, cast, draw, names, own } = await table();
  await draw('lava', row(1, 5));
  await turn(foe);
  await cast(foe, 'spiritual-weapon', { cells: row(7, 5) });
  await cast(foe, 'fog-cloud', { cells: row(6, 5) });
  await turn(null);
  expect(names()).toEqual(['Лава', 'Туманное облако']);
  expect(gm.view.log!.at(-1)!.notes).toEqual(['Кончилось: «Божественное оружие»']);
  // Час вне боя.
  ack(await gm.send({ type: 'time', minutes: 59 }));
  expect(names()).toEqual(['Лава', 'Туманное облако']);
  ack(await gm.send({ type: 'time', minutes: 1 }));
  expect([names(), own(foe)]).toEqual([['Лава'], []]);

  // Минута в бою — десять раундов хозяина.
  await turn(foe);
  await cast(foe, 'spiritual-weapon', { cells: row(7, 5) });
  const advance = async () => ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision }));
  while (gm.view.initiative!.round < 11 || gm.view.turn !== foe) {
    expect(names(), 'раунд ' + gm.view.initiative!.round).toEqual(['Лава', 'Божественное оружие']);
    await advance();
  }
  expect(names()).toEqual(['Лава']);
  expect(token(gm, hero).effects).toBeUndefined();
});

it('после боя мастер скрывает, двигает, стирает и убирает оставшееся, отмена возвращает', async () => {
  const { gm, foe, player, turn, cast, draw, place, names, undo } = await table(), lava = await draw('lava', row(1, 5, 6));
  await turn(foe);
  await cast(foe, 'fog-cloud', { cells: row(6, 5) });
  await turn(null);
  expect(gm.view.initiative).toBeUndefined();
  const cloud = gm.view.field![1]!.uid;
  ack(await place({ kind: 'secret', uid: lava, on: true }));
  expect([names(), names(player)]).toEqual([['Лава', 'Туманное облако'], ['Туманное облако']]);
  ack(await place({ kind: 'secret', uid: lava, on: false }));
  ack(await place({ kind: 'move', uid: lava, at: { x: 5, y: 2 } }));
  ack(await place({ kind: 'cells', uid: lava, cells: row(2, 6) }));
  expect(player.view.field![0]).toMatchObject({ name: 'Лава', cells: row(2, 6) });
  ack(await place({ kind: 'remove', uid: cloud }));
  expect(names(player)).toEqual(['Лава']);
  await undo();
  expect(names(player)).toEqual(['Лава', 'Туманное облако']);
});

it('место переживает перезапуск, ZIP и копию сцены, заклинание в копию не идёт', async () => {
  const path = database(), game = await table({ path });
  const { app, key, gm, foe, hero, draw, cast, run, own, names } = game;
  const lava = await draw('lava', row(5, 5, 6), { secret: true });
  const gas = await draw('gas', row(4, 2, 3));
  await cast(foe, 'spirit-guardians', { exempt: [foe] });
  await run(({ campaign, scene }) => {
    scene.field = scene.field!.map(one => one.uid === lava ? { ...one, known: [hero] } : one);
    gasOn({ campaign, scene }, foe, gas);
  });
  const before = gm.view.field!, standing = own(hero);
  expect(standing).toHaveLength(1);
  const call = (payload: object | Buffer, suffix: string) => app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload,
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version), 'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
  const zip = (await call({ kind: 'export' }, '/export')).rawPayload;
  const packed = JSON.parse(Buffer.from(unzipSync(zip)['campaign.json']!).toString()) as { campaign: Campaign };
  const first=packed.campaign.scenes[0]!;
  expect(first.field!.map(one => [one.uid, one.known])).toEqual([[lava, [hero]], [gas, undefined]]);
  expect(first.engine!.active.filter(a=>a.kind==='zone').map(a=>[zoneId(a),a.known])).toEqual([[before[2]!.uid,undefined]]);

  // Копия: места ГМа под новыми номерами, о скрытом никто не знает, двойник гоблина по-прежнему отравлен газом.
  ack(await gm.send({ type: 'copyScene', id: gm.view.locationId! }));
  const twin = gm.view.tokens.find(t => t.kind === 'mob')!, copied = gm.view.field!;
  const plain = ({ known: _, ...one }: typeof before[number]) => ({ ...one, uid: '' });
  expect([before, copied].map(places => places.find(one => one.secret)!.known)).toEqual([[hero], undefined]);
  expect(copied.map(plain)).toEqual(before.slice(0, 2).map(plain));
  expect(copied.some(({ uid }) => before.some(old => old.uid === uid))).toBe(false);
  expect(own(twin.id)).toMatchObject([{ key:'site/'+copied[1]!.uid+'/fail/0',zone:copied[1]!.uid,conditions:['poisoned'] }]);
  // В показанной сцене всё как было, у героя один список на обе.
  expect(own(hero)).toEqual(standing);

  await app.close();
  const next = await setup(path);
  ack(await next.gm.send({ type: 'selectScene', id: next.gm.view.activeId! }));
  expect(next.gm.view.field).toEqual(before);
  await next.app.close();

  // ZIP туда и обратно, и архив, где мест ещё не было.
  const old = structuredClone(packed);
  for (const scene of old.campaign.scenes) {
    delete scene.field;
    delete scene.engine;
    delete scene.battleRevision;
    for (const t of scene.tokens) delete t.effects;
  }
  const older = Buffer.from(zipSync({ 'campaign.json': Buffer.from(JSON.stringify(old)) }, { level: 0 }));
  for (const [archive, field] of [[zip, before], [older, undefined]] as const) {
    const fresh = await setup();
    const post = (payload: object | Buffer, suffix = '') => fresh.app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload,
      headers: { authorization: 'Bearer ' + fresh.key, 'if-match': String(fresh.gm.view.campaign!.version), 'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
    expect((await post(archive, '/import')).statusCode).toBe(204);
    expect((await post({ kind: 'select', id: fresh.gm.view.campaigns![1]!.id })).statusCode).toBe(204);
    expect(fresh.gm.view.tokens).toHaveLength(3);
    expect(fresh.gm.view.field).toEqual(field);
  }
  expect(names()).toEqual(['Лава', 'Ядовитый газ']);
});

it('бой на той же карте: герой в газе остаётся отравлен им, до боя и после «Отменить»', async () => {
  const { gm, hero, draw, run, own } = await table();
  const gas = await draw('gas', row(4, 1, 2)), twin = () => gm.view.field![0]!.uid;
  await run(ctx => gasOn(ctx, hero, gas));
  const list = () => own(hero).map(e => [e.key, e.zone]), before = list();
  expect(own(hero)).toMatchObject([{key:'site/'+gas+'/fail/0',zone:gas,conditions:['poisoned']}]);
  ack(await gm.send({ type: 'startScene', id: gm.view.locationId! }));
  expect(twin()).not.toBe(gas);
  expect(list()).toEqual(before.map(([key]) => [key!.replace(gas,twin()), twin()]));
  const { id: call, revision } = gm.view.initiativeCall!;
  ack(await gm.send({ type: 'finishInitiative', context: gm.view.locationId!, start: false, call, revision }));
  expect([twin(), list()]).toEqual([gas, before]);
});

it('в скрытой сцене герой и моб-двойник от ауры ничего не получают, показанная сцена меняет список героя', async () => {
  const { gm, hero, foe, cast, own, speed } = await table(), first = gm.view.locationId!;
  await cast(foe, 'spirit-guardians', { exempt: [foe] });
  expect(speed(hero)).toBe(15);
  const copy = ack(await gm.send({ type: 'copyScene', id: first })).id!;
  const twin = gm.view.tokens.find(t => t.kind === 'mob')!;
  expect([gm.view.field, own(twin.id), speed(hero)]).toEqual([undefined, [], 15]);
  // Группа ушла из ауры на другую карту и вернулась.
  ack(await gm.send({ type: 'showScene', id: copy }));
  expect([speed(hero), own(hero)]).toEqual([30, []]);
  ack(await gm.send({ type: 'selectScene', id: first }));
  expect([gm.view.field!.length, own(hero)]).toEqual([1, []]);
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(speed(hero)).toBe(15);
});

it('отмена установки убирает и передвинутое место, отмена удаления возвращает, чужие правки целы', async () => {
  const { gm, draw, place, names, undo } = await table();
  await draw('gas', row(1, 5));
  const uid = await draw('lava', row(5, 5)), put = gm.view.undo!.id;
  ack(await place({ kind: 'move', uid, at: { x: 7, y: 7 } }));
  const move = gm.view.undo!.id;
  await undo(put);
  expect(names()).toEqual(['Ядовитый газ']);
  // Возвращать на прежнее место уже нечего.
  expect(await gm.send({ type: 'undo', id: move })).toMatchObject({ reason: 'stale', kept: ['места на поле изменили позже'] });
  await undo(gm.view.log!.at(-1)!.id);
  expect(gm.view.field).toMatchObject([{ name: 'Ядовитый газ' }, { name: 'Лава', at: { x: 7, y: 7 } }]);
  ack(await place({ kind: 'remove', uid }));
  expect(gm.view.log!.at(-1)!.notes).toEqual(['Убрано: «Лава»']);
  await undo();
  expect(names()).toEqual(['Ядовитый газ', 'Лава']);
});

it('новая картинка убирает нарисованное ГМом, заклинание остаётся рядом с фигурами', async () => {
  const { gm, foe, draw, cast, names, undo } = await table();
  await draw('lava', row(5, 5));
  await cast(foe, 'web', { cells: row(6, 5) });
  ack(await gm.send({ type: 'map', image: 'data:image/jpeg;base64,/9j/bWFw' }));
  expect(names()).toEqual(['Паутина']);
  await undo();
  expect(names()).toEqual(['Лава', 'Паутина']);
});

it('своё место: урон, спасбросок и состояние — одна опасность шага и начала хода', () => {
  const steam = { name: 'Пар', art: 'damage:fire' }, damage = { dice: '2к6+1d4+3', type: 'fire' } as const;
  const parts = [{ dice: { n: 2, d: 6, plus: 3 }, type: 'fire' }, { dice: { n: 1, d: 4 }, type: 'fire' }];
  const always = { outcome: { always: [{ kind: 'damage', parts }] } };
  expect(customPlaced({ ...steam, damage, height: 10 })).toMatchObject({ kind: 'zone', cells: { height: 10 }, until: [{ manual: true }], inside: { step: always, turnStart: always } });
  const { inside } = customPlaced({ ...steam, damage, save: { ability: 'dex', dc: 13, half: true }, condition: 'blinded' });
  expect(inside!.step).toBe(inside!.turnStart);
  expect(inside!.step).toMatchObject({ check: { kind: 'save', ability: 'dex', dc: { fixed: 13 }, half: true },
    outcome: { fail: [{ kind: 'damage', parts }, { kind: 'apply', effect: { conditions: ['blinded'], until: [{ leave: true }] } }] } });
  expect(customPlaced({ ...steam, difficult: true, heavy: true, closed: true })).toMatchObject({ blocks: ['move'], inside: { terrain: 'difficult', sight: 'blocked' } });
  expect(customPlaced({ ...steam, closed: true })).not.toHaveProperty('inside');
  const trap = customPlaced({ ...steam, damage, trap: true }).inside;
  expect(trap).toMatchObject({ step: always });
  expect(trap).not.toHaveProperty('turnStart');
});

it('сложность мастера заменяет число и в спасброске, и в попытке вырваться', async () => {
  const { draw, run } = await table();
  await draw('webs', row(5, 5), { dc: 17 });
  let field: OnField[] = [];
  await run(({ campaign, scene }) => { ({ field } = structuredClone({ field: [...layoutOf(campaign, scene).field] })); });
  expect(field[0]!.dc).toBe(17);
  expect(field[0]!.what.inside!.step).toMatchObject({ check: { dc: { fixed: 17 } }, outcome: { fail: [{ effect: { escape: { check: { dc: { fixed: 17 } } } } }] } });
});
