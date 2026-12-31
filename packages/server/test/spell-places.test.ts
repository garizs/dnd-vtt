import { play, commandFor, answer as choose } from './battle-play.ts';
import { masterCaster } from './battle-place-fixture.ts';
import { DatabaseSync } from 'node:sqlite';
import { monsterDetails } from '../src/srd/catalog.ts';
import { scene as example } from '@garizs/dnd-core/data/examples';
import { randomInt } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { statesOf } from '@vtt/shared/table/effects.ts';
import type { PlaceChange } from '@vtt/shared/table/field.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { defaultGrid, type Area, type Cell, type Command } from '@vtt/shared/table/protocol.ts';
import { holdOf, pickFor, type Cast } from './spell-fixture.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { createTables } from '../src/schema.ts';
import { ack, connect, database, lastSave, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const refused = (reason: string) => ({ type: 'reject', reason });
const row = (y: number, ...xs: number[]): Cell[] => xs.map(x => ({ x, y }));
afterEach(() => { random.mockReset(); });

const spell = (id: string, level: number, rest: Partial<HeroProfile['spells'][number]> = {}) => ({ ...profile.spells[0]!, id, level, save: null, ...rest });
const save = (ability: 'dex' | 'wis' | 'con' | 'str') => ({ save: { ability, dc: 15 } }), held = { concentration: true };
const names: Record<string, string> = { 'spiritual-weapon': 'Божественное оружие', web: 'Паутина', 'spirit-guardians': 'Духовные стражи', 'fog-cloud': 'Туманное облако',
  'spike-growth': 'Шипы', moonbeam: 'Лунный луч', bless: 'Благословение', thunderwave: 'Волна грома' };
const more: Partial<HeroProfile> = {
  slots: { max: [4, 3, 3, 1, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
  spells: [...profile.spells, spell('spiritual-weapon', 2, { economy: 'bonus', attack: 7, mod: 4 }), spell('web', 2, { ...save('dex'), ...held }),
    spell('spirit-guardians', 3, { ...save('wis'), ...held }), spell('fog-cloud', 1, held), spell('spike-growth', 2, held), spell('moonbeam', 2, { ...save('con'), ...held }),
    spell('bless', 1, held), spell('thunderwave', 1, save('con'))],
};
const sphere = (x: number, y: number, size: number): Area => ({ kind: 'sphere', origin: { x, y }, size, width: size, angle: 0 });
/** Четыре на четыре клетки вправо от точки на её левой грани. */
const cube = (x: number, y: number): Area => ({ kind: 'cube', origin: { x, y }, size: 20, width: 20, angle: 0 });

/** Лия в (2, 4), Ивар в (2, 6), гоблин в (3, 4). */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ more, ...options }), { gm, player, hero, foe } = game;
  const turnOf = (id: string, by: Client = gm) => ({ context: by.view.locationId, revision: actionsOf(token(by, id)).revision, initiativeRevision: by.view.initiative?.revision ?? null });
  async function castAction(id: string, extra: Cast, by: Client, slot?: number) {
    const { target, ...main } = extra;
    const command=commandFor(by,hero,main.part ? c=>c.art===id && c.part===main.part : id,{...pickFor(main,id),slot});
    const result=await by.send({...command,...(extra.resolve?.private && {private:true})});
    if (result.type!=='ack') return result;
    if (player.view.prompts?.some(q=>q.kind==='choose' && q.to===hero && q.choices.some(c=>/соглас|принять/i.test(c.label ?? ''))))
      return choose(player,/соглас|принять/i);
    const prompt=player.view.prompts?.find(q=>q.kind==='target');
    if (!prompt) {
      if (target) throw Error('Не предложена цель '+id);
      return result;
    }
    const pick=target ? prompt.choices.find(c=>c.at===target) : prompt.choices.find(c=>c.pass);
    if (!pick) throw Error('Нет ответа '+JSON.stringify(prompt));
    return choose(player,pick.id,{prompt:prompt.id});
  }
  return {
    ...game,
    cast: (id: string, level: number, extra: Cast & {label?: string} = {}, by: Client = player) =>
      castAction(id,extra,by,level || undefined),
    order: async (extra: Cast, by: Client = player, id = hero) => {
      const {target,...main}=extra;
      const command = commandFor(by===game.guest ? player : by, hero,
        c=>c.category==='effect' && (extra.dismiss ? /отмен|снять|рассе|прекрат|убрать/i.test(c.part ?? c.name) : c.aim.kind==='point'),pickFor(main));
      const result=await by.send({...command,id});
      if (result.type!=='ack') return result;
      const prompt=player.view.prompts?.find(q=>q.kind==='target');
      if (!prompt) return result;
      const option=prompt.choices.find(c=>target ? c.at===target : c.pass);
      return player.send({type:'answerPrompt',context:player.view.locationId,prompt:prompt.id,id:prompt.to,choice:option?.id ?? '999'});
    },
    escape: (id: string, by: Client = gm) => play(by, id, c => c.category === 'effect' && /вырв|освоб|высвоб/i.test(c.part ?? c.name)),
    walk: (id: string, x: number, y: number, by: Client = gm) => {
      const { x: fromX, y: fromY } = token(gm, id);
      return by.send({ type: 'move', id, turn: gm.view.turn, from: { x: fromX, y: fromY }, at: { x, y }, ...turnOf(id) } as Command);
    },
    act: (id: string, extra: Cast = {}) => play(gm, foe, c => c.art === id || c.art === 'mob:' + id, pickFor(extra)),
    wall: async (points: Cell[]) => ack(await gm.send({ type: 'terrain', context: gm.view.locationId!, revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0,
      change: { kind: 'draw', material: 'wall', points } })),
    draw: async (change: PlaceChange) => ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change })),
    hp: (id: string) => token(gm, id).health!.current,
    at: (id: string) => { const { x, y } = token(gm, id); return [x, y]; },
    states: (id: string) => statesOf(token(gm, id)),
    speed: (id: string) => effectiveSpeed(token(gm, id)),
    slots: () => token(gm, hero).slots!.levels.map(({ current }) => current),
    bonus: () => actionsOf(token(gm, hero)).bonus,
    field: (client: Client = gm) => client.view.field?.map(({ name, at: { x, y } }) => [name, x, y]) ?? [],
    log: () => gm.view.log!.map(({ title, outcome }) => [title, outcome?.label]),
    undo: async (id = gm.view.undo!.id) => ack(await gm.send({ type: 'undo', id })),
  };
}
const events = (client: Client) => client.traffic.flatMap(m => m.type === 'view' && m.view.outcome ? [m.view.outcome] : []);

const areas: Partial<HeroProfile> = {
  slots: { max: [4, 3, 3, 3, 2, 1, 0, 0, 0], used: Array(9).fill(0) },
  spells: [spell('entangle', 1, { ...save('str'), ...held }), spell('grease', 1, save('dex')), spell('insect-plague', 5, { ...save('con'), ...held }), spell('cloud-of-daggers', 2, held),
    spell('create-bonfire', 0, { ...save('dex'), ...held }),
    spell('fog-cloud', 1, held)],
};


it('14.1, 7.24. «Облако кинжалов» одной клеткой, без урона при появлении и выходе, за начало хода и первый вход', async () => {
  const { given, faces, after } = example('F-1');
  const { hero, foe, turn, put, gm, cast, hp, walk, player, tv } = await table({ more: areas, foe: { hp: given.hp } });
  await put(foe, 9, 4);
  await turn(hero);
  random.mockClear();
  ack(await cast('cloud-of-daggers', given.slot!, { area: { ...cube(9, 4), size: 5, width: 5 } }));
  expect(random).not.toHaveBeenCalled();
  for (const client of [gm, player, tv]) expect(client.view.field).toMatchObject([{ cells: [{ x: 9, y: 4 }], name: 'Облако кинжалов', from: hero }]);
  dice(...faces);
  await turn(foe);
  expect(hp(foe)).toBe(given.hp! - Number(after.damage));
  random.mockClear();
  ack(await walk(foe, 10, 4));
  expect(random).not.toHaveBeenCalled();
  dice(...faces);
  ack(await walk(foe, 9, 4));
  expect(hp(foe)).toBe(given.hp! - 2 * Number(after.damage));
  random.mockClear();
  ack(await walk(foe, 10, 4));
  ack(await walk(foe, 9, 4));
  expect(random).not.toHaveBeenCalled();
});

it('5.15, 14.1. «Нашествие насекомых» на двух целях: одни кости, свои спасброски, скрытого гоблина выдавать нельзя', async () => {
  const { given, faces, after } = example('F-2');
  const { hero, foe, gm, player, guest, tv, turn, put, cast, hp } = await table({ more: areas, foe: { hp: given.hp } });
  await put(foe, 9, 4);
  const hidden = ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: true, at: { x: 10, y: 4 }, hp: given.hp } as Command)).id!;
  await turn(hero);
  dice(...faces.slice(-2), ...faces.slice(0,-2));
  random.mockClear();
  ack(await cast('insect-plague', given.slot!, { area: sphere(9, 4, 20) }));
  expect(random).toHaveBeenCalledTimes(faces.length);
  expect([hp(foe), hp(hidden)]).toEqual([given.hp! - Number(after.damage), given.hp! - Number(after.saved)]);
  for (const client of [player, guest, tv]) {
    expect(JSON.stringify(client.traffic)).not.toContain(hidden);
    expect(client.view.field).toMatchObject([{ name: 'Саранча', difficult: true, once: true }]);
    expect(client.view.field![0]!.dc).toBeUndefined();
    const event = events(client).findLast(e => e.cause === 'place')!;
    expect(event).toMatchObject({ shared: { total: after.damage }, results: [{ id: foe, saved: false }] });
    expect([event.results[0]!.save, event.results[0]!.dc]).toEqual([undefined, undefined]);
  }
});

for (const byGm of [false, true]) for (const damage of [false, true]) {
  it(`14.1. Тайное появление, ${byGm ? 'ГМ за героя' : 'игрок'}, ${damage ? 'общий урон' : 'только спасбросок'}. Конец хода открытый`, async () => {
    const { hero, foe, gm, player, guest, tv, turn, put, cast } = await table({ more: areas, foe: { hp: 90 } });
    await put(foe, 9, 4);
    await turn(hero);
    const area = damage ? sphere(9, 4, 20) : { ...cube(8, 4), size: 10, width: 10 };
    // Уже лежащий гоблин не повторяет спасбросок от той же области. Устоял при наложении, упал в конце хода.
    if (!damage) dice(20, 1);
    ack(await cast(damage ? 'insect-plague' : 'grease', damage ? 5 : 1, { area, resolve: { mode: 'normal', private: true } }, byGm ? gm : player));
    const seen = (client: Client) => events(client).filter(e => e.cause === 'place');
    expect(seen(gm).at(-1)).toMatchObject({ private: true, results: [{ id: foe }] });
    expect([player, guest, tv].map(client => seen(client).length > 0)).toEqual([!byGm, false, false]);
    const first = seen(gm).at(-1)!;
    if (!damage) expect(first.results[0]!.saved).toBe(true);
    await turn(foe);
    await turn(hero);
    const last = seen(gm).at(-1)!;
    expect(last.id).not.toBe(first.id);
    if (!damage) expect(last.results[0]!.saved).toBe(false);
    for (const client of [player, guest, tv]) expect(seen(client).at(-1)).toMatchObject({ id: last.id, results: [{ id: foe }] });
  });
}

it('5.15. Общие кости кидает накладывавший область, даже если она задела и его', async () => {
  const { player, hero, cast, turn } = await table({ more: areas });
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  await turn(hero);
  // Игрок в зоне, союзник без листа со своим отдельным спасброском — за её пределами.
  ack(await cast('insect-plague', 5, { area:sphere(3,1,20) }));
  expect(player.view.prompts).toContainEqual(expect.objectContaining({ kind:'save', to:hero }));
  ack(await choose(player,'roll'));
  expect(player.view.prompts).toContainEqual(expect.objectContaining({kind:'damage',label:'Нашествие насекомых',to:hero}));
});
it('5.15. Даже пустая область просит один бросок. Перезапуск посреди вопроса и отмена возвращают действие и ячейку', async () => {
  const path = database(), game = await table({ path, more: areas });
  const { hero, player, turn, cast } = game;
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  await turn(hero);
  ack(await cast('insect-plague', 6, { area: sphere(10, 4, 20) }));
  expect(player.view.prompts).toMatchObject([{kind:'damage',label:'Нашествие насекомых'}]);
  const spell=game.gm.view.combatUndo!;
  await game.app.close();
  const { app, gm } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect(phone.view.prompts).toHaveLength(1);
  // В ходе ответа цена ещё не списана.
  expect(token(gm, hero).slots!.levels[5]!.current).toBe(1);
  ack(await gm.send({ type: 'undo', id: spell }));
  expect([phone.view.prompts, gm.view.field, holdOf(token(gm, hero)), actionsOf(token(gm, hero)).action, token(gm, hero).slots!.levels[5]!.current])
    .toEqual([undefined, undefined, undefined, null, 1]);
});


it('клетка, занятая невидимым для игрока мобом, его не выдаёт', async () => {
  const { gm, player, tv, hero, turn, cast, field } = await table();
  const lurker = ack(await gm.send({ type: 'add', at: { x: 5, y: 4 }, name: 'Лазутчик', color: gm.view.tokens[0]!.color, speed: 30, hp: 9, ac: 12, note: '', hidden: true } as Command)).id!;
  await turn(hero);
  ack(await cast('spiritual-weapon', 2, { at: { x: 5, y: 4 } }));
  expect(field(player)).toEqual([['Божественное оружие', 5, 4]]);
  for (const client of [player, tv]) expect(JSON.stringify(client.traffic)).not.toMatch(new RegExp('Лазутчик|' + lurker));
});

it('свои кубики: удар оружия спрашивает хозяина, приказ от ГМа тоже', async () => {
  const { gm, player, hero, foe, turn, put, cast, answer, hp } = await table({ foe: { hp: 60 } });
  await put(foe, 6, 4);
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  await turn(hero);
  ack(await cast('spiritual-weapon', 2, { at: { x: 5, y: 4 }, target: foe }, gm));
  expect(player.view.prompts).toMatchObject([{ kind:'attack', label:'Божественное оружие', plan:{groups:[{flat:7}]} }]);
  dice(12);
  ack(await answer('roll'));
  dice(5);
  ack(await answer('roll'));
  expect([hp(foe), gm.view.field?.length]).toEqual([51, 1]);
});

it('отмена наложения забирает и ждущий удар оружия: бонусное свободно, второй раз удар не достаётся', async () => {
  const { gm, player, hero, foe, turn, put, cast, answer, hp, slots, bonus, field, undo } = await table({ foe: { hp: 60 } });
  await put(foe, 6, 4);
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  await turn(hero);
  ack(await cast('spiritual-weapon', 2, { at: { x: 5, y: 4 }, target: foe }));
  const {id,to}=gm.view.prompts![0]!,entry=gm.view.combatUndo!;
  expect(gm.view.outcome?.waiting).toBe(true);
  await undo(entry);
  expect([gm.view.prompts, player.view.prompts, field(), slots(), bonus()]).toEqual([undefined, undefined, [], [4, 3, 3, 1], false]);
  expect(gm.view.log!.some(e=>e.id===entry)).toBe(false);
  expect(await player.send({ type: 'answerPrompt', id: to, prompt: id, choice: 'roll', context: gm.view.locationId })).toEqual(refused('stale'));
  // Незавершённая запись удалена. Вернуть только цену и оружие без удара нельзя.
  expect(await gm.send({type:'undo',id:entry})).toEqual(refused('stale'));
  expect([gm.view.prompts,field(),slots(),bonus(),hp(foe)]).toEqual([undefined,[],[4,3,3,1],false,60]);

  ack(await cast('spiritual-weapon', 2, { at: { x: 5, y: 4 }, target: foe }));
  dice(12);
  ack(await answer('roll'));
  dice(5);
  ack(await answer('roll'));
  expect([hp(foe), slots(), bonus(), gm.view.prompts]).toEqual([51, [4, 2, 3, 1], true, undefined]);
});

it('отмена приказа и самого заклинания забирает удар и после перезапуска, посторонняя отмена вопрос не трогает', async () => {
  const path = database(), game = await table({ path, foe: { hp: 60 } });
  const { hero, foe, turn, put, cast, order, health } = game;
  await put(foe, 6, 4);
  await turn(hero);
  dice(1);
  ack(await cast('spiritual-weapon', 2, { at: { x: 5, y: 4 }, target: foe }));
  const spell = game.gm.view.log!.at(-1)!.id;
  ack(await health(foe, { kind: 'damage', amount: 3 }));
  const edit = game.gm.view.log!.at(-1)!.id;
  ack(await game.player.send({ type: 'habit', id: hero, dice: 'hand' }));
  await put(foe, 8, 4);
  await turn(hero);
  ack(await order({at:{x:7,y:4},target:foe}));
  expect([game.field(),game.bonus(),game.gm.view.prompts?.length]).toEqual([[['Божественное оружие',5,4]],false,1]);

  // Старая правка хитов к удару отношения не имеет.
  const asked = game.gm.view.prompts;
  await game.undo(edit);
  expect([game.gm.view.prompts, game.hp(foe)]).toEqual([asked, 60]);
  // Попал, ждут кости урона.
  dice(12);
  ack(await game.answer('roll'));

  await game.app.close();
  const { app, gm } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect(phone.view.prompts).toHaveLength(1);
  const now = () => [gm.view.prompts, phone.view.prompts, (gm.view.field ?? []).map(({ at }) => [at.x, at.y]), actionsOf(token(gm, hero)).bonus, token(gm, foe).health!.current];
  const undo = async (id: string) => ack(await gm.send({ type: 'undo', id }));
  await undo(gm.view.combatUndo!);
  expect(now()).toEqual([undefined, undefined, [[5, 4]], false, 60]);

  // Если мастер отменил сам источник до ответа, приказ более недоступен.
  ack(await play(gm,hero,c=>c.category==='effect' && c.aim.kind==='point',{point:{x:7,y:4}}));
  ack(await choose(phone,phone.view.prompts![0]!.choices.find(c=>c.at===foe)!.id));
  expect(phone.view.prompts).toHaveLength(1);
  await undo(spell);
  expect(now()).toEqual([undefined, undefined, [], false, 60]);
});

it('удар, который все уже видели и который ждёт «Добить или оглушить», уходит с экранов вместе с наложением', async () => {
  const { gm, player, tv, hero, foe, turn, cast, field, bonus, hp, undo } = await table({ foe: { hp: 9 } });
  await turn(hero);
  dice(12, 5);
  ack(await cast('spiritual-weapon', 2, { at: { x: 3, y: 3 }, target: foe }));
  expect(player.view.prompts).toMatchObject([{ kind: 'knockout' }]);
  const { id } = tv.view.outcome!;
  for (const client of [gm, player, tv]) expect(client.view.outcome).toMatchObject({ id, waiting: true, results: [{ id: foe, amount: 9 }] });
  await undo(gm.view.combatUndo!);
  for (const client of [gm, player, tv]) expect(events(client).filter(e => e.undone).map(e => e.id)).toContain(id);
  expect([gm.view.prompts, field(), bonus(), hp(foe)]).toEqual([undefined, [], false, 9]);
});


it('7.8. Огонь в скрытой клетке не выдаёт её ни игроку, ни ТВ. При раскрытии он виден', async () => {
  const { gm, hero, player, tv, turn, cast, draw } = await table(), at = { x: 6, y: 4 };
  await turn(hero);
  ack(await cast('web', 2, { area: cube(5, 4) }));
  const grid = gm.view.grid ?? defaultGrid, uid = gm.view.field![0]!.uid;
  const fog = async (x: number) => ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!,
    mask: paintFog(fillFog(grid, false), grid, { kind: 'rect', points: [{ x: 0, y: 0 }, { x, y: grid.rows - 1 }], radius: 0 }, true) }));
  await fog(5);
  await draw({ kind: 'ignite', uid, at });
  expect(gm.view.field).toMatchObject([{ burning: [at] }, { cells: [at] }]);
  for (const client of [player, tv]) {
    expect(client.view.field).toHaveLength(1);
    const web = client.view.field![0]!;
    expect(web.cells).not.toContainEqual(at);
    expect(web.burning).toBeUndefined();
  }
  await fog(6);
  for (const client of [player, tv]) expect(client.view.field).toMatchObject([{ burning: [at] }, { cells: [at] }]);
});


it('чем держит скрытый эффект и вырвался ли герой из него, знает один мастер', async () => {
  const { gm, tv, player, hero, turn, draw, escape, states } = await table();
  await draw({ kind: 'put', what: { preset: 'webs' }, cells: [{ x: 2, y: 4 }] });
  dice(1);
  await turn(hero);
  expect(states(hero)).toEqual(['restrained']);
  const { uid } = token(gm, hero).effects!.find(e => e.conditions?.includes('restrained'))!;
  ack(await gm.send({ type: 'effect', change: { kind: 'hide', uid, hidden: true } } as Command));
  expect(JSON.stringify(player.view.battle)).not.toMatch(/Опутан паутиной|Вырваться/);
  const before = [player, tv].map(client => client.traffic.length);
  dice(2);
  ack(await escape(hero));
  ack(await choose(gm, 'Акробатика'));
  expect(gm.view.outcome).toMatchObject({ secret: true, results: [{ id: hero, passed: false }] });
  for (const [i, client] of [player, tv].entries()) expect(JSON.stringify(client.traffic.slice(before[i]))).not.toMatch(/Опутан паутиной|Вырваться/);
});


// PHB RU, с. 235 и 288.
it('«Лунный луч» едет вместе с клетками и наездом не бьёт, шипы знает только тот, кто видел наложение', async () => {
  const { gm, tv, player, guest, hero, friend, foe, turn, put, cast, order, wall, undo, field, hp } = await table();
  await put(foe, 9, 4);
  await turn(hero);
  ack(await cast('moonbeam', 2, { area: { ...sphere(7, 4, 5), kind: 'cylinder' } }));
  const before = gm.view.field![0]!.cells;
  await turn(hero);
  random.mockClear();
  ack(await order({ at: { x: 9, y: 4 } }));
  expect(gm.view.field![0]!.cells).toEqual(before.map(({ x, y }) => ({ x: x + 2, y })));
  expect([random.mock.calls.length, hp(foe), actionsOf(token(gm, hero)).action]).toEqual([0, 7, 'used']);
  await undo();
  expect(field()).toEqual([['Лунный луч', 7, 4]]);

  // Ивара от точки отделяет стена. ТВ видят все, и он бы там подсмотрел.
  await put(friend, 2, 8);
  await wall([{ x: 0, y: 7 }, { x: 14, y: 7 }]);
  ack(await cast('spike-growth', 2, { area: { ...sphere(9, 4, 20), kind: 'cylinder' } }));
  expect([gm, player, guest, tv].map(client => field(client).map(([name]) => name))).toEqual([['Шипы'], ['Шипы'], [], []]);
});

/** «Лунный луч» Лии. Его точка — пересечение линий, приказ действует до 60 футов: PHB RU, с. 235–236. Каждый раз новый ход. */
async function moonbeam() {
  const game = await table(), { gm, hero, turn, cast, order } = game;
  return {
    ...game, cells: () => gm.view.field![0]!.cells,
    beam: async (x: number, y: number) => { await turn(hero); ack(await cast('moonbeam', 2, { area: { ...sphere(x, y, 5), kind: 'cylinder' } })); },
    send: async (x: number, y: number) => { await turn(hero); return order({ at: { x, y } }); },
  };
}


it('после перезапуска оружие стоит на месте и слушается', async () => {
  const path = database(), game = await table({ path });
  await game.turn(game.hero);
  ack(await game.cast('spiritual-weapon', 2, { at: { x: 4, y: 4 } }));
  const before = game.gm.view.field!;
  await game.app.close();
  const { app, gm } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect([gm.view.field, phone.view.field![0]!.order]).toEqual([before, before[0]!.order]);
});

// PHB RU, с. 183 и 275.
it('«Туманное облако» прячет моба от игроков и ТВ, а герой внутри видит только себя', async () => {
  const { gm, tv, player, guest, hero, friend, foe, turn, put, cast, undo, field } = await table();
  const seen = (client: Client) => [hero, friend, foe].map(id => client.view.tokens.some(t => t.id === id));
  await put(foe, 9, 4);
  await turn(hero);
  expect([player, guest, tv].map(seen)).toEqual(Array(3).fill([true, true, true]));
  ack(await cast('fog-cloud', 1, { area: sphere(9, 4, 20) }));
  expect([player, guest, tv].map(seen)).toEqual(Array(3).fill([true, true, false]));
  expect(seen(gm)).toEqual([true, true, true]);
  expect([player.view.field![0]!.heavy, player.view.field![0]!.dark, field(tv)]).toEqual([true, undefined, [['Туманное облако', 9, 4]]]);
  await undo();
  expect(seen(player)).toEqual([true, true, true]);

  ack(await cast('fog-cloud', 1, { area: sphere(9, 4, 20) }));
  await put(hero, 8, 4);
  expect([player, guest, tv].map(seen)).toEqual([[true, false, false], [false, true, false], [true, true, false]]);
  // Концентрация кончилась, и туман рассеялся.
  await turn(hero);
  ack(await cast('bless', 1, { targets: [hero] }));
  expect([field(), seen(player)]).toEqual([[], [true, true, true]]);
});


it('скрытый моб ударом оружия выдаёт себя, а просто поставив его — нет', async () => {
  const { gm, player, hero, foe, turn, put, act } = await table({ kind: 'cult-fanatic', foe: { hidden: true } });
  await put(foe, 7, 4);
  await turn(foe);
  ack(await act('spiritual-weapon', { at: { x: 4, y: 2 } }));
  expect([token(gm, foe).hidden, player.view.tokens.some(t => t.id === foe)]).toEqual([true, false]);
  expect(JSON.stringify(player.view.outcome ?? null)).not.toContain(foe);
  await turn(foe);
  ack(await play(gm, foe, /Переместить и ударить/, { point: { x: 3, y: 3 } }));
  ack(await choose(gm, 'Лия'));
  expect([token(gm, foe).hidden, player.view.tokens.some(t => t.id === foe)]).toEqual([undefined, true]);
});

const handBook: Partial<HeroProfile> = { spells: [spell('mage-hand', 0)] };



it('З-8. Рука исчезает и на коротком выходе за 30 футов в середине одного пути. Отмена возвращает её', async () => {
  const { gm, player, hero, foe, turn, cast, field, undo, put, at } = await table({ more: handBook });
  await put(foe, 8, 7);
  await turn(hero);
  ack(await cast('mage-hand', 0, { at: { x: 8, y: 4 } }));
  expect(field()).toEqual([['Волшебная рука', 8, 4]]);
  ack(await player.send({ type: 'move', id: hero, turn: gm.view.turn, context: player.view.locationId, from: { x: 2, y: 4 },
    at: { x: 2, y: 5 }, waypoints: [{ x: 1, y: 4 }], revision: actionsOf(token(player)).revision,
    initiativeRevision: player.view.initiative!.revision } as Command));
  expect(at(hero)).toEqual([2, 5]);
  expect(field()).toEqual([]);
  // Отменяем путь из журнала игрока.
  await undo(gm.view.log!.at(-1)!.id);
  expect(at(hero)).toEqual([2, 4]);
  expect(field()).toEqual([['Волшебная рука', 8, 4]]);
});

const changing = (path?: string) => table({ path, more: { ...more, spells: [spell('polymorph', 4, { ...save('wis'), ...held })] } });


it('Ф-6. Превращение гоблина ограничено ПО, при провале заменяет действия, хиты скрыты от игрока', async () => {
  const { hero, turn, cast, gm, foe, undo, player } = await changing();
  await turn(hero);
  const body = () => token(gm, foe).effects?.find(e => e.form)?.form;
  ack(await cast('polymorph', 4, { targets: [foe], chosen: { beast: 'brown-bear' } }));
  expect(body()).toBeUndefined();
  await undo();
  dice(1);
  ack(await cast('polymorph', 4, { targets: [foe], chosen: { beast: 'wolf' } }));
  ack(await choose(gm,'1'));
  expect(body()).toMatchObject({ kind: 'spell', id: 'wolf', current: 11, max: 11 });
  expect(token(player, foe).health).toBeUndefined();
  expect(token(player, foe).effects?.some(e => e.form)).not.toBe(true);
  await turn(foe);
  expect(gm.view.battle?.find(row => row.id === foe)?.cards.map(c => c.name)).toContain('Укус');
});


const high: Partial<HeroProfile> = {
  slots: { max: [4, 3, 3, 3, 2, 2, 0, 0, 0], used: Array(9).fill(0) },
  spells: [spell('bones-of-the-earth', 6), spell('arcane-gate', 6, held), spell('dancing-lights', 0, held), spell('passwall', 5), spell('phantasmal-force', 2, held),
    spell('darkness', 2, held), spell('daylight', 3), spell('shatter', 2, save('con'))],
};
const uncover = async (gm: Client, ...parts: [Cell, Cell][]) => {
  const grid = gm.view.grid ?? defaultGrid;
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!,
    mask: parts.reduce((mask, points) => paintFog(mask, grid, { kind: 'rect', points, radius: 0 }, true), fillFog(grid, false)) }));
};
const rowsOf = (client: Client) => (client.view.area as { rows?: number[][] }).rows!;

it('PHB 204. Под туманом ни общая область, ни прицел, ни отказ не выдают скрытую стену', async () => {
  const look = async (walled: boolean) => {
    const { gm, player, tv, hero, foe, turn, put, wall, cast, hp } = await table({ more: high });
    await put(foe, 12, 4);
    if (walled) await wall([{ x: 8, y: 0 }, { x: 8, y: 9 }]);
    await uncover(gm, [{ x: 0, y: 0 }, { x: 5, y: 8 }]);
    ack(await gm.send({ type: 'area', area: sphere(8, 4, 15), context: gm.view.locationId!, revision: 0 }));
    const seen = [rowsOf(player), rowsOf(tv)];
    await turn(hero);
    const area = sphere(12, 4, 10), before = hp(foe);
    const command = commandFor(player, hero, 'shatter', pickFor({ area }, 'shatter'));
    const aimed = await player.send({ ...command, type: 'battlePreview', query: 'q' } as Command) as { forecast?: object };
    random.mockReturnValue(1);
    const answer = (await cast('shatter', 2, { area })).type;
    return { open: { seen, forecast: JSON.parse(JSON.stringify(aimed.forecast).replaceAll(hero, 'hero')), answer }, hurt: before - hp(foe) };
  };
  const [plain, walled] = [await look(false), await look(true)];
  expect(plain.open.forecast).toMatchObject({ legal: true, targets: [] });
  expect(walled.open).toEqual(plain.open);
  expect([plain.hurt > 0, walled.hurt]).toEqual([true, 0]);
});

it('Прицел из нескольких клеток и вторая точка: «Кости земли», огоньки, «Магические врата». XGE 153, PHB 230, 236', async () => {
  const { gm, player, hero, foe, turn, put, cast } = await table({ more: high });
  await put(foe, 13, 8);
  await turn(hero);
  const card = (art: string) => player.view.battle!.find(b => b.id === hero)!.cards.find(c => c.art === art)!;
  expect(card('bones-of-the-earth').aim).toMatchObject({ kind: 'cells', max: 6, range: 120 });
  expect(card('dancing-lights').aim).toMatchObject({ kind: 'cells', max: 4 });
  ack(await cast('bones-of-the-earth', 6, { cells: row(2, 6, 8, 10) }));
  expect(gm.view.field!.filter(p => p.name === 'Столб').map(p => p.at.x).sort((a, b) => a - b)).toEqual([6, 8, 10]);
  await turn(hero);
  ack(await cast('arcane-gate', 6, { at: { x: 3, y: 5 } }));
  const prompt = player.view.prompts![0]!;
  expect(prompt.input).toMatchObject({ kind: 'point', from: { x: 2, y: 4 }, range: 500 });
  ack(await player.send({ type: 'answerPrompt', context: player.view.locationId, prompt: prompt.id, id: prompt.to, choice: 'point', point: { x: 15, y: 6 } } as Command));
  for (let n = 0; n < 2; n++) ack(await choose(player, 'Слева'));
  expect(gm.view.field!.filter(p => /врат/i.test(p.name)).map(p => p.at.x).sort((a, b) => a - b)).toEqual([3, 15]);
});

it('Воображаемое видят цель, наложивший и мастер, после перезапуска тоже. PHB 264', async () => {
  const path = database(), { gm, tv, player, guest, hero, foe, turn, cast, app, login } = await table({ more: high, path });
  await turn(hero);
  random.mockReturnValue(1);
  ack(await cast('phantasmal-force', 2, { target: foe }));
  expect([gm, player, guest, tv].map(c => c.view.field?.length ?? 0)).toEqual([1, 1, 0, 0]);
  await app.close();
  const again = await setup(path), phone = await connect(again.app);
  ack(await phone.send({ type: 'login', key: login.key! }));
  expect([again.gm.view.field!.length, phone.view.field!.length]).toEqual([1, 1]);
});

it('Сквозь проход в стене идут и смотрят, рядом стена цела. PHB 264', async () => {
  const { gm, player, hero, foe, turn, put, wall, cast, walk, at } = await table({ more: high });
  await put(foe, 14, 8);
  await wall([{ x: 4, y: 0 }, { x: 4, y: 9 }]);
  await turn(hero);
  expect(await walk(hero, 4, 4)).toMatchObject({ type: 'reject' });
  ack(await cast('passwall', 5, { area: { kind: 'line', origin: { x: 4, y: 4 }, size: 20, width: 5, angle: 0 } }));
  if (gm.view.prompts?.length) ack(await choose(gm, 'Камень'));
  ack(await walk(hero, 4, 4));
  expect(at(hero)).toEqual([4, 4]);
  expect(gm.view.field).toMatchObject([{ opens: true, cells: row(4, 4, 5, 6, 7) }]);
  await turn(hero);
  ack(await walk(hero, 3, 4));
  expect(player.view.ink!.wall).toBe('M4 0L4 4M4 5L4 9');
});
