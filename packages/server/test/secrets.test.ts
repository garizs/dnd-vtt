import { play, answer as respond } from './battle-play.ts';
import { createHash, randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { creature } from '@garizs/dnd-core/data/creatures';
import { editBody } from '@garizs/dnd-core/mob';
import { libraryClient } from '@vtt/shared/table/library.ts';
import type { Command, Token } from '@vtt/shared/table/protocol.ts';
import type { RestChange } from '@vtt/shared/table/rest.ts';
import type { SavesInfo } from '@vtt/shared/table/saves.ts';
import { fillFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';
import { renamedMob, spokenName } from '../src/guise.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { bookCreatures } from '@garizs/dnd-core/book';
import { ack, connect, database, edit, mapClosed, savesOf, gather, setup, withoutIds } from './table-fixture.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { battle, copyOf, profile, token, type Client } from './battle-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
afterEach(() => { random.mockReset(); });
const same = (n: number, face: number) => Array<number>(n).fill(face);

// Числа врага нарочно редкие, чтобы не совпасть с координатой или счётчиком:
// КД 23, бонусы +37 и +39, прибавки урона 43 и 47, сложность 57, инициатива 29,
// грань 16, хиты 311 и остатки 305, 293, 280 после каждого попадания.
const numbers = [16, 23, 29, 37, 39, 43, 47, 57, 280, 293, 305, 311];
const formulas = ['7d8', '14d8', '3d6', '+37', '+39', '+43', '+47', 'Сл 57', 'Сложность'];
// Поля, которых нет в сообщениях телефонам и ТВ ни при каком исходе.
const fields = ['absorbed', 'applied', 'participants', 'rider', 'dc', 'ac', 'stats', 'activeWeapons', 'creatureActs', 'recharging', 'perDay', 'combatUndo', 'scores',
  'hiddenFrom', 'passed', 'fieldRevision', 'chaseBy', 'flyby', 'mobDice', 'known', 'chain', 'trod', 'secret', 'note', 'exempt', 'disguised'];

/** Всё, что получили телефоны и ТВ вместе. Рисунки, номера и цвета случайны и к правилам не относятся. */
const wire = (clients: Client[]) => withoutIds(JSON.stringify(clients.map(c => c.traffic.filter(m => m.type !== 'image').map(m => m.type !== 'view' ? m
  // Сложность своих же заклинаний игрок знает: из поиска убраны только карточки его героя.
  : { ...m, view: { ...m.view, battle: m.view.battle?.filter(row => row.id !== m.view.self) } })))
  ).replace(/"#?[0-9a-f-]{6,}"/g, '""');
/** Ни чисел врага, ни его формул, ни закрытых полей. */
function clean(clients: Client[], title: string, more: { numbers?: number[]; fields?: string[] } = {}) {
  const text = wire(clients);
  for (const n of [...numbers, ...more.numbers ?? []]) expect(text, title + ': число ' + n).not.toMatch(new RegExp('[:,[]' + n + '[,}\\]]'));
  for (const formula of formulas) expect(text, title + ': ' + formula).not.toContain(formula);
  for (const field of [...fields, ...more.fields ?? []]) expect(text, title + ': поле ' + field).not.toContain('"' + field + '":');
}
const events = (clients: Client[]) =>
  clients.flatMap(c => c.traffic.flatMap(m => m.type === 'view' && m.view.outcome ? [m.view.outcome] : []));
function values(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(values) : [];
}

/** Враг с этими числами. */
const rare = {
  ac: 23, hp: 311, note: 'Яд, Сл 57. Сложность знает только мастер.',
  creature: { srd: 'goblin', size: 'small', type: 'humanoid', initiative: 29, darkvision: 60, speeds: {}, attacks: [
    { name: 'Скимитар', hit: 37, reach: 5, damage: '7d8+43' }, { name: 'Короткий лук', hit: 39, damage: '3d6+47' },
  ] },
} satisfies Partial<Extract<Command, { type: 'add' }>>;

// Архитектура переделки, раздел 5. Ищутся значения, а не только имена полей.
it('ни одно число врага не доходит до телефонов и ТВ за весь бой', async () => {
  // Один «Щит» от предмета: спрашивают один раз, дальше платить нечем.
  const ward = { id: 'ward', max: 1, used: 0, reset: 'long' as const, unlimited: false };
  const shield = { ...profile.spells[0]!, id: 'shield', level: 1, economy: 'reaction' as const, save: null, resourceId: 'ward', fixedSlot: 1 };
  const game = await battle({ more: { resources: [...profile.resources, ward], spells: [...profile.spells, shield] },
    hp: { current: 90, max: 160, temp: 0 }, foe: rare });
  const { gm, tv, player, guest, hero, foe, health, turn, strike, shoot, flame } = game;
  const out = [player, guest, tv];
  const context = gm.view.locationId;
  const byFoe = (fields: object) => [{ id: hero, critical: false, ...fields }];
  ack(await health(foe, { kind: 'temp', amount: 6 }));

  // Новый вид сообщения добавляется сюда строкой: что произошло, грани, действие, что увидят все.
  const fight: { title: string; dice?: number[]; run: () => Promise<unknown>; seen?: object[] }[] = [
    { title: 'сбор инициативы', dice: [16, 16, 10, 10], run: async () => {
      await gather(gm);
      ack(await gm.send({ type: 'initiativeRoll', context, call: gm.view.initiativeCall!.id, id: foe, previous: gm.view.initiativeCall!.entries[foe]!.id,
        roll: { kind: 'digital', mode: 'normal' } }));
      const { id, revision } = gm.view.initiativeCall!;
      ack(await gm.send({ type: 'finishInitiative', context, call: id, revision, start: true, force: true }));
    } },
    { title: 'вопрос о «Щите»', dice: [16], run: async () => { await turn(foe); ack(await strike());
      expect(player.view.prompts).toMatchObject([{ kind: 'reaction', by: foe, strike: { total: 53, armor: 12 }, choices: [{ armor: 17 }, { pass: true }] }]);
    } },
    { title: 'удар', dice: same(7, 3), run: async () => ack(await game.answer('0')),
      seen: byFoe({ asked: true, hit: true, attack: { kind: 'sum', total: 53 }, amount: 64, types: [{ type: 'slashing', amount: 64 }] }) },
    { title: 'отмена удара', run: async () => ack(await gm.send({ type: 'undo', id: gm.view.outcome!.id })) },
    { title: 'единица на кости', dice: [1], run: async () => { await turn(foe); ack(await strike()); },
      seen: byFoe({ hit: false, amount: 0 }) },
    { title: 'двадцать, «Щит» предложен, но не нужен, герой падает', dice: [20, ...same(14, 4)],
      run: async () => { await turn(foe); ack(await strike()); ack(await game.answer('pass')); },
      seen: byFoe({ asked: true, hit: true, critical: true, amount: 99, types: [{ type: 'slashing', amount: 99 }] }) },
    { title: 'герой поднят', run: async () => ack(await health(hero, { kind: 'heal', amount: 60 })) },
    { title: 'выстрел по лежащему, с помехой', dice: [16, 16, 2, 2, 3], run: async () => { await turn(foe); await game.put(foe, 6, 4); ack(await strike(1)); ack(await game.answer('0', gm)); },
      seen: byFoe({ asked: true, hit: true, attack: { kind: 'sum', total: 55 }, amount: 54, types: [{ type: 'piercing', amount: 54 }] }) },
    { title: 'герой встал и попал, часть ушла во временные хиты', dice: [15, 8], run: async () => {
      await turn(hero);
      ack(await player.send({ type: 'action', id: hero, change: { kind: 'stand' },
        revision: token(gm, hero).actions!.revision, initiativeRevision: gm.view.initiative!.revision }));
      ack(await shoot());
    } },
    { title: 'герой промахнулся', dice: [10], run: async () => { await turn(hero); ack(await shoot()); } },
    { title: 'враг провалил спасбросок', dice: [5, 6, 6], run: async () => { await turn(hero); ack(await flame()); },
      seen: [{ id: foe, saved: false, amount: 12, types: [{ type: 'radiant', amount: 12 }], damage: expect.objectContaining({ total: 12 }) }] },
    { title: 'враг прошёл спасбросок', dice: [13], run: async () => { await turn(hero); ack(await flame()); },
      seen: [{ id: foe, saved: true, amount: 0 }] },
    { title: 'мастер показал урон на ТВ', run: async () => ack(await health(foe, { kind: 'damage', amount: 13 }, gm, { showDamage: true })) },
    { title: 'последний удар', dice: [15, 8], run: async () => {
      ack(await health(foe, { kind: 'set', max: 311, current: 7, temp: 0 }));
      await turn(hero);
      ack(await shoot());
    }, seen: [expect.objectContaining({ id: foe, hit: true, amount: 12 })] },
    { title: 'конец боя', run: () => turn(null) },
  ];

  for (const { title, dice = [], run, seen } of fight) {
    for (const face of dice) random.mockReturnValueOnce(face);
    const before = random.mock.calls.length;
    await run();
    expect(random.mock.calls.length - before, title + ': кости').toBe(dice.length);
    if (seen) for (const client of out) expect(client.view.outcome?.results, title).toEqual(seen);
    clean(out, title);
  }

  // Все экраны сразу: рядом с итогом врага нет числа, вычитанием которого находится бонус.
  const strikes = events(out).filter(e => e.actor === foe);
  expect(strikes.length).toBeGreaterThanOrEqual(3 * 5);
  for (const { results } of strikes) for (const r of results) {
    expect(Object.keys(r).filter(key => !['id', 'asked', 'hit', 'critical', 'attack', 'amount', 'types'].includes(key))).toEqual([]);
    expect(values(r).filter(n => n !== r.attack?.total && n !== r.amount)).toEqual([]);
  }
  // Бросок героя открыт целиком, но спасбросок врага против него — только исход.
  const [shot] = events([guest]).filter(e => e.actor === hero);
  expect(shot!.results).toEqual([{ id: foe, hit: true, critical: false, amount: 12, types: [{ type: 'piercing', amount: 12 }],
    attack: expect.objectContaining({ formula: '1d20+9', natural: 15, total: 24 }), damage: expect.objectContaining({ total: 12 }) }]);
  expect(events(out).every(e => e.results.every(r => !r.save))).toBe(true);
  expect(tv.traffic.some(m => m.type === 'view' && m.view.impacts?.some(hit => 'amount' in hit && hit.amount === 13))).toBe(true);
  // Мастер по-прежнему видит расчёт целиком.
  expect(events([gm]).some(e => e.results.some(r => r.absorbed === 6 && r.applied === 6 && r.attack))).toBe(true);
  expect(events([gm]).some(e => e.results.some(r => r.save?.total === 7))).toBe(true);
  expect(token(gm, foe).health!.current).toBe(0);
});

// Правила 8.1, 8.5 и 8.9. Первый страж скрыт на поле, второй приходит волной на втором раунде.
// Их броски 18 и 17, итоги 47 и 46: ни грани, ни итога, ни прибавки +29 на телефонах и ТВ нет и после прихода.
it('скрытый враг и волна не видны ни в расстановке, ни до своего раунда', async () => {
  const { gm, tv, player, guest, hero, friend } = await battle();
  const out = [player, guest, tv];
  const name = 'Костяной страж';
  const scene = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id: scene, prep: true }));
  const context = gm.view.locationId!;
  const stage = async (cmd: Command) => ack(await gm.send({ ...cmd, context: gm.view.locationId }));
  for (const [layer, x] of [['entry', 1], ['cover', 7]] as const) await stage({ type: 'zone', layer, on: true, mapRevision: gm.view.mapRevision!,
    shape: { kind: 'rect', points: [{ x, y: 3 }, { x: x + 2, y: 5 }], radius: 0 } });
  const wave = (await stage({ type: 'wave', wave: null, round: 2 })).id!;
  // Номер шаблона тот же, что у волны: ищется один раз.
  const guard = { ...monsterDetails('goblin')!.mob, ...rare, type: 'add', name, origin: { id: wave, version: 1 } } as const;
  await stage({ ...guard, hidden: true, at: { x: 8, y: 4 } });
  await stage({ ...guard, hidden: false, at: { x: 9, y: 6 }, wave });

  const pass = async (by = gm) => ack(await by.send({ type: 'advance', id: gm.view.turn!, revision: by.view.initiative!.revision }));
  const place = async (by: Client, id: string, y: number) => ack(await by.send({ type: 'placeHero', context: by.view.locationId!, id, at: { x: 2, y },
    call: by.view.muster!.call }));
  const roll = async (by: Client, id: string, total: number) => ack(await by.send({ type: 'initiativeRoll', context: by.view.locationId!, id,
    call: by.view.initiativeCall!.id, previous: null, roll: { kind: 'physical', total } }));
  let lurker = '', late = '';
  const secret = { numbers: [17, 18, 46], fields: ['waves', 'entry', 'cover', 'surprised', 'waiting', 'template', 'origin', 'prep'] };
  const steps: { title: string; dice?: number[]; run: () => Promise<unknown> }[] = [
    { title: 'запуск', dice: [18], run: async () => {
      await gm.send({ type: 'startScene', id: context }).then(ack);
      lurker = gm.view.tokens.find(t => t.hidden)!.id;
      late = gm.view.waves![0]!.tokens[0]!.id;
      expect(gm.view.initiativeCall!.entries[lurker]).toMatchObject({ bonus: 29, total: 47 });
    } },
    { title: 'место', run: async () => { await place(player, hero, 4); await place(guest, friend, 5); } },
    { title: 'бросок', run: async () => { await roll(player, hero, 19); await roll(guest, friend, 11); } },
    { title: 'отметки «Врасплох»', run: () => stage({ type: 'surprise', call: gm.view.initiativeCall!.id, ids: [lurker, friend] }) },
    { title: 'старт, первым ходит скрытый', run: async () => {
      const { id: call, revision } = gm.view.initiativeCall!;
      await stage({ type: 'finishInitiative', context: gm.view.locationId!, call, revision, start: true });
      expect(gm.view).toMatchObject({ turn: lurker, initiative: { order: [lurker, hero, friend], scores: { [lurker]: 47 } } });
      for (const { view } of out) expect(view).toMatchObject({ turn: null, masterTurn: true, initiative: { order: [hero, friend], round: 1 } });
    } },
    { title: 'ход скрытого', run: () => pass() },
    { title: 'ходы героев', run: async () => { await pass(player); expect(gm.view.turn).toBe(friend); } },
  ];
  for (const { title, dice = [], run } of steps) {
    for (const face of dice) random.mockReturnValueOnce(face);
    const before = random.mock.calls.length;
    await run();
    expect(random.mock.calls.length - before, title + ': кости').toBe(dice.length);
    clean(out, title, secret);
    const raw = JSON.stringify(out.map(c => c.traffic));
    for (const hidden of [name, lurker, late, wave, scene, gm.view.waves![0]!.id]) expect(raw, title + ': ' + hidden).not.toContain(hidden);
  }
  // Всё это у мастера есть, значит, искать было что.
  expect(gm.view).toMatchObject({ entry: expect.any(String), cover: expect.any(String), template: scene, waves: [{ round: 2, tokens: [{ id: late }] }] });
  expect(token(gm, friend).effects).toMatchObject([{ key: 'surprised' }]);

  random.mockReturnValueOnce(17);
  await pass(guest);
  expect(gm.view.initiative).toMatchObject({ round: 2, order: [lurker, late, hero, friend], scores: { [lurker]: 47, [late]: 46 } });
  // Пришедшего видно по имени и месту в очереди, о скрытом по-прежнему ни слова: и номер пришедшего на него не намекает.
  for (const { view } of out) {
    expect(view.initiative!.order).toEqual([late, hero, friend]);
    expect(view.tokens.find(t => t.id === late)).toMatchObject({ name, x: 9, y: 6 });
  }
  await pass();
  for (const { view } of out) expect(view.turn).toBe(late);
  clean(out, 'приход волны', secret);
  const raw = JSON.stringify(out.map(c => c.traffic));
  for (const hidden of [name + ' 1', name + ' 2', lurker, wave, scene]) expect(raw, 'приход волны: ' + hidden).not.toContain(hidden);
});
// SRD 5.1 p. 277. Укус +14, 4к6 + 8, затем Сл 21 Телосложения.
it('вопрос о спасброске не выдаёт ни сложность, ни бонус врага', async () => {
  const { gm, tv, player, guest, hero, foe, turn, strike, answer } = await battle({ kind: 'pit-fiend', hp: { current: 90, max: 90, temp: 0 } });
  const out = [player, guest, tv];
  await turn(foe);
  ack(await player.send({type:'habit',id:hero,dice:'hand'}));
  for (const face of [9, 1, 1, 1, 1]) random.mockReturnValueOnce(face);
  ack(await strike());
  expect(gm.view.prompts).toMatchObject([{ kind: 'save', to: hero, ability: 'con', dc: 21 }]);
  expect(player.view.prompts).toMatchObject([{ kind: 'save', by: foe, plan: { groups: [{ flat: 1 }] } }]);
  for (const client of [guest, tv]) expect(client.view.prompts).toBeUndefined();
  random.mockReturnValueOnce(6);
  ack(await answer('roll'));
  // Свой бросок открыт целиком, исход называет сервер, остальное решает мастер.
  for (const client of out) expect(client.view.outcome!.results).toEqual([{ id: hero, hit: true, critical: false, asked: true,
    amount: 12, types: [{ type: 'piercing', amount: 12 }], attack: { kind: 'sum', total: 23 },
    after: { saved: false, ...(client === player && { save: expect.objectContaining({ natural: 6, total: 7 }) }) } }]);
  expect(token(gm, hero).effects?.flatMap(e => e.conditions)).toContain('poisoned');
  const text = wire(out);
  for (const secret of ['"dc"', '"secret"', 'Сл 21', 'эффект вручную', '+14', '4d6']) expect(text, secret).not.toContain(secret);
  for (const n of [14, 21]) expect(text, 'число ' + n).not.toMatch(new RegExp('[:,[]' + n + '[,}\\]]'));
});

// SRD 5.1, с. 286 и 315. Дракон: Сл 21, 18к6 огнём, перезарядка 5–6. Архимаг: Сл 17, бонус атаки +9, ячейки 4, 3, 3, 3, 3, 1, 1, 1, 1.
it('дыхание, перезарядка и ячейки врага видны только мастеру', async () => {
  const { gm, tv, player, guest, hero, foe, turn, answer, put, friend } = await battle({ kind: 'adult-red-dragon', hp: { current: 90, max: 90, temp: 0 },
    foe: { at: { x: 4, y: 3 }, hp: 311, ac: 23 } });
  const out = [player, guest, tv];
  await turn(foe);
  ack(await player.send({type:'habit',id:hero,dice:'hand'}));
  await put(friend, 10, 3);
  random.mockReturnValueOnce(6);
  for (const face of same(18, 2)) random.mockReturnValueOnce(face);
  const { x, y } = token(gm, foe);
  ack(await play(gm, foe, 'mob:fire-breath', { point: { x, y }, direction: { x: x - 1, y: y + 1 } }));
  expect(gm.view.prompts).toMatchObject([{ kind: 'save', to: hero, ability: 'dex', dc: 21 }]);
  expect(player.view.prompts).toMatchObject([{ kind: 'save', by: foe, label: 'Огненное дыхание', plan: { groups: [{ flat: 3 }] } }]);
  ack(await answer('roll'));
  for (const client of out) expect(client.view.outcome).toEqual(expect.objectContaining({ label: 'Огненное дыхание', shared: { kind: 'sum', total: 36 },
    results: [{ id: hero, asked: true, saved: false, amount: 36, types: [{ type: 'fire', amount: 36 }], ...(client === player && { save: expect.objectContaining({ natural: 6, total: 9 }) }) }] }));
  expect(gm.view.battle?.find(b => b.id === foe)?.cards.find(c => c.art === 'mob:fire-breath')?.reason).toBeTruthy();
  random.mockReturnValueOnce(4);
  await turn(foe);
  expect(gm.view.log!.at(-1)!.notes).toEqual([expect.stringContaining('к6 4')]);
  const text = wire(out);
  for (const secret of ['"dc"', '"secret"', 'к6 ', '18d6', 'fire-breath', 'Мультиатака']) expect(text, secret).not.toContain(secret);
  for (const field of ['creatureActs', 'recharging', 'stats', 'ac', 'rider']) expect(text, field).not.toContain('"' + field + '":');
  for (const n of [21, 23, 311]) expect(text, 'число ' + n).not.toMatch(new RegExp('[:,[]' + n + '[,}\\]]'));

  await turn(null);
  ack(await gm.send({ type: 'remove', id: foe }));
  const mage = ack(await gm.send({ ...monsterDetails('archmage')!.mob, type: 'add', hidden: false, at: { x: 3, y: 4 } })).id!;
  await turn(mage);
  ack(await play(gm, mage, /Доспехи мага|Доспех мага/, { targets: [mage] }));
  expect(token(gm, mage).slots!.levels[0]).toEqual({ level: 1, max: 4, current: 3 });
  for (const client of out) for (const key of ['slots', 'spent', 'effects', 'stats', 'actions']) expect(token(client, mage), key).not.toHaveProperty(key);
});

// Место на поле: числа знает мастер, о скрытом игроки не знают ничего, пока не попали в него.
it('место не выдаёт ни чисел, ни того, что мастер его скрыл', async () => {
  const { gm, tv, player, guest, foe, turn } = await battle({ foe: rare });
  const out = [player, guest, tv];
  const put = async (name: string, cells: { x: number; y: number }[], secret?: true) => ack(await gm.send({ type: 'place', context: gm.view.locationId,
    revision: gm.view.fieldRevision!, change: { kind: 'put', cells, secret, what: { custom: {
      name, art: 'damage:acid', damage: { dice: '7d8+43', type: 'acid' }, save: { ability: 'con', dc: 57, half: true }, condition: 'poisoned' } } } })).id!;
  await turn(foe);
  const trap = await put('Ловушка', [{ x: 6, y: 1 }], true);
  // Герой уже внутри, но сработать месту ещё не пришлось.
  await put('Западня', [{ x: 2, y: 4 }], true);
  await put('Лужа', [{ x: 7, y: 7 }]);
  clean(out, 'места', { fields: ['zone', 'spares'] });
  expect(wire(out)).toContain('Лужа');
  for (const word of ['Ловушка', 'Западня', trap]) expect(JSON.stringify(out.map(c => c.traffic))).not.toContain(word);
  expect(gm.view.field).toMatchObject([{ secret: true, dc: 57 }, { secret: true, dc: 57 },
    { dc: 57, note: 'Каждая клетка и начало хода: спасбросок ТЕЛ, Сл 57, при провале 7к8 + 43 кислотой, «Отравленный», при успехе половина' }]);
});

// SRD 5.1, с. 396: Сл 11, бонус +3, удар оружием 1к8 + 1. «Паутину» жрец получает от мастера.
it('оружие и паутина моба: на телефонах и ТВ нет ни приказа, ни бонуса, ни сложности, ни заклинаний его хода', async () => {
  const { gm, tv, player, guest, hero, foe, turn, put, answer } = await battle({ kind: 'cult-fanatic', hp: { current: 60, max: 60, temp: 0 } });
  const out = [player, guest, tv];
  await put(foe, 7, 4);
  await turn(foe);
  for (const face of [17, 5]) random.mockReturnValueOnce(face);
  ack(await play(gm, foe, /Божественное оружие/, { point: { x: 3, y: 4 } }));
  if (gm.view.prompts?.[0]?.kind === 'target') ack(await respond(gm, gm.view.prompts[0].choices.find(c => c.at === hero)!.id));
  expect(token(gm, foe).actions?.bonus).toBeTruthy();
  expect(gm.view.field?.find(f => f.name === 'Божественное оружие')).toBeDefined();
  ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', what: { preset: 'webs' }, dc: 57, cells: [{ x: 2, y: 4 }] } }));
  ack(await player.send({type:'habit',id:hero,dice:'hand'}));
  random.mockReturnValueOnce(1);
  await turn(hero);
  ack(await answer('roll'));
  ack(await player.send({type:'habit',id:hero,dice:'table'}));
  expect(player.view.battle?.find(r => r.id === hero)?.cards.some(c => c.category === 'effect' && !c.reason)).toBe(true);
  random.mockReturnValueOnce(1);
  ack(await play(player, hero, c => c.category === 'effect' && !c.reason && /Вырваться|Освободиться/i.test(c.part ?? c.name)));
  if (player.view.prompts?.[0]?.kind==='choose') ack(await answer('0'));
  expect(gm.view.outcome).toMatchObject({ results: [{ id: hero, dc: 57, passed: false }] });
  clean(out, 'оружие и паутина', { fields: ['turnSpells', 'spares'] });
  for (const word of ['"order":{', '1к8 + 1', '1d8+1', 'spiritual-weapon"']) expect(wire(out).replaceAll('"spell:spiritual-weapon"', ''), word).not.toContain(word);
});

// S-12. До удачного броска о враге не известно ничего, после него открыта одна КД. Сложность, исход и опасность не уходят никогда.
it('осмотр и намерение не выдают ни сложности, ни того, что не открыто', async () => {
  const { gm, tv, player, guest, hero, foe, turn } = await battle({ foe: rare });
  const out = [player, guest, tv], context = gm.view.locationId, more = { fields: ['cr', 'passive', 'guard', 'reveal'] };
  const study = async (way: 'lore' | 'perception' | 'insight', face: number) => {
    await turn(hero);
    random.mockReturnValueOnce(face);
    ack(await player.send({ type: 'study', id: hero, target: foe, way, context, revision: actionsOf(token(gm, hero)).revision, initiativeRevision: gm.view.initiative!.revision }));
  };
  await study('lore', 2);
  await study('insight', 17);
  ack(await gm.send({ type: 'mood', id: foe, text: 'Боится' }));
  random.mockReturnValueOnce(9);
  ack(await gm.send({ type: 'askCheck', ids: [foe], save: 'dex', dc: 57, secret: false }));
  expect(gm.view.outcome!.results).toMatchObject([{ id: foe, dc: 57, passed: false }]);
  clean(out, 'осмотр', more);
  for (const client of [player, guest]) expect(client.view.studies).toEqual({ [foe]: { kind: 'Гуманоид', mood: 'Боится', ways: expect.any(Array) } });
  await study('perception', 15);
  for (const client of [player, guest]) expect(client.view.studies![foe]).toMatchObject({ ac: 23, wound: 'whole' });
  clean([tv], 'КД открыта', { fields: [...more.fields, 'studies', 'mood', 'ways'] });
  expect(wire([player, guest])).not.toMatch(/[:,[](57|311|37|39)[,}\]]/);
});

// Правила 3.8–3.10. Кто заметил и насколько он внимателен, знает мастер. Засада не выдаёт себя тем, что увидела героя.
it('попытка спрятаться не говорит, кто заметил героя', async () => {
  const { gm, tv, player, guest, hero, foe, turn } = await battle({ foe: { ...rare, at: { x: 7, y: 4 } } });
  const out = [player, guest, tv], context = gm.view.locationId;
  const spy = ack(await gm.send({ ...monsterDetails('spy')!.mob, type: 'add', name: 'Соглядатай', hidden: true, at: { x: 8, y: 6 } })).id!;
  ack(await gm.send({ type: 'zone', layer: 'cover', on: true, context, mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [{ x: 2, y: 4 }, { x: 2, y: 4 }], radius: 0 } }));
  await turn(hero);
  random.mockReturnValueOnce(11);
  ack(await play(player, hero, 'hide'));
  expect(gm.view.log!.at(-1)!.notes).toEqual(['Лия · заметили: Соглядатай']);
  for (const client of out) expect(client.view.outcome!.results).toEqual([{ id: hero, check: expect.objectContaining({ total: 14 }) }]);
  clean(out, 'спрятался', { fields: ['cr', 'passive', 'cover', 'why'] });
  for (const word of [spy, 'Соглядатай', 'заметил', 'Заметил']) expect(JSON.stringify(out.map(c => c.traffic)), word).not.toContain(word);
});

// Отдых группы: чужим — только лица и кто готов. Кости, причины, итог и присланное листом туда не уходят.
it('отдых героя не рассказывает о нём другому игроку и ТВ', async () => {
  const { gm, tv, player, guest, hero, friend } = await battle({ hp: { current: 41, max: 83, temp: 0 }, more: { mods: { str: 1, dex: 3, con: 2, int: 0, wis: 4, cha: 0 } } });
  const rest = (client: Client, change: RestChange) => client.send({ type: 'rest', ...(client !== gm && { id: client.view.self }), change });
  ack(await gm.send({ type: 'health', id: friend, revision: 0, change: { kind: 'set', current: 0, max: 30, temp: 0 } }));
  ack(await rest(gm, { kind: 'call', what: 'long' }));
  // Почему Ивара не ждут, знают он сам и мастер.
  for (const client of [gm, guest]) expect(client.view.rest!.heroes[1]).toMatchObject({ state: 'out', why: 'down' });
  ack(await rest(gm, { kind: 'stop', rest: gm.view.rest!.id }));
  ack(await rest(player, { kind: 'call', what: 'short' }));
  const { id } = gm.view.rest!;
  ack(await rest(gm, { kind: 'seat', rest: id, hero: friend, as: 'out' }));
  random.mockReturnValueOnce(7);
  ack(await rest(player, { kind: 'die', rest: id, die: 10 }));
  ack(await rest(player, { kind: 'result', rest: id, done: true, result: { own: '{"тайна":1}',
    base: { sheet: player.view.sheet!.revision, health: token(player).healthRevision ?? 0, slots: token(player).slots!.revision },
    profile: { ...profile, mods: { str: 1, dex: 3, con: 2, int: 0, wis: 4, cha: 0 }, hp: { current: 50, max: 83, temp: 0 } } } }));
  expect(player.view.rest).toMatchObject({ phase: 'over', gains: [{ what: 'hp', from: 41, to: 50, max: 83 }] });
  expect(token(gm, hero).health!.current).toBe(50);
  for (const client of [guest, tv]) for (const m of client.traffic) if (m.type === 'view' && m.view.rest) {
    const { heroes, ...rest } = m.view.rest, others = heroes.filter(h => h.id !== client.view.self);
    expect(Object.keys(rest).filter(key => !['id', 'kind', 'phase', 'by', 'stopped', 'text'].includes(key))).toEqual([]);
    for (const h of others) expect(Object.keys(h).filter(key => !['id', 'name', 'color', 'portrait', 'art', 'state'].includes(key))).toEqual([]);
  }
  for (const secret of ['тайна', '"base"', '"profile"']) for (const client of [gm, guest, tv]) expect(wire([client]), secret).not.toContain(secret);
  clean([tv], 'отдых', { numbers: [41, 50, 83], fields: ['gains', 'rests', 'restWait'] });
});

// Название сцены читают только с ТВ: в бою, между боями и после смены сцены.
it('название сцены видит ТВ, а на телефон оно не уходит', async () => {
  const { gm, tv, player, guest, turn, hero } = await battle({ hp: { current: 41, max: 83, temp: 0 } }), first = gm.view.locationId!, second = 'Логово Костяного герцога';
  ack(await gm.send({ type: 'updateScene', id: first, name: 'Шепчущий мост', music: null }));
  await turn(hero);
  expect([tv.view.initiative, tv.view.locationName]).toEqual([expect.anything(), 'Шепчущий мост']);
  ack(await gm.send({ type: 'turn', id: null, revision: gm.view.initiative!.revision }));
  expect([tv.view.initiative, tv.view.locationName]).toEqual([undefined, 'Шепчущий мост']);
  const id = ack(await gm.send({ type: 'createScene', name: second, music: null })).id!;
  expect(wire([tv])).not.toContain(second);
  ack(await gm.send({ type: 'showScene', id }));
  expect([tv, player].map(client => client.view.locationId)).toEqual([id, id]);
  expect(tv.view.locationName).toBe(second);
  for (const word of ['Шепчущий мост', second, 'locationName']) expect(wire([player, guest]), word).not.toContain(word);
});

// Подготовка: посреди чужого хода и под картинкой ГМ собирает другую сцену. На телефонах и ТВ не меняется ничего.
it('подготовка сцены не доходит до телефонов и ТВ ни в бою, ни под картинкой', async () => {
  const { gm, tv, player, guest, turn, hero } = await battle({ hp: { current: 41, max: 83, temp: 0 } }), out = [tv, player, guest];
  await turn(hero);
  const shown = gm.view.activeId!, name = 'Логово Костяного герцога', foe = 'Костяной герцог', frames = () => out.map(client => client.traffic.length);
  const mob = { ...rare, type: 'add', name: foe, speed: 30, color: colors[3], hidden: false } as const;
  for (const covered of [false, true]) {
    if (covered) {
      ack(await gm.send({ type: 'selectScene', id: shown }));
      ack(await gm.send({ type: 'present', image: 'data:image/jpeg;base64,/9j/YWJj', caption: '' }));
    }
    const before = frames();
    const id = ack(await gm.send({ type: 'createScene', name: name + (covered ? ' 2' : ''), music: null, prep: true })).id!;
    const one = ack(await gm.send({ ...mob, at: { x: 5, y: 5 } })).id!;
    ack(await gm.send({ type: 'cloneMob', mob: one }));
    ack(await gm.send({ type: 'hide', id: one, hidden: true }));
    const now = () => ({ context: id, revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision! });
    ack(await gm.send({ type: 'terrain', ...now(), change: { kind: 'draw', material: 'door', points: [{ x: 2, y: 2 }, { x: 2, y: 3 }], secret: true } }));
    ack(await gm.send({ type: 'zone', context: id, layer: 'entry', on: true, mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], radius: 0 } }));
    ack(await gm.send({ type: 'lighting', context: id, revision: gm.view.lightingRevision!, lighting: { ambient: 'dark', sources: [{ at: { x: 3, y: 3 }, bright: 20, dim: 40 }], darkvision: {} } }));
    ack(await gm.send({ type: 'mark', context: id, revision: gm.view.markRevision!, mapRevision: gm.view.mapRevision!, change: { from: null, mark: { x: 4, y: 4, kind: 'cache', label: 'Тайник герцога', note: 'Ключ под плитой', revealed: true } } }));
    ack(await gm.send({ type: 'place', context: id, revision: gm.view.fieldRevision!, change: { kind: 'put', cells: [{ x: 6, y: 6 }], what: { custom: { name: 'Кипящая кровь', art: 'spell:fog-cloud', heavy: true } } } }));
    ack(await gm.send({ type: 'updateScene', id, name: name + (covered ? ' 2' : ''), music: { videoId: 'dQw4w9WgXcQ', start: 0 }, note: 'Герцог сбежит через тайник' }));
    ack(await gm.send({ type: 'erase', ...now(), points: [{ x: 1, y: 1 }], radius: 0, walls: [], fog: true }));
    ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id }));
    ack(await gm.send({ type: 'undo', id: gm.view.sceneRedo!.id }));
    ack(await gm.send({ type: 'copyScene', id, prep: true }));
    ack(await gm.send({ type: 'deleteScene', id }));
    ack(await gm.send({ type: 'undo', id: gm.view.listUndo!.id }));
    expect(frames()).toEqual(before);
  }
  for (const word of [name, foe, 'Тайник герцога', 'Ключ под плитой', 'Кипящая кровь', 'dQw4w9WgXcQ', 'Герцог сбежит', 'sceneUndo', 'sceneRedo', 'listUndo', 'locations', 'secret', 'partySize', '"picture"']) expect(wire(out), word).not.toContain(word);
});

// Лист под занавесом, картинкой и туманом работает, а от сцены на телефоне только её номер.
it('закрытая карта не выдаёт ни врага, ни соседа, что бы за ней ни происходило', async () => {
  const name = 'Костяной страж', image = 'data:image/jpeg;base64,/9j/YWJj', portrait = 'data:image/jpeg;base64,/9j/ZGVm';
  const { gm, tv, player, guest, hero, friend, foe, health, turn, strike } = await battle({ hp: { current: 90, max: 160, temp: 0 }, foe: { ...rare, name, portrait } });
  const out = [player, guest, tv], context = gm.view.locationId!, place = gm.view.locationName!;
  const add = async (change: object) => ack(await gm.send({ type: 'effect',
    change: { kind: 'add', targets: [hero, friend], from: foe, what: { condition: 'frightened' }, until: [{ minutes: 1 }], ...change } } as Command));
  const fog = async (mask: string | null) => ack(await gm.send({ type: 'fog', context, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask }));
  const ways = [
    { why: { curtain: true }, close: async (on: boolean) => ack(await gm.send({ type: 'curtain', closed: on })) },
    { why: {}, close: async (on: boolean) => ack(await gm.send({ type: 'present', image: on ? image : null, caption: on ? 'Письмо' : '' })) },
    { why: { fogged: true }, close: (on: boolean) => fog(on ? fillFog(defaultGrid, false) : null) },
  ] as const;
  await turn(foe);
  await add({});
  await add({ what: { condition: 'restrained' }, save: { ability: 'str', dc: 57, at: 'turnEnd' }, concentration: true, until: undefined });
  await add({ what: { condition: 'blinded' }, hidden: true });
  const hold = token(gm, foe).effects!.find(e => e.uid === e.concentration)!.uid;
  for (const { why, close } of ways) {
    const title = JSON.stringify(why), offsets = [player, guest].map(c => c.traffic.length);
    await close(true);
    // Под картинкой мастер карту не правит, под занавесом не бьёт.
    if (!('curtain' in why) && !('fogged' in why)) expect(await health(foe, { kind: 'damage', amount: 6 })).toMatchObject({ reason: 'paused' });
    else {
      ack(await health(foe, { kind: 'damage', amount: 6 }));
      ack(await gm.send({ type: 'place', context, revision: gm.view.fieldRevision!, change: { kind: 'put', what: { preset: 'webs' }, dc: 57, cells: [{ x: 7, y: 7 }] } }));
    }
    if ('fogged' in why) {
      // По опутанному бьют с преимуществом: две к20 (PHB 2014, с. 292).
      const faces = [16, 16, ...same(7, 3)], before = random.mock.calls.length;
      for (const face of faces) random.mockReturnValueOnce(face);
      ack(await strike());
      expect(random.mock.calls.length - before).toBe(faces.length);
      expect(token(gm, hero).health!.current).toBe(26);
    }
    for (const [i, client] of [player, guest].entries()) {
      mapClosed(client, why);
      const text = JSON.stringify(client.traffic.slice(offsets[i])), other = i ? hero : friend;
      expect(text).not.toBe('[]');
      for (const secret of [name, foe, hold, other, i ? profile.name : 'Ивар', place, portrait, image, 'Письмо', 'blinded', token(gm, foe).portrait!]) {
        expect(text, title + ': ' + secret).not.toContain(secret);
      }
    }
    clean(out, title);
    await close(false);
    for (const client of [player, guest]) expect(client.view.tokens.map(t => t.id)).toEqual(expect.arrayContaining([hero, friend, foe]));
  }
});

// Кого ждут, знают все. Почему ждут и за кого ходит мастер, знает только он, а закрытая карта не говорит ни о чём.
it('ожидание пропавшего игрока не выдаёт, чего именно ждут', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  try {
    const game = await battle({ foe: rare }), { gm, tv, player, guest, hero, foe, turn } = game, out = [tv, guest];
    await turn(foe);
    await player.close();
    await vi.advanceTimersByTimeAsync(12_000);
    await turn(hero);
    expect(gm.view.hold).toEqual([{ id: hero, name: profile.name, why: 'turn' }]);
    for (const { view } of [...out, { view: gm.view.preview! }]) expect(view.hold).toEqual([{ id: hero, name: profile.name }]);
    expect(guest.view.links).toEqual(gm.view.links);

    ack(await gm.send({ type: 'curtain', closed: true }));
    mapClosed(guest, { curtain: true });
    expect([tv.view.links, tv.view.hold, gm.view.hold!.length, gm.view.links!.length]).toEqual([undefined, undefined, 1, 2]);
    ack(await gm.send({ type: 'curtain', closed: false }));
    ack(await gm.send({ type: 'present', image: 'data:image/jpeg;base64,/9j/YWJj', caption: '' }));
    mapClosed(guest);
    expect([tv.view.links, tv.view.hold, gm.view.hold!.length]).toEqual([undefined, undefined, 1]);
    // Под картинкой мастер тоже может не ждать.
    ack(await gm.send({ type: 'without', ids: [hero] }));
    ack(await gm.send({ type: 'present', image: null, caption: '' }));
    expect([gm.view.without, gm.view.hold]).toEqual([[hero], undefined]);
    clean(out, 'ожидание', { fields: ['why', 'without', 'aside'] });
  } finally { vi.useRealTimers(); }
});

it('о падении стола и о сохранениях знает только ГМ, о падении — минуту', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const restarted = Date.now();
    const { gm, tv, player, code } = await setup(database(), undefined, { restarted, broken() {}, online() {}, long: () => () => {} });
    ack(await player.send({ type: 'join', code, name: 'Мира', speed: 30, color: colors[0] }));
    expect(gm.view.restarted).toEqual({ at: restarted });
    // Свои сохранения ГМ видит: иначе искать было бы нечего.
    expect(gm.view.saved).toMatchObject({ n: expect.any(Number) });
    const [table, phone] = [tv, player].map(client => client.traffic.flatMap(m => m.type === 'view' ? [m.view] : []));
    for (const view of [...table!, ...phone!]) for (const part of [view, view.preview ?? {}, view.live ?? {}]) {
      expect(part).not.toHaveProperty('restarted');
      expect(part).not.toHaveProperty('saved');
    }
    expect([gm.view.preview, table!.length > 0, phone!.length > 0]).toEqual([expect.not.objectContaining({ restarted: expect.anything() }), true, true]);
    vi.setSystemTime(restarted + 60_000);
    ack(await gm.send({ type: 'curtain', closed: true }));
    expect(gm.view.restarted).toBeUndefined();
  } finally { vi.useRealTimers(); }
});

it('кому дали уровень и что лежит в листе героя, ТВ и другой игрок не узнают', async () => {
  const path = database(), first = await battle({ path, nickname: 'Сова', more: { inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 } }), { hero } = first;
  await first.app.close();
  const text = '["Призрак"]', books = createHash('sha256').update(text).digest('hex');
  edit(path, (campaign, db) => {
    db.prepare('INSERT INTO images VALUES (?, ?)').run(books, text);
    const binding = campaign.sheets![hero]!;
    Object.assign(binding.saved!, { books, short: true });
  });
  const { app, code, gm, tv, player } = await setup(path), guest = await connect(app);
  ack(await player.send({ type: 'login', key: first.login.key! }));
  ack(await guest.send({ type: 'returnHero', code, nickname: 'Ивар' }));
  ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [hero] } }));
  expect(tv.view.leveled).toMatchObject({ heroes: [{ id: hero, from: 5, to: 6 }] });
  ack(await player.send({ type: 'level', id: hero, change: { kind: 'choosing', on: true } }));
  expect(gm.view.heroDesk![hero]).toMatchObject({ level: 5, grow: 6, choosing: true, short: true });
  const next = { ...profile, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10, level: 6 };
  ack(await player.send({ type: 'hero', id: hero, profile: next, character: copyOf(next, 'Сова').character, lines: ['+ Зелье лечения'],
    base: { sheet: player.view.sheet!.revision, health: token(player).healthRevision ?? 0, slots: token(player).slots!.revision } }));
  expect(gm.view.log!.at(-1)!.notes).toEqual(['Лия: уровень 5 → 6', '+ Зелье лечения']);
  ack(await player.send({ type: 'inventory', id: hero, revision: player.view.sheet!.revision, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 3, pp: 0 }, lines: ['золото 5 → 3'] }));
  expect(gm.view.log!.at(-1)!.notes).toEqual(['золото 5 → 3']);
  for (const viewer of [tv, guest]) expect(JSON.stringify(viewer.traffic)).not.toContain('золото 5');
  const secret = ['short', 'books', 'character', 'grow', 'choosing', 'heroDesk', 'saved', 'profile'];
  for (const viewer of [tv, guest]) for (const field of secret) expect(JSON.stringify(viewer.traffic), field).not.toContain('"' + field + '":');
  for (const viewer of [tv, guest]) expect(JSON.stringify(viewer.traffic)).not.toContain('Зелье лечения');
  // Сама копия и книги не уходят и ГМу.
  for (const field of ['books', 'character', 'profile']) expect(JSON.stringify(gm.traffic), field).not.toContain('"' + field + '":');
});

it('о возврате листа другого героя не узнают ни телефон соседа, ни ТВ', async () => {
  const path = database(), rope = { uid: 'rope', baseId: null, magicId: null, custom: { name: 'Верёвка' }, qty: 1, equipped: false, attuned: false };
  const game = await battle({ path, nickname: 'Сова', more: { inventory: [rope], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 } }), { gm, player, tv, guest, hero } = game;
  const call = savesOf(game), { rows } = (await call({ kind: 'save', name: 'Точка' })).json().info as SavesInfo;
  ack(await player.send({ type: 'inventory', id: hero, revision: player.view.sheet!.revision, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 3, pp: 0 } }));
  expect((await call({ kind: 'hero', id: rows.find(r => r.kind === 'own')!.id, hero })).statusCode).toBe(200);
  expect(gm.view.log!.at(-1)).toMatchObject({ cause: 'heroBack', title: 'Возврат героя' });
  expect(player.view.sheet!.inventory).toEqual([rope]);
  for (const word of ['heroBack', 'Возврат героя', 'лист от', 'Верёвка', 'Точка']) expect(JSON.stringify([tv.traffic, guest.traffic]), word).not.toContain(word);
});

it('дневник игрока знает только его телефон: ни ГМ, ни ТВ, ни сосед, ни журнал, ни отказ', async () => {
  const path = database(), { app, gm, tv, player, guest, login, hero } = await battle({ path, nickname: 'Сова', more: { inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 } });
  const text = 'Барон-мой-отец', { root, epoch } = player.view.sheet!;
  const put = (url: string, payload: object) => app.inject({ method: 'PUT', url: '/api/table/hero' + url, payload,
    headers: { authorization: 'Bearer ' + login.key!, 'x-hero-root': root + ' ' + epoch } });
  expect((await put('/texts', { set: { notes: { text, n: 0 }, 'story.past': { text, n: 0 } } })).statusCode).toBe(200);
  expect((await put('/texts', { set: { notes: { text, n: 1, more: text } } })).statusCode).toBe(400);
  expect((await put('/texts', { set: { notes: { text: text.repeat(20_000), n: 1 } } })).statusCode).toBe(413);
  for (const url of ['/texts', '/books']) for (const body of [(await put(url, { data: text })).body, (await put(url, { set: { notes: text } })).body]) expect(body).not.toContain(text);
  // После записи все экраны и журнал обновились ещё раз.
  ack(await gm.send({ type: 'health', id: hero, revision: token(gm, hero).healthRevision ?? 0, change: { kind: 'damage', amount: 1 } }));
  for (const [who, client] of Object.entries({ gm, tv, guest, player })) expect(JSON.stringify(client.traffic), who).not.toContain(text);
  for (const client of [gm, tv, guest]) expect(JSON.stringify(client.traffic)).not.toContain('"epoch":');
  const db = new DatabaseSync(path, { readOnly: true });
  for (const table of ['journal', 'log', 'steps', 'receipts']) expect(JSON.stringify(db.prepare('SELECT * FROM ' + table).all()), table).not.toContain(text);
  expect(db.prepare('SELECT count(*) AS n FROM texts').get()!.n).toBe(2);
  db.close();
});

// Веха 3. Подготовка посреди боя: ГМ листает книгу, а бой, телефоны и ТВ об этом не знают.
it('бестиарий посреди боя открывает только ГМ, игрокам и ТВ ничего не приходит', async () => {
  const { app, gm, tv, player, guest, key, foe, turn } = await battle({ foe: rare });
  await turn(foe);
  const out = [player, guest, tv], before = out.map(client => client.traffic.length), state = JSON.stringify(gm.view);
  const open = (path: string, who?: string) => app.inject({ url: '/api/table/library/srd/monsters' + path, headers: who ? { authorization: 'Bearer ' + who } : {} });
  for (const path of ['?q=', '?q=dragon', '/adult-red-dragon', '/vampire']) {
    expect((await open(path, key)).statusCode).toBe(200);
    for (const who of [undefined, gm.view.displayKey!]) expect((await open(path, who)).statusCode).toBe(403);
  }
  expect(out.map(client => client.traffic.length)).toEqual(before);
  expect(JSON.stringify(gm.view)).toBe(state);
});

it('свой моб: ни рецепт, ни запись, ни связь с библиотекой, ни правка посреди боя не доходят до телефонов и ТВ', async () => {
  const { app, gm, tv, player, guest, key } = await battle({ foe: rare }), out = [player, guest, tv];
  const library = libraryClient(async (url, init = {}) => {
    const answer = await app.inject({ method: (init.method ?? 'GET') as 'GET', url, payload: init.body as string | undefined, headers: { ...init.headers as Record<string, string>, authorization: 'Bearer ' + key } });
    return new Response(answer.body, { status: answer.statusCode });
  });
  const mob = await library.make({ book: 'ogre' }), { recipe, image, updatedAt, usedAt, id, kind, from, art, ...rest } = mob;
  const own = ack(await gm.send({ ...rest, type: 'add', at: { x: 9, y: 1 }, hidden: false, origin: { id, version: updatedAt } } as Command)).id!;
  expect(token(gm, own)).toMatchObject({ mine: true, origin: { id } });
  expect(out.every(client => client.view.tokens.some(t => t.id === own))).toBe(true);
  const before = out.map(client => client.traffic.length);
  await library.save({ ...mob, recipe: editBody(editBody(mob.recipe, { set: 'ac', value: 23 }), { set: 'hp', value: 311 }) });
  for (const path of ['/' + id, '']) expect((await app.inject({ url: '/api/table/library/mobs' + path, headers: { authorization: 'Bearer ' + gm.view.displayKey! } })).statusCode).toBe(403);
  expect(out.map(client => client.traffic.length)).toEqual(before);
  clean(out, 'свой моб', { fields: ['origin', 'record', 'recipe', 'mine', 'look', 'mastery'] });
  // Номера из `wire` вырезаны, поэтому связь ищется в самих сообщениях.
  expect(JSON.stringify(out.map(client => client.traffic))).not.toContain(id);
});

// Разбор 03. Открытое число игрок видит, а то, что ГМ придумал его сам, нет.
it('своё число в открытом действии: отметку видит только ГМ, и в проверке, и во вложенной сложности', async () => {
  const { app, gm, tv, player, guest, key } = await battle(), out = [player, guest, tv];
  const library = libraryClient(async (url, init = {}) => {
    const answer = await app.inject({ method: (init.method ?? 'GET') as 'GET', url, payload: init.body as string | undefined, headers: { ...init.headers as Record<string, string>, authorization: 'Bearer ' + key } });
    return new Response(answer.body, { status: answer.statusCode });
  });
  const row = await library.create({ kind: 'mob', name: 'Пепельник', note: '', color: colors[3], image: null, speed: 30, reach: 5, hp: 20, ac: 12,
    creature: { size: 'medium', type: 'Чудовище', initiative: 0, darkvision: 0, speeds: {}, attacks: [{ name: 'Укус', hit: 3, damage: '1d6', reach: 5, type: 'piercing' }] } });
  await library.save({ ...await library.mob(row.id), note: 'Новая заметка' });
  // Паук из книги: ГМ поменял и бонус укуса, и сложность яда внутри попадания. От характеристик эти числа больше не зависят.
  const book = await library.make({ book: 'giant-spider' });
  const acts = book.recipe.acts.map(({ by: _by, dc: _dc, ...one }) => one), marked = JSON.parse(JSON.stringify(acts), (_, value) => typeof value?.fixed === 'number' ? { ...value, own: true } : value) as typeof acts;
  await library.save({ ...book, recipe: { ...book.recipe, acts: marked } });
  for (const [i, own] of [row.id, book.id].entries()) {
    const { recipe, image, updatedAt, usedAt, id: from, kind, from: _, art, ...rest } = await library.mob(own);
    const id = ack(await gm.send({ ...rest, type: 'add', at: { x: 9, y: 1 + 4 * i }, hidden: false, origin: { id: from, version: updatedAt } } as Command)).id!;
    ack(await gm.send({ type: 'reveal', id, revision: token(gm, id).revealRevision ?? 0, reveal: { attacks: true } }));
    const mine = JSON.stringify(gm.view.studies![id]!.acts);
    expect(mine).toContain('"own":true');
    for (const client of [player, guest]) expect(JSON.stringify(client.view.studies![id]!.acts)).toBe(mine.replaceAll(',"own":true', ''));
  }
  // Числа тела: игрокам открыто всё, что можно открыть, но не то, что ГМ придумал их сам.
  const tough = await library.make({ book: 'ogre' });
  await library.save({ ...tough, recipe: { ...tough.recipe, hp: { fixed: 77, own: true }, saves: { dex: { fixed: 6, own: true } } } });
  const { recipe: _r, image: _i, updatedAt: version, usedAt: _u, id: whose, kind: _k, from: _f, art: _a, ...tail } = await library.mob(tough.id);
  const body = ack(await gm.send({ ...tail, type: 'add', at: { x: 12, y: 1 }, hidden: false, origin: { id: whose, version } } as Command)).id!;
  ack(await gm.send({ type: 'reveal', id: body, revision: token(gm, body).revealRevision ?? 0, reveal: { health: 'exact', speeds: true, defenses: true, attacks: true, features: true } }));
  expect(gm.view.studies![body]!.own).toEqual({ hp: 77, 'saves.dex': 6 });
  for (const client of [player, guest]) expect(client.view.studies![body]).toMatchObject({ hp: { max: 77 } });
  expect(JSON.stringify(gm.view.studies)).toMatch(/"dc":\{"fixed":\d+,"own":true\}/);
  expect(JSON.stringify(out.map(client => client.view.studies))).not.toContain('"own"');
  expect(wire(out)).not.toContain('"own":true');
});

// Разбор 01. Под чужим именем стоит оборотень или они. Облик удара видит ГМ, игроки читают одно имя удара.
it.each([['werebear', 'greataxe', 'Секира', ['Гуманоид', 'Гибрид']], ['oni', 'glaive:small', 'Глефа', ['Маленький или Средний гуманоид']]])(
  '%s под чужим именем: имя удара не выдаёт облик ни в итоге, ни в вопросе, ни в журнале', async (kind, act, label, forms) => {
    const ward = { id: 'ward', max: 1, used: 0, reset: 'long' as const, unlimited: false };
    const shield = { ...profile.spells[0]!, id: 'shield', level: 1, economy: 'reaction' as const, save: null, resourceId: 'ward', fixedSlot: 1 };
    const { gm, tv, player, guest, hero, foe, turn, answer } = await battle({ kind, foe: { name: 'Лесник' },
      more: { resources: [...profile.resources, ward], spells: [...profile.spells, shield] } });
    const out = [player, guest, tv];
    await turn(foe);
    expect(gm.view.battle?.find(b => b.id === foe)?.cards.find(c => c.name === label)?.art).toMatch(/^mob:/);
    expect(forms.length).toBeGreaterThan(0);
    const blow = async () => {
      random.mockReturnValueOnce(19);
      ack(await play(gm, foe, c => c.art === 'mob:' + act || c.name === label || c.name === 'Топор (дедов)', { targets: [hero] }));
      expect(player.view.prompts).toMatchObject([{ kind: 'reaction', by: foe }]);
      ack(await answer('pass'));
    };
    await blow();
    for (const client of [...out, gm]) expect(client.view.outcome!.label).toBe(label);
    // При промахе открываем то же имя удара, без формы и номера карточки.
    await turn(foe);
    random.mockReturnValueOnce(1);
    ack(await play(gm, foe, c => c.art === 'mob:' + act || c.name === label, { targets:[hero] }));
    for (const client of out) expect(client.view.outcome!.label).toBe(label);
    // Ни вида, ни рисунка, ни навыка, который знает таких существ: «Изучить» предлагает то же, что о любом человеке.
    expect(wire(out)).not.toMatch(/гибрид|облик|маленький|"forms"|гуманоид|великан|creature:|werebear|"oni/i);
    // Открытые руками удары — тоже без облика.
    ack(await gm.send({ type: 'reveal', id: foe, revision: token(gm, foe).revealRevision ?? 0, reveal: { attacks: true } }));
    for (const client of out) expect(JSON.stringify(client.view.tokens.find(t => t.id === foe)!.enemy!.attacks)).not.toMatch(/облик|гибрид|форм/i);
    for (const client of [player, guest]) {
      expect(client.view.studies![foe]!.kind).toBeUndefined();
      expect(client.view.studies![foe]!.ways.map(({ skill }) => skill)).toEqual(['history', 'perception', 'insight']);
    }
    expect(token(gm, foe).guise).toBe(true);
    // Узнанное о нём остаётся за чужим именем: другой такой же, под своим, ничего не получает и ничего не выдаёт.
    ack(await gm.send({ type: 'known', kind: 'guise:Лесник', parts: ['hp'] }));
    const twin = ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', hidden: false, at: { x: 12, y: 1 } } as Command)).id!;
    expect([foe, twin].map(id => !!player.view.studies![id]!.hp)).toEqual([true, false]);
    ack(await gm.send({ type: 'remove', id: twin }));
    // Глаз у портрета открывает вид и рисунок.
    ack(await gm.send({ type: 'reveal', id: foe, revision: token(gm, foe).revealRevision ?? 0, reveal: { portrait: true } }));
    expect(player.view.studies![foe]!.kind).toBeDefined();
    expect(tv.view.tokens.find(t => t.id === foe)!.art).toBe(token(gm, foe).art);
    // Имя, которое ГМ дал удару сам, остаётся как есть.
    const card = token(gm,foe).stats!.creature!, place=card.attacks.findIndex(a=>a.name.startsWith(label));
    expect(place).toBeGreaterThanOrEqual(0);
    const { stats, color } = token(gm, foe), attacks = card.attacks.map((attack, i) => i === place ? { ...attack, name: 'Топор (дедов)' } : attack);
    ack(await gm.send({ type: 'edit', id: foe, name: 'Лесник', speed: 30, color, stats: { ...stats!, creature: { ...card, attacks } } }));
    await turn(foe);
    await blow();
    for (const client of out) expect(client.view.outcome!.label).toBe('Топор (дедов)');
  });

// Разбор 08. Узнано всё, а вид под чужим именем так и не назван: ни фразой книги, ни названием особенности, ни строкой карточки.
it.each([['werebear', /оборот|медвед|ликантроп|гибрид/i], ['werewolf', /оборот|волк|ликантроп|гибрид/i], ['wererat', /оборот|крыс|ликантроп|гибрид/i],
  ['oni', /[ «"]они[ .,»"]|великан/i], ['doppelganger', /доппель|двойник|чудовищ/i], ['vampire-spawn', /вампир|отродь|нежит/i], ['mimic', /мимик|чудовищ/i],
  ['lamia', /лами|чудовищ/i], ['giant-spider', /паук|пауч|паут|зверь/i], ['zombie', /зомби|нежит/i], ['swarm-of-rats', /крыс|рой|ста[ия]/i]])(
  '%s под чужим именем: «Изучить» открыло все части, а вид не назван', async (kind, words) => {
    const { gm, tv, player, guest, hero, foe, turn } = await battle({ kind, foe: { name: 'Лесник' }, more: { skills: { ...profile.skills, history: 40 } } });
    const out = [player, guest, tv], study = () => player.view.studies![foe]!, before = out.map(client => client.traffic.length);
    // Прежнее стартовое поле со своим «Волком» не в счёт.
    const told = () => wire(out.map((client, i) => ({ ...client, traffic: client.traffic.slice(before[i]) })));
    await turn(hero);
    random.mockReturnValueOnce(20);
    ack(await player.send({ type: 'study', id: hero, target: foe, way: 'lore', context: gm.view.locationId,
      revision: actionsOf(token(gm, hero)).revision, initiativeRevision: gm.view.initiative?.revision ?? null }));
    const whole = gm.view.studies![foe]!, type = whole.kind!;
    expect(study().acts).toHaveLength(whole.acts!.length);
    expect(study().traits).toHaveLength(whole.traits!.length);
    // Числа ударов остаются: ради них и изучали.
    const damage = (acts: typeof whole.acts) => acts!.map(({ check, outcome }) => [check, outcome.hit?.filter(one => one.kind === 'damage')]);
    expect(damage(study().acts)).toEqual(damage(whole.acts));
    // Глаза ГМа у всех разделов, кроме портрета, говорят то же и карточкой фигуры.
    ack(await gm.send({ type: 'reveal', id: foe, revision: token(gm, foe).revealRevision ?? 0,
      reveal: { health: 'exact', ac: true, speeds: true, defenses: true, attacks: true, features: true } }));
    ack(await gm.send({ type: 'known', kind: 'guise:Лесник', parts: ['ac', 'hp', 'wound', 'defence', 'stats', 'acts', 'traits'] }));
    expect(told()).not.toMatch(words);
    expect(told()).not.toContain(type);
    expect(told()).not.toContain('"' + kind + '"');
    // У ГМа всё полностью, а после портрета и у игроков.
    expect(whole.traits!.some(({ text }) => text)).toBe(true);
    ack(await gm.send({ type: 'reveal', id: foe, revision: token(gm, foe).revealRevision ?? 0, reveal: { portrait: true, attacks: true, features: true } }));
    for (const client of [player, guest]) expect(client.view.studies![foe]).toMatchObject({ kind: type, acts: whole.acts, traits: whole.traits });
  });

// Имя наложенного висит на цели и стоит в журнале: его читают все, кто бы ни скрывался под чужим именем.
it('ламия под чужим именем: проклятие на герое не говорит, чьё оно', async () => {
  const { gm, tv, player, guest, hero, foe, turn } = await battle({ kind: 'lamia', foe: { name: 'Лесник' } }), out = [player, guest, tv];
  await turn(foe);
  random.mockReturnValueOnce(19);
  ack(await play(gm, foe, 'mob:intoxicating-touch', { targets: [hero] }));
  expect(token(gm, hero).effects).toMatchObject([{ name: 'Одурманен' }]);
  expect(wire(out)).not.toContain('Одурманен');
  expect(wire(out)).not.toMatch(/лами/i);
});
it('ни один книжный моб не называет себя в имени того, что накладывает', () => {
  const told = bookCreatures.flatMap(({ id }) => {
    const mob = { kind: 'mob', name: 'Лесник', stats: { creature: monsterDetails(id)!.mob.creature } } as unknown as Token, names: string[] = [];
    expect(renamedMob(mob)).toBe(true);
    // A spell is called the same whoever casts it.
    JSON.stringify(creature(id), (key, value) => {
      if (value?.spell) return;
      if (key === 'effect' && typeof value?.name === 'string') names.push(value.name);
      return value;
    });
    return names.filter(name => spokenName(mob, name) !== name).map(name => id + ': ' + name);
  });
  expect(told).toEqual([]);
});

it('копия вампира под своим именем и с закрытым портретом: название особенности вид не выдаёт', async () => {
  const { app, gm, tv, player, guest, key } = await battle(), out = [player, guest, tv];
  const library = libraryClient(async (url, init = {}) => {
    const answer = await app.inject({ method: (init.method ?? 'GET') as 'GET', url, payload: init.body as string | undefined, headers: { ...init.headers as Record<string, string>, authorization: 'Bearer ' + key } });
    return new Response(answer.body, { status: answer.statusCode });
  });
  const made = await library.make({ book: 'vampire-spawn' });
  await library.save({ ...made, name: 'Граф' });
  const { recipe: _r, image: _i, updatedAt: version, usedAt: _u, id: from, kind: _k, from: _f, art: _a, ...rest } = await library.mob(made.id);
  const id = ack(await gm.send({ ...rest, type: 'add', at: { x: 9, y: 1 }, hidden: false, origin: { id: from, version }, reveal: { portrait: false, attacks: true, features: true } } as Command)).id!;
  expect(JSON.stringify(gm.view.studies![id])).toMatch(/вампир/i);
  expect(player.view.studies![id]!.traits).toHaveLength(gm.view.studies![id]!.traits!.length);
  expect(wire(out)).not.toMatch(/вампир|нежить/i);
});
