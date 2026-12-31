import { answer, commandFor, play } from './battle-play.ts';
import type { RollInput } from '@garizs/dnd-core/mechanic';
import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, setup } from './table-fixture.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const refused = (reason: string) => ({ type: 'reject', reason });

const more: Partial<HeroProfile> = {
  attacks: [...profile.attacks, { id: 'sword', name: 'Длинный меч', toHit: 9, critFrom: 20, offHand: false, damageType: 'slashing', reach: 5, damage: '1d8+4', magical: false, extraDamage: [] }],
  spells: [...profile.spells, { ...profile.spells[0]!, id: 'cure-wounds', level: 1, save: null, mod: 4 }],
};
const cell: Cell = { x: 3, y: 4 }, away: Cell = { x: 9, y: 8 };

/** Лия в 2,4 с мечом +9. Волк «Тень», КД 13, скрыт мастером. */
async function table({ at = cell, hidden = true, own, path }: { at?: Cell; hidden?: boolean; own?: true; path?: string } = {}) {
  const game = await battle({ kind: 'wolf', path, more, foe: { name: 'Тень', at, hidden } });
  const { gm, player, hero, turn } = game, context = gm.view.locationId;
  await turn(hero);
  if (own) ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  return { ...game,
    swing: ({ at,target }: { at?:Cell; target?:string }, attackId = 'sword') => player.send(commandFor(player,hero,attackId,
      { ...(at && {point:at}), ...(target && {targets:[target]}) })),
    roll: (roll?: RollInput, by: Client = player) => by.send({ type: 'answerPrompt', id: hero, prompt: by.view.prompts![0]!.id, choice: 'roll', context, ...(roll && { roll }) }),
    note: () => gm.view.log!.at(-1)!.notes, action: () => actionsOf(token(gm, hero)).action };
}
/** Всё, что пришло на экран: номера заменены порядком появления, время и случайный код стола убраны. */
function heard(client: Client, from: number) {
  const ids = new Map<string, string>();
  return JSON.stringify(client.traffic.slice(from), (key, value: unknown) => ['at', 'expiresAt'].includes(key) && typeof value === 'number' ? 0 : value).replace(/\/j\/\d+/g, '')
    // Номер команды включает номер сцены, героя и ревизию его карточек.
    // Сравниваем и число этих номеров, и порядок их повторного использования.
    // Номер карточек — свёртка с номером героя, у двух столов она разная сама по себе.
    .replace(/(?<="revision":)\d{6,}/g, n => ids.get(n) ?? (ids.set(n, 'ход ' + ids.size), ids.get(n)!))
    .replace(/(?<="id":")[\w-]{43}(?=")/g, id => ids.get(id) ?? (ids.set(id, 'карта ' + ids.size), ids.get(id)!))
    .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, id => ids.get(id) ?? (ids.set(id, 'номер ' + ids.size), ids.get(id)!));
}

// PHB RU, с. 194–195: цель, которой не видно, бьют с помехой, и о промахе говорят одинаково.
it.each([{ own: undefined }, { own: true as const }])('пустая клетка и промах по скрытому неотличимы для телефонов и ТВ, кубики свои: $own', async ({ own }) => {
  const told: string[][] = [], notes: unknown[] = [];
  for (const at of [cell, away]) {
    const { gm, tv, player, guest, foe, swing, roll, note, action } = await table({ at, own });
    const out = [player, guest, tv], from = out.map(c => c.traffic.length);
    random.mockClear();
    if (!own) dice(16, 3);
    ack(await swing({ at: cell }));
    if (own) {
      expect(player.view.prompts).toMatchObject([{ kind: 'attack', choices: [{id:'roll'}], plan: { kind: 'attack', mode: 'disadvantage' } }]);
      // Отказ на одну кость не выдаёт, есть ли там кто-то.
      expect(await roll({ by: 'hand', faces: [3] })).toMatchObject({ reason: 'roll' });
      ack(await roll({ by: 'hand', faces: [16, 3] }));
    } else expect(random).toHaveBeenCalledTimes(2);
    expect(player.view.outcome).toMatchObject({ label: 'Длинный меч', results: [], blind: { at: cell, hit: false, attack: { mode: 'disadvantage', natural: 3, total: 12 } } });
    expect([action(), gm.view.prompts, token(gm, foe).hidden, token(gm, foe).health!.current]).toEqual(['used', undefined, true, 11]);
    told.push(out.map((c, i) => heard(c, from[i]!)));
    notes.push(note());
    for (const c of out) for (const word of [foe, 'Тень', 'пуст', 'Промах по']) expect(JSON.stringify(c.traffic), word).not.toContain(word);
  }
  expect(told[0]).toEqual(told[1]);
  expect(notes).toEqual([['Промах по: Тень'], ['Удар в пустую клетку']]);
});

it('попал: свой урон и клетка без имени и хитов, цель не раскрыта, отмена возвращает всё', async () => {
  const { gm, tv, player, guest, foe, swing, action } = await table();
  dice(15, 12, 5);
  ack(await swing({ at: cell }));
  for (const client of [player, guest, tv]) {
    expect(client.view.outcome).toMatchObject({ results: [], blind: { at: cell, hit: true, amount: 9, types: [{ type: 'slashing', amount: 9 }], damage: { total: 9 } } });
    for (const word of [foe, 'Тень', 'absorbed', 'applied', '"why"']) expect(JSON.stringify(client.traffic), word).not.toContain(word);
  }
  expect(gm.view.outcome).toMatchObject({ results: [{ id: foe, hit: true, amount: 9, applied: 9, why: ['Помеха: Цели не видно'] }] });
  expect(token(gm, foe)).toMatchObject({ hidden: true, health: { current: 2 } });
  ack(await gm.send({ type: 'undo', id: gm.view.outcome!.id }));
  expect([token(gm, foe).health!.current, action()]).toEqual([11, null]);
  // «Добить или оглушить» назвало бы упавшего.
  dice(15, 12, 8);
  ack(await swing({ at: cell }));
  expect([token(gm, foe).health!.current, gm.view.prompts]).toEqual([0, undefined]);
});

it('видимого бьют как обычно, до клетки надо достать, вопрос переживает перезапуск', async () => {
  const seen = await table({ hidden: false });
  expect([await seen.swing({ at: cell }), await seen.swing({ at: { x: 2, y: 4 } }), await seen.swing({ at: cell, target: seen.foe }), seen.action()])
    .toEqual([refused('invalid'), refused('invalid'), refused('invalid'), null]);
  const path = database(), game = await table({ own: true, path });
  expect([await game.swing({ at: { x: 4, y: 4 } }), await game.swing({ target: game.foe }), game.action()]).toEqual([refused('range'), refused('access'), null]);
  ack(await game.swing({ at: cell }));
  await game.app.close();
  const { app, gm } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  ack(await game.roll({ by: 'hand', faces: [15, 12] }, phone));
  expect(phone.view.prompts).toMatchObject([{ plan: { kind: 'damage' } }]);
  expect(phone.view.prompts![0]).not.toHaveProperty('target');
  ack(await game.roll({ by: 'hand', faces: [5] }, phone));
  expect([phone.view.outcome!.results, token(gm, game.foe).health!.current]).toEqual([[], 2]);
});

/** Волк «Тень» в 3,4 вплотную к Лии, дым на названных клетках. from: с какого места слушать экраны, раньше волка ещё видели. */
async function smoke(cells: readonly Cell[]) {
  const game = await battle({ kind: 'wolf', foe: { name: 'Тень', at: cell } }), { gm, player, guest, tv, foe, turn } = game;
  ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', cells: [...cells],
    what: { custom: { name: 'Туман', art: 'spell:fog-cloud', heavy: true } } } }));
  await turn(foe);
  const out = [player, guest, tv], from = out.map(c => c.traffic.length);
  const raw = () => out.map((c, i) => JSON.stringify(c.traffic.slice(from[i])));
  return { ...game, out, raw, events: () => out.map((c, i) => c.traffic.slice(from[i]).flatMap(m => m.type === 'view' && m.view.outcome ? [m.view.outcome] : [])) };
}
const silent = (raws: string[], ...words: string[]) => { for (const raw of raws) for (const word of ['Тень', 'Укус', '"attack"', '"damage"', 'к20', ...words]) expect(raw, word).not.toContain(word); };

// Удар из завесы раненый чувствует, а кто ударил, где он стоит и что выбросил, не знает никто, кроме мастера.
it('враг из тумана: урон и промах видны над героем, а сам враг, его имя и бросок нет', async () => {
  const { gm, hero, foe, strike, raw, events, out } = await smoke([cell]);
  // В-55. В тумане атакующий тоже не видит героя.
  dice(2,11);
  ack(await strike());
  const mark = { actor: '', unseen: true, label: 'Удар из завесы' };
  for (const [last] of events().map(list => list.slice(-1))) expect(last).toEqual({ ...mark, id: gm.view.outcome!.id, results: [{ id: hero, hit: false, critical: false, amount: 0 }] });
  silent(raw(), foe);
  expect(gm.view.outcome).toMatchObject({ actor: foe, results: [{ hit: false, attack: { natural: 2 } }] });

  await gm.send({ type: 'turn', id: foe });
  // Оставляем спасбросок от падения игроку, чтобы поймать и промежуточный ответ.
  ack(await out[0]!.send({ type: 'habit', id: hero, dice: 'hand' }));
  dice(15, 16, 3, 2);
  ack(await strike());
  const hurt = gm.view.outcome!.results[0]!;
  expect(hurt.amount).toBeGreaterThan(0);
  for (const client of out) expect(client.view.outcome).toMatchObject({ ...mark, waiting: true, results: [{ id: hero, hit: true, amount: hurt.amount, types: [{ type: 'piercing', amount: hurt.amount }] }] });
  silent(raw().slice(1), foe);
  expect(raw()[0]).not.toContain(foe);
  ack(await gm.send({ type: 'undo', id: gm.view.outcome!.id }));
  for (const client of out) expect(client.view.outcome).toMatchObject({ ...mark, undone: true });
  for (const text of raw()) for (const word of [foe, 'Тень']) expect(text, word).not.toContain(word);
});

it('кому раненого не видно, тот об ударе из тумана не слышит', async () => {
  const { player, tv, hero, foe, strike, raw, events } = await smoke([cell, { x: 2, y: 4 }]);
  expect(tv.view.tokens.some(t => t.id === hero)).toBe(true);
  dice(2);
  ack(await strike());
  expect(events().map(list => list.length)).toEqual([1, 0, 1]);
  expect(player.view.outcome).toMatchObject({ unseen: true, results: [{ id: hero, hit: false }] });
  silent(raw(), foe);
});

// PHB RU, с. 183: в густой завесе не видно и стоящего вплотную. Касанию глаза не нужны.
it('в тумане союзника лечат касанием и спасают, а о враге рядом стол молчит', async () => {
  const { gm, player, hero, friend, foe, turn, put, health } = await table({ hidden: false });
  await put(friend, 2, 5);
  const cells = [2, 3].flatMap(x => [3, 4, 5].map(y => ({ x, y })));
  ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', cells,
    what: { custom: { name: 'Туман', art: 'spell:fog-cloud', heavy: true } } } }));
  ack(await health(friend, { kind: 'set', max: 20, current: 0, temp: 0 }));
  await turn(hero);
  expect(player.view.tokens.map(t => t.id)).toEqual([hero]);
  const cure = (target: string) => play(player,hero,'Лечение ран',{targets:[target]});
  const aid = (target: string) => play(player,hero,'Первая помощь',{targets:[target]});
  expect([await cure(foe), await aid(foe)]).toEqual([refused('access'), refused('access')]);
  dice(12);
  ack(await aid(friend));
  expect(token(gm, friend).deathSaves).toMatchObject({ stable: true });
  await turn(hero);
  dice(6);
  ack(await cure(friend));
  expect(token(gm, friend).health!.current).toBe(10);
  await put(friend, 2, 7);
  await turn(hero);
  expect(await cure(friend)).toEqual(refused('access'));
});

// PHB RU, с. 183, 194–195. Стол сам этого не считает, но касание остаётся касанием.
it.each(['умение', 'заклинание'] as const)('в тумане союзника касаются: %s', async what => {
  const spells = ['guidance', 'haste'].map(id => ({ ...profile.spells[0]!, id, level: id === 'guidance' ? 0 : 3, save: null }));
  const { gm, player, hero, friend, foe, turn, put } = await battle({ more: { spells,
    slots:{...profile.slots,max:[4,3,2,0,0,0,0,0,0]},
    resources:['lay-on-hands','celestial-healing-light'].map(id=>({id,max:1,used:0,reset:'long' as const,unlimited:false})),
    abilities: [{ id: 'lay-on-hands', addsAction: false, economy: 'action', perTurn: null, cost: null },
      { id: 'celestial-healing-light', addsAction: false, economy: 'action', perTurn: null, cost: null, aim: { range: 60, harmful: false } }] } });
  await put(friend, 2, 5);
  const context = gm.view.locationId, cells = [2, 3].flatMap(x => [3, 4, 5, 6].map(y => ({ x, y })));
  ack(await gm.send({ type: 'place', context, revision: gm.view.fieldRevision!, change: { kind: 'put', cells,
    what: { custom: { name: 'Туман', art: 'spell:fog-cloud', heavy: true } } } }));
  await turn(hero);
  expect(player.view.tokens.map(t => t.id)).toEqual([hero]);
  const touch = (target: string, { act = 'lay-on-hands', spell = 'guidance' } = {}) => {
    return play(player,hero,what === 'умение' ? (act === 'lay-on-hands' ? /Наложение рук/ : /Лечащий свет|Исцеляющий свет/) :
      spell === 'guidance' ? /Указание/ : /Ускорение/,{targets:[target]});
  };
  // Кого надо видеть и до кого не касанием, того в тумане не выбрать.
  expect(await touch(friend, { act: 'healing-light', spell: 'haste' })).toEqual(refused('access'));
  // Враг рядом себя не выдаёт, и союзник, которого мастер скрыл, тоже.
  expect(await touch(foe)).toEqual(refused('access'));
  ack(await gm.send({ type: 'figure', id: foe, revision: 0, figure: { size: 'small', side: 'party', facing: 0 } }));
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  expect(await touch(foe)).toEqual(refused('access'));
  await put(friend, 2, 6);
  expect(await touch(friend)).toEqual(refused('access'));
  await put(friend, 2, 5);
  expect(actionsOf(token(gm, hero)).action).toBeNull();
  ack(await touch(friend));
  // Наложение рук спрашивает, сколько хитов отдать.
  const [amount] = player.view.prompts ?? [];
  if (amount) ack(await answer(player, amount.choices[0]!.id));
  expect(actionsOf(token(gm, hero)).action).toBe('used');
  expect(gm.view.outcome?.actor).toBe(hero);
  if (what === 'умение') expect(gm.view.outcome?.results).toContainEqual(expect.objectContaining({id:friend}));
  else expect(token(gm, friend).effects?.some(e=>e.name === 'Указание')).toBe(true);
});

// PHB RU, с. 192, 197. Телефон не знает, лежит ли союзник в тумане, и просит обо всём сразу. До траты действия он не узнаёт ничего.
it.each(['стол', 'сам'] as const)('«Помощь» в тумане: стоящему обычная, упавшему первая помощь, кидает %s', async by => {
  const { gm, player, guest, hero, friend, foe, turn, put, health } = await battle({ kind: 'wolf', foe: { name: 'Тень', at: cell }, more: {
    abilities: [{ id: 'base:help#0', addsAction: false, economy: 'action', perTurn: null, cost: null, aim: { range: 5, harmful: false } }] } });
  await put(friend, 2, 5);
  const context = gm.view.locationId, cells = [2, 3].flatMap(x => [3, 4, 5, 6].map(y => ({ x, y })));
  ack(await gm.send({ type: 'place', context, revision: gm.view.fieldRevision!, change: { kind: 'put', cells, what: { custom: { name: 'Туман', art: 'spell:fog-cloud', heavy: true } } } }));
  if (by === 'сам') ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  await turn(hero);
  const help = (target:string, aid?:true) => play(player,hero,c=>c.part === (aid?'Помочь касанием':'Помочь с проверкой'),{targets:[target]});
  const action = () => actionsOf(token(gm, hero)).action;
  // Враг рядом себя не выдаёт, и без пометки стол никого не находит.
  expect([await help(foe, true), await help(friend), action()]).toEqual([refused('access'), refused('access'), null]);
  const standing = JSON.stringify(player.view.atHand);
  random.mockClear();
  ack(await help(friend, true));
  expect(random).not.toHaveBeenCalled();
  expect([action(), gm.view.outcome]).toMatchObject(['used',{actor:hero,label:'Помощь'}]);
  expect(token(gm,friend).effects?.some(e=>e.name === 'Помощь в проверке')).toBe(true);
  ack(await gm.send({ type: 'undo', id: gm.view.outcome!.id }));

  ack(await health(friend, { kind: 'set', max: 20, current: 0, temp: 0 }));
  await turn(hero);
  // О том, что он упал, телефон не узнал.
  expect([JSON.stringify(player.view.atHand), player.view.tokens.map(t => t.id)]).toEqual([standing, [hero]]);
  if (by === 'стол') dice(12);
  ack(await help(friend, true));
  if (by === 'сам') {
    // Незавершённое действие теперь видно как вопрос и черновик до записи в журнал.
    expect(gm.view.outcome).toMatchObject({actor:hero,waiting:true});
    expect(gm.view.outcome).not.toHaveProperty('about');
    expect(player.view.prompts?.[0]).toMatchObject({to:hero,kind:'check'});
    ack(await player.send({ type: 'answerPrompt', id: hero, prompt: player.view.prompts![0]!.id, choice: 'roll', context, roll: { by: 'hand', faces: [12] } }));
  }
  expect(token(gm, friend).deathSaves).toMatchObject({ stable: true });
  expect(gm.view.prompts ?? []).toEqual([]);
  expect([action(), gm.view.outcome]).toMatchObject(['used', { label: 'Первая помощь', results: [{ id: friend, stable: true }] }]);
  // Что вышло, знает тот, чья рука. Кто ни того, ни другого не видит, не знает ничего.
  expect(player.view.outcome).toMatchObject({ label: 'Первая помощь', results: [{ id: friend, stable: true, check: { total: expect.any(Number) } }] });
  expect(guest.view.outcome).toBeUndefined();
  expect(await help(friend, true)).toEqual(refused('access'));
  // Дальше вытянутой руки его не нащупать.
  ack(await health(friend, { kind: 'set', max: 20, current: 10, temp: 0 }));
  await put(friend, 2, 6);
  await turn(hero);
  expect(await help(friend, true)).toEqual(refused('access'));
});

// Владелец узнаёт имя и клетку союзника под рукой. Враг, ничей и скрытый мастером себя не выдают, гостю и ТВ не говорят ничего.
it('о союзнике под рукой в тумане знает только владелец героя', async () => {
  const { gm, tv, player, guest, hero, friend, foe, turn, put } = await battle({ kind: 'wolf', foe: { name: 'Тень', at: cell } });
  const context = gm.view.locationId, cells = [1, 2, 3].flatMap(x => [3, 4, 5, 6].map(y => ({ x, y }))), name = token(gm, friend).name;
  await put(friend, 2, 5);
  expect(player.view.atHand).toBeUndefined();
  ack(await gm.send({ type: 'place', context, revision: gm.view.fieldRevision!, change: { kind: 'put', cells,
    what: { custom: { name: 'Туман', art: 'spell:fog-cloud', heavy: true } } } }));
  await turn(hero);
  expect(player.view.tokens.map(t => t.id)).toEqual([hero]);
  expect(player.view.atHand).toEqual([{ id: friend, name, x: 2, y: 5 }]);
  // Вид до тумана ещё мог быть в пути, поэтому считаем с этого места.
  const from = [player, guest, tv].map(c => c.traffic.length);
  const side = async (side: 'neutral' | 'party') => ack(await gm.send({ type: 'figure', id: foe, revision: token(gm, foe).figureRevision ?? 0, figure: { size: 'small', side, facing: 0 } }));
  await side('neutral');
  expect(player.view.atHand).toHaveLength(1);
  const heard = [player, guest, tv].map((c, i) => JSON.stringify(c.traffic.slice(from[i])).includes('Тень'));
  expect(heard).toEqual([false, false, false]);
  await side('party');
  expect(player.view.atHand!.map(one => one.id).sort()).toEqual([friend, foe].sort());
  // Крупный занимает все свои клетки и на экране хозяина.
  await put(friend, 3, 5);
  ack(await gm.send({ type: 'figure', id: friend, revision: token(gm, friend).figureRevision ?? 0, figure: { size: 'large', side: 'party', facing: 90 } }));
  expect(player.view.atHand!.find(one => one.id === friend)).toEqual({ id: friend, name, x: 3, y: 5, figure: { size: 'large' } });
  ack(await gm.send({ type: 'figure', id: friend, revision: token(gm, friend).figureRevision ?? 0, figure: { size: 'medium', side: 'party', facing: 0 } }));
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  await put(friend, 2, 6);
  expect(player.view.atHand).toBeUndefined();
  expect(JSON.stringify([guest, tv].map(c => c.traffic))).not.toContain('atHand');
});

it('Удар в скрытую клетку · половина укрытия защищает без подсказки о цели', async () => {
  const { gm, player, guest, tv, hero, foe, swing, bench } = await table();
  const scene=bench.campaign().scenes[0]!;
  scene.engine!.active.push({ kind:'effect', key:'прикрыт', ref:'effect:swarmkeeper-mighty-swarm',
    origin:'skill:swarmkeeper-mighty-swarm',source:foe,bearer:foe,slot:0,cast:'cover',created:0,
    stacks:1,choices:{},expiry:[],hidden:true });
  // КД 13. Ровно 13 с бонусом, по прикрытой цели нужен 15.
  dice(12, 4);
  ack(await swing({ at: cell }));
  expect(token(gm, foe).health!.current).toBe(11);
  for (const client of [player, guest, tv]) {
    expect(client.view.outcome).toMatchObject({ results: [], blind: { at: cell, hit: false, attack: { total: 13 } } });
    expect(JSON.stringify(client.traffic)).not.toContain('Скрытое укрытие');
    expect(JSON.stringify(client.traffic)).not.toContain(foe);
  }
});
