import { play, chance } from './battle-play.ts';
import type { RollInput } from '@garizs/dnd-core/mechanic';
import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { statesOf } from '@vtt/shared/table/effects.ts';
import type { PlaceChange, PlaceView } from '@vtt/shared/table/field.ts';
import { planMove } from '@vtt/shared/table/movement.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, coord, type Area, type Cell, type Command, type View } from '@vtt/shared/table/protocol.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, edit, lastSave, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
/** Грани по порядку. Лишняя или недостающая кость — ошибка: значит, стол бросил не то, что ждали. */
async function thrown<T>(faces: number[], run: () => Promise<T>): Promise<T> {
  for (const face of faces) random.mockReturnValueOnce(face);
  const before = random.mock.calls.length;
  try {
    const result = await run();
    expect(random.mock.calls.length - before, 'сколько костей брошено').toBe(faces.length);
    return result;
  } finally { random.mockReset(); }
}
const at = (x: number, y: number): Cell => ({ x, y });
const refused = (reason: string) => ({ type: 'reject', reason });
const ones = (n: number) => Array<number>(n).fill(1);

// ── Герои ──
const spell = (id: string, level: number, rest: Partial<HeroProfile['spells'][number]> = {}): HeroProfile['spells'][number] =>
  ({ ...profile.spells[0]!, id, level, save: null, ...rest });
const hp = { current: 90, max: 90, temp: 0 }, held = { concentration: true };
const hero = (characterId: string, name: string, rest: Partial<HeroProfile>): HeroProfile => ({ ...profile, characterId, name, hp, attacks: [], ...rest });
const mira = hero('mira', 'Мира', { ac: 13, abilities: [{ id: 'base:help#0', addsAction: false, economy: 'action', perTurn: null, cost: null, aim: { range: 5, harmful: false } }], slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, spells: [
  spell('web', 2, { classId: 'wizard', save: { ability: 'dex', dc: 15 }, ...held }), spell('fog-cloud', 1, { classId: 'wizard', ...held }),
  spell('thunderwave', 1, { classId: 'wizard', save: { ability: 'con', dc: 15 } })] });
const lev = hero('lev', 'Лев', { ac: 16, speed: 40, skills: { ...profile.skills, survival: 1, nature: 0, 'animal-handling': 4, stealth: 7 }, attacks: [
  { id: 'fist', name: 'Безоружный удар', toHit: 7, critFrom: 20, offHand: false, damageType: 'bludgeoning', reach: 5, damage: '1d6+4', magical: false },
  { id: 'dart', name: 'Дротик', toHit: 7, critFrom: 20, offHand: false, damageType: 'piercing', range: { normal: 20, long: 60 }, damage: '1d6+4', magical: false }] });
const norin = hero('norin', 'Норин', { ac: 18, level: 9, slots: { max: [4, 3, 3, 3, 1, 0, 0, 0, 0], used: Array(9).fill(0) }, spells: [
  spell('spiritual-weapon', 2, { economy: 'bonus', attack: 8, mod: 4 }), spell('spirit-guardians', 3, { save: { ability: 'wis', dc: 16 }, ...held })] });
const titles: Record<string, string> = { web: 'Паутина', 'fog-cloud': 'Туманное облако', thunderwave: 'Волна грома', 'spiritual-weapon': 'Божественное оружие', 'spirit-guardians': 'Духовные стражи' };
const spikes = 'Шипы';

// ── Чего игроку и ТВ знать нельзя, ни именем поля, ни формулой ──
const secret = /"(?:dc|ac|known|hiddenFrom|odds|passed|creatureActs|heroTurn|heroCards|activeWeapons|stats|spent|wards|scores|dex|notes|undo|log|casts|chain|mobDice|chaseBy|flyby|secret|note|fieldRevision)":|\d[dк]\d/;
/** Номера случайны и сами бывают похожи на кости. */
const numbers = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|[\da-f]{32,}/g;
const openKeys = new Set(['states', 'laid', 'defeated', 'id', 'x', 'y', 'kind', 'color', 'figure', 'art', 'name', 'portrait', 'enemy']);
const studyKeys = new Set(['ways', 'kind', 'none']);
/** learnt: виды, чьи карточки группа уже открыла, номера их мобов. named: чьё намерение ГМ назвал вслух. trap: скрытое место уже задело героя, и его видят все. */
function hush(view: View, learnt: ReadonlySet<string>, trap: boolean, named?: string) {
  // Свою фигуру, свой лист, кости своего вопроса и удар своего оружия игрок знает, а броски героев видит весь стол.
  const { sheet: _, battle, prompts, tokens, outcome, studies = {}, field = [], hideouts: _mask, ...rest } = view, others = tokens.filter(t => t.id !== view.self);
  const isHero = (id: string) => tokens.some(t => t.id === id && t.kind === 'hero');
  for (const row of battle ?? []) expect(isHero(row.id) && !!view.self, 'карточки только у хозяина').toBe(true);
  const event = outcome && !isHero(outcome.actor) && { ...outcome, results: outcome.results.map(row => isHero(row.id) ? { ...row, save: undefined, after: row.after && { ...row.after, save: undefined } } : row) };
  const places = field.map(({ order, ...one }) => { if (order) expect(one.from, 'чужой приказ').toBe(view.self); return one; });
  const closed = Object.entries(studies).filter(([id]) => !learnt.has(id));
  const text = JSON.stringify([rest, others, event, places, closed]).replace(numbers, '').replace(/"id":"[a-zA-Z0-9_-]{43}","name":/g, '"name":'), found = secret.exec(text);
  expect(found && text.slice(Math.max(0, found.index - 200), found.index + 100), 'чужое знание').toBeNull();
  for (const [id, study] of closed) for (const key of Object.keys(study)) if (key !== 'mood' || id !== named) expect(studyKeys, 'закрытое о враге').toContain(key);
  for (const prompt of prompts ?? []) expect([prompt.to, 'dc' in prompt, 'secret' in prompt]).toEqual([view.self, false, false]);
  for (const other of others) for (const key of Object.keys(other)) expect(openKeys, 'поле чужой фигуры').toContain(key);
  if (!trap) expect(places.map(p => p.name)).not.toContain(spikes);
}

import { pickFor, type Cast } from './spell-fixture.ts';
type Seats = 'mira' | 'lev' | 'norin';

it('честный бой: места, удары вслед, заклинания, свои кубики, осмотр и скрытность в одном бою', async () => {
  const path = database(), first = await setup(path);
  const now = { app: first.app, gm: first.gm, tv: first.tv, mira: first.player, lev: await connect(first.app), norin: await connect(first.app) };
  const others = () => [now.tv, now.mira, now.lev, now.norin];
  const seen = new Map<Client, number>(), learnt = new Set<string>();
  let trapped = false, named: string | undefined;
  /** После каждого шага: всё новое, что ушло игрокам и на ТВ. Возвращает это же текстом. */
  function told(who: Client[] = others()): string {
    return others().map(client => {
      const fresh = client.traffic.slice(seen.get(client) ?? 0);
      seen.set(client, client.traffic.length);
      for (const message of fresh) if (message.type === 'view') hush(message.view, learnt, trapped, named);
      return who.includes(client) ? JSON.stringify(fresh) : '';
    }).join('\n');
  }

  // ── Помощники ──
  const context = () => now.gm.view.locationId;
  const gm = async (cmd: Command) => ack(await now.gm.send({ context: context(), ...cmd }));
  const hits = (id: string) => token(now.gm, id).health!.current, states = (id: string) => statesOf(token(now.gm, id)), speed = (id: string) => effectiveSpeed(token(now.gm, id));
  const cell = (id: string) => { const { x, y } = token(now.gm, id); return [x, y]; };
  const turnOf = (id: string) => ({ context: context(), revision: actionsOf(token(now.gm, id)).revision, initiativeRevision: now.gm.view.initiative!.revision });
  const draw = async (change: PlaceChange) => (await gm({ type: 'place', revision: now.gm.view.fieldRevision!, change })).id!;
  const field = (client: Client = now.gm) => (client.view.field ?? []).map(one => one.name).sort();
  const placed = (name: string, client: Client = now.gm): PlaceView => client.view.field!.find(one => one.name === name)!;
  /** Путь, как его считает экран: у телефона своими глазами, у ГМа со всеми. */
  function plan(client: Client, id: string, to?: Cell, waypoints?: Cell[]) {
    const { view } = client, { ground, strictness, alternating, flyby } = view, own = client === now.gm;
    return planMove(view.tokens, token(client, id), view.turn, to, own, view.grid, own ? undefined : view.fog,
      { ground, strictness, alternating, field: view.field, waypoints, ...(own ? { flyby } : { plainReach: true }) });
  }
  function walk(client: Client, id: string, to: Cell, waypoints?: Cell[]) {
    const { view } = client, { x, y } = token(client, id), way = plan(client, id, to, waypoints);
    expect(way.reason, 'экран не пускает').toBeUndefined();
    const risk = client === now.gm ? view.opportunities !== false && way.exits.length > 0 : !!view.riskyCells?.includes(coord(to));
    return client.send({ type: 'move', id, turn: view.turn, from: at(x, y), at: to, waypoints, ...turnOf(id),
      preview: { path: way.path!.cells.map(c => at(c.x, c.y)), cost: way.path!.cost, risk } });
  }
  const next = (client: Client = now.gm) => client.send({ type: 'advance', id: now.gm.view.turn!, revision: now.gm.view.initiative!.revision, context: context() });
  const act = (id: string, name: string, target: string, extra: Cast = {}) =>
    play(now.gm, id, c => c.art === name || c.art === 'mob:' + name, pickFor({ target, ...extra }));
  const cast = (client: Client, id: string, level: number, extra: Cast = {}) =>
    play(client, client.view.self!, id, pickFor({ ...extra, slot: level }));
  /** Вопросы, без которых бой не идёт. Просьба ГМа о проверке к ним не относится. */
  const asking = (client: Client = now.gm) => (client.view.prompts ?? []).filter(p => p.kind !== 'check');
  const answer = (client: Client, choice = 'roll', roll?: RollInput) => {
    const prompt = asking(client)[0] ?? client.view.prompts![0]!;
    return client.send({ type: 'answerPrompt', id: prompt.to, prompt: prompt.id, choice, context: context(), ...(roll && { roll }) });
  };
  const hand = (...faces: number[]): RollInput => ({ by: 'hand', faces });
  const undo = (id: string) => gm({ type: 'undo', id });
  /** Записи журнала, которые появились с этого места. */
  const since = (from: number) => now.gm.view.log!.filter(e => e.n > from && e.title !== 'Просьба о проверке').map(e => [e.title, ...e.outcome ? [e.outcome.label] : []]);
  const mark = () => now.gm.view.log!.at(-1)!.n;

  // ── 1. Засада нарисована: игроки увидят лаву, газ и дым, о шипах знает только ГМ ──
  const join = async (client: Client, sheet: HeroProfile, color: typeof colors[number]) =>
    ack(await client.send({ type: 'join', code: first.code, name: sheet.name, color, speed: sheet.speed, profile: sheet }));
  const seats = { mira: await join(now.mira, mira, colors[0]), lev: await join(now.lev, lev, colors[1]), norin: await join(now.norin, norin, colors[2]) };
  const [Mira, Lev, Norin] = [seats.mira.id!, seats.lev.id!, seats.norin.id!];
  const draft = (await gm({ type: 'createScene', name: 'Засада у моста', music: null })).id!;
  await gm({ type: 'selectScene', id: draft, prep: true });
  const paint = (layer: 'entry' | 'cover', from: Cell, to: Cell) =>
    gm({ type: 'zone', layer, on: true, mapRevision: now.gm.view.mapRevision!, shape: { kind: 'rect', points: [from, to], radius: 0 } });
  await paint('entry', at(0, 2), at(5, 7));
  await paint('cover', at(8, 8), at(9, 8));
  // Проход у моста: справа налево через лаву или вокруг.
  for (const y of [4, 5]) await gm({ type: 'terrain', revision: now.gm.view.terrainRevision ?? 0, mapRevision: now.gm.view.mapRevision!, change: { kind: 'draw', material: 'wall', points: [at(6, y), at(8, y)] } });
  await draw({ kind: 'put', what: { preset: 'lava' }, cells: [at(6, 4), at(7, 4)] });
  await draw({ kind: 'put', what: { preset: 'gas' }, dc: 13, cells: [at(2, 6), at(3, 6), at(2, 7), at(3, 7)] });
  await draw({ kind: 'put', what: { preset: 'smoke' }, cells: [at(14, 0), at(15, 0)] });
  await draw({ kind: 'put', secret: true, cells: [at(9, 6), at(9, 7)],
    what: { custom: { name: spikes, art: 'damage:piercing', damage: { dice: '2к4', type: 'piercing' }, difficult: true, height: 0 } } });
  for (const [kind, x, y] of [['veteran', 10, 2], ['cult-fanatic', 13, 7], ['hell-hound', 13, 2], ['wolf', 12, 5], ['wolf', 12, 6]] as const) {
    await gm({ ...monsterDetails(kind)!.mob, type: 'add', at: at(x, y), hidden: false, ...(kind === 'veteran' && { hp: 200 }) });
  }
  expect(told()).not.toContain('Ветеран');

  // ── 2. Инициатива. Лев кидает сам: 999 — отказ, верное число принято ──
  ack(await now.lev.send({ type: 'habit', id: Lev, dice: 'hand', chase: 'ask' }));
  await thrown([20, 8, 5, 3], () => gm({ type: 'startScene', id: draft }));
  const mobs = (name: string) => now.gm.view.tokens.filter(t => t.kind === 'mob' && t.name.startsWith(name)).map(t => t.id);
  const [veteran] = mobs('Ветеран') as [string], [fanatic] = mobs('Фанатик') as [string], [hound] = mobs('Адская') as [string], [wolf, second] = mobs('Волк') as [string, string];
  for (const [client, to] of [[now.mira, at(4, 4)], [now.lev, at(5, 4)], [now.norin, at(1, 6)]] as const)
    ack(await client.send({ type: 'placeHero', id: client.view.self!, at: to, context: context(), call: client.view.muster!.call }));
  const initiative = (client: Client, input: RollInput) => client.send({ type: 'initiativeRoll', id: client.view.self!, context: context(),
    call: client.view.initiativeCall!.id, previous: null, roll: { kind: 'hand', input } });
  expect(await initiative(now.lev, { by: 'self', totals: [999] })).toMatchObject({ reason: 'roll', bad: { min: 4, max: 23 } });
  expect(await initiative(now.lev, hand(21))).toMatchObject({ reason: 'roll', bad: { min: 1, max: 20 } });
  ack(await initiative(now.lev, hand(20)));
  ack(await initiative(now.norin, hand(14)));
  ack(await initiative(now.mira, hand(12)));
  await gm({ type: 'finishInitiative', start: true, call: now.gm.view.initiativeCall!.id, revision: now.gm.view.initiativeCall!.revision });
  expect(now.gm.view.initiative).toMatchObject({ round: 1, order: [Lev, veteran, Norin, Mira, fanatic, hound, expect.any(String), expect.any(String)] });
  expect(field()).toEqual(['Дым', 'Лава', spikes, 'Ядовитый газ'].sort());
  for (const client of others()) expect(field(client)).toEqual(['Дым', 'Лава', 'Ядовитый газ']);
  expect(told()).not.toContain(spikes);

  // ── 9. Раунд 1, Лев. Прямой путь через лаву, стол ведёт в обход. Хватило движения — предупреждать не о чем ──
  const detour = plan(now.lev, Lev, at(8, 4));
  expect([detour.path!.cost, detour.hazards]).toEqual([25, []]);
  ack(await walk(now.lev, Lev, at(8, 4)));
  expect([cell(Lev), hits(Lev), token(now.gm, Lev).movement!.spent]).toEqual([[8, 4], 90, 25]);
  ack(await walk(now.lev, Lev, at(7, 2)));

  // ── 12. Осмотр: лучший из трёх навыков — Уход за животными +4. Итог 15 открывает всё, кроме хитов и особенностей. Второй волк известен так же ──
  expect(now.lev.view.studies![wolf]).toEqual({ kind: 'Зверь', ways: [{ key: 'lore', skill: 'animal-handling', bonus: 4 },
    { key: 'perception', skill: 'perception', bonus: 4 }, { key: 'insight', skill: 'insight', bonus: 4 }] });
  told();
  learnt.add(wolf).add(second);
  ack(await now.lev.send({ type: 'study', id: Lev, target: wolf, way: 'lore', ...turnOf(Lev) }));
  expect(await answer(now.lev, 'roll', hand(21))).toMatchObject({ reason: 'roll' });
  ack(await answer(now.lev, 'roll', hand(11)));
  expect(now.gm.view.outcome!.results).toMatchObject([{ id: wolf, check: { total: 15 }, dc: 10, passed: true, opened: ['ac', 'defence', 'stats', 'acts'] }]);
  // Мире второй волк за стеной не виден, и о нём ей не говорят ничего.
  expect(now.mira.view.studies).not.toHaveProperty(second);
  for (const [client, id] of [[now.lev, wolf], [now.lev, second], [now.mira, wolf], [now.norin, second]] as const) {
    const { like, ...study } = client.view.studies![id]!;
    expect(study).toMatchObject({ ac: 13 });
    expect(study).not.toHaveProperty('hp');
    expect(client.view.studies![like ?? id]).toMatchObject({ stats: expect.any(Array), acts: [{ id: 'bite' }], defence: [] });
  }
  expect(now.lev.view.studies![veteran]).not.toHaveProperty('ac');
  expect(now.tv.view.studies).toBeUndefined();
  told();
  ack(await next(now.lev));

  // ── 16. Шанс над целью: арбалет +3 против КД 16, 15 и 13: нужно 13, 12 и 10. Миру и Норина закрывает стена ──
  const odds: Record<string, unknown> = {};
  for (const id of [Mira, Norin, Lev, hound, wolf]) {
    const row = await chance(now.gm, veteran, 'mob:heavy-crossbow', id);
    if (row) odds[id] = row;
  }
  expect(odds).toMatchObject({ [Lev]: { percent: 40, mode: 'normal' }, [hound]: { percent: 45, mode: 'normal' }, [wolf]: { percent: 55, mode: 'normal' } });
  for (const id of [Mira, Norin]) expect(odds).not.toHaveProperty(id);

  // ── 3. Ветеран идёт мимо Льва: вопрос, «Ударить», кости Льва, и только потом шаг ──
  let from = mark();
  ack(await walk(now.gm, veteran, at(5, 4), [at(7, 1)]));
  expect([cell(veteran), now.lev.view.prompts]).toMatchObject([[6, 2], [{ kind: 'reaction', to: Lev, by: veteran, label: 'Безоружный удар' }]]);
  expect(await next()).toEqual(refused('waiting'));
  const chanceStrike = now.lev.view.prompts![0]!.choices.filter(c => !c.pass);
  expect(chanceStrike).toHaveLength(1);
  ack(await answer(now.lev, chanceStrike[0]!.id));
  expect(now.lev.view.prompts).toMatchObject([{ kind: 'attack', plan: { kind: 'attack' } }]);
  ack(await answer(now.lev, 'roll', hand(12)));
  expect(cell(veteran)).toEqual([6, 2]);
  await thrown([], async () => ack(await answer(now.lev, 'roll', hand(3))));
  expect([cell(veteran), hits(veteran), !!token(now.gm, Lev).actions?.reaction]).toEqual([[5, 4], 193, true]);
  // Шаг и удар вслед — отдельные строки одного действия.
  expect(since(from).map(([title]) => title)).toEqual(['Перемещение', 'Удар вслед', 'Перемещение']);
  expect(now.gm.view.log!.filter(e => e.n > from).flatMap(e => e.answers ?? []).map(a => a.id)).toEqual([Lev, Lev, Lev]);
  told();
  ack(await next());

  // ── 4. Норин ставит «Божественное оружие» у ветерана и бьёт ──
  await thrown([12, 5], async () => {
    ack(await cast(now.norin, 'spiritual-weapon', 2, { point: at(5, 3) }));
    if (asking(now.norin)[0]?.kind === 'target') ack(await answer(now.norin, asking(now.norin)[0]!.choices.find(c => c.at === veteran)!.id));
  });
  expect([hits(veteran), token(now.norin).slots!.levels[1]!.current], JSON.stringify([now.gm.view.outcome, asking(), now.norin.view.field])).toEqual([184, 2]);
  expect(placed(titles['spiritual-weapon']!, now.norin)).toMatchObject({ from: Norin, at: at(5, 3) });
  const order = (client: Client) => client.view.battle?.flatMap(b => b.cards).find(c => c.category === 'effect' && c.name.includes('оружие'));
  expect(order(now.norin)).toMatchObject({ costs: expect.arrayContaining([expect.objectContaining({ kind: 'bonus' })]), reason: expect.any(String) });
  expect(order(now.mira)).toBeUndefined();
  told();
  ack(await next(now.norin));

  // ── 6. Мира накрывает волков «Паутиной». Наложение никого не опутывает, опутывает начало хода ──
  const web: Area = { kind: 'cube', origin: at(10, 5), size: 20, width: 20, angle: 0 };
  await thrown([], async () => ack(await cast(now.mira, 'web', 2, { area: web })));
  expect([now.mira.view.sheet!.concentration, states(wolf), states(second)]).toEqual([{ id: 'web', slot: 2 }, [], []]);
  told();
  ack(await next(now.mira));

  // ── 18. Фанатик: оружие, второе заклинание с ячейкой — отказ, заговор — можно ──
  await thrown([2], async () => ack(await act(fanatic, 'spiritual-weapon', Norin, { at: at(1, 5) })));
  expect(await act(fanatic, 'hold-person', Norin)).toEqual(refused('access'));
  await thrown([15], async () => ack(await act(fanatic, 'sacred-flame', Norin)));
  expect([hits(Norin), token(now.gm, fanatic).slots!.levels.map(l => l.current)]).toEqual([90, [4, 2]]);
  told();
  ack(await next());

  // ── 13. Просьба о проверке двоим и спасбросок волка. Ход идёт дальше, пока просьбы висят ──
  await gm({ type: 'askCheck', ids: [Mira, Norin], skill: 'perception', dc: 13, secret: false });
  expect(now.mira.view.prompts).toMatchObject([{ kind: 'check', to: Mira, label: 'Внимательность', plan: { groups: [{ flat: 4 }] } }]);
  expect(now.norin.view.prompts).toHaveLength(1);
  await thrown([9], () => gm({ type: 'askCheck', ids: [wolf], save: 'dex', dc: 11, secret: false }));
  expect(now.gm.view.outcome).toMatchObject({ actor: wolf, results: [{ save: { total: 11 }, saved: true }] });
  expect(told()).not.toMatch(/Спасбросок Ловкости/);
  const [early, late] = now.gm.view.initiative!.order.slice(-2) as [string, string];
  await thrown([2], async () => ack(await next()));
  expect([now.gm.view.turn, states(early), speed(early)]).toEqual([early, ['restrained'], 0]);
  await thrown([3], async () => ack(await next()));
  expect([now.gm.view.turn, states(late)]).toEqual([late, ['restrained']]);
  await thrown([20], async () => ack(await play(now.gm, late, /освоб|вырваться/i)));
  expect([states(late), states(early)]).toEqual([[], ['restrained']]);
  await thrown([10], async () => ack(await answer(now.mira)));
  expect(now.gm.view.outcome).toMatchObject({ actor: Mira, results: [{ check: { total: 14 }, dc: 13, passed: true }] });
  told();
  ack(await next());

  // ── 10. Раунд 2, Лев. Телефон ведёт его прямо в скрытые шипы: удар, остановка, теперь место видят все ──
  expect(now.gm.view).toMatchObject({ turn: Lev, initiative: { round: 2 } });
  expect(plan(now.lev, Lev, at(8, 8), [at(9, 6)]).hazards).toEqual([]);
  told();
  trapped = true;
  await thrown([3, 4], async () => ack(await walk(now.lev, Lev, at(8, 8), [at(9, 6)])));
  expect([cell(Lev), hits(Lev), field(now.lev).includes(spikes)]).toEqual([[9, 6], 83, true]);
  // Что Льва укололо, видит весь стол, и где лежат шипы, тоже. Чисел мастера при них нет: hush проверяет это в каждом виде.
  for (const client of [now.tv, now.mira, now.norin]) expect([field(client).includes(spikes), client.view.outcome]).toMatchObject([true, { label: spikes, results: [{ id: Lev, amount: 7 }] }]);
  told();

  // ── 14. Из укрытия: 7 на кости и +7 против 12 у ветерана, 11 у фанатика и острого слуха волков и гончей ──
  ack(await walk(now.lev, Lev, at(8, 8)));
  ack(await play(now.lev, Lev, 'hide'));
  ack(await answer(now.lev, 'roll', hand(7)));
  expect(now.gm.view.log!.at(-1)!.notes).toEqual([expect.stringMatching(/^Лев · заметили: (?=.*Адская гончая)(?=.*Волк)(?!.*(Ветеран|Фанатик))/)]);
  expect(token(now.lev).effects).toMatchObject([{ key: 'hidden' }]);
  told();
  ack(await next(now.lev));

  // ── 8. Удар по Мире: концентрация сорвана, паутина и опутанность ушли вместе. Отмена удара вернула обе ──
  const blow = () => now.gm.view.log!.findLast(e => e.outcome?.label === 'Длинный меч' && !e.undoes)!.id;
  await thrown([15, 5, 2], async () => ack(await act(veteran, 'longsword', Mira)));
  expect([hits(Mira), now.mira.view.prompts]).toEqual([82, undefined]);
  expect([field().includes('Паутина'), states(early), now.mira.view.sheet!.concentration]).toEqual([false, [], null]);
  told();
  await undo(blow());
  expect([field().includes('Паутина'), states(early), now.mira.view.sheet!.concentration, hits(Mira), asking()]).toEqual([true, ['restrained'], { id: 'web', slot: 2 }, 90, []]);
  expect(now.gm.view.log!.find(e => e.id === blow())!.undone).toBe(true);
  told();
  // Отмену тоже можно отменить: удар и сорванная концентрация вернулись вместе, и вместе же сняты ещё раз.
  await undo(now.gm.view.log!.at(-1)!.id);
  expect([field().includes('Паутина'), states(early), now.mira.view.sheet!.concentration, hits(Mira)]).toEqual([false, [], null, 82]);
  await undo(blow());
  expect([field().includes('Паутина'), states(early), now.mira.view.sheet!.concentration, hits(Mira)]).toEqual([true, ['restrained'], { id: 'web', slot: 2 }, 90]);
  told();
  ack(await next());

  // ── 11. Норин идёт сквозь газ. На второй клетке стол выключили: ответ продолжил с неё, ничего не повторено ──
  expect(plan(now.norin, Norin, at(4, 6), [at(2, 6), at(3, 6)]).hazards).toMatchObject([{ name: 'Ядовитый газ', count: 2 }]);
  ack(await now.norin.send({ type: 'habit', id: Norin, dice: 'hand' }));
  ack(await walk(now.norin, Norin, at(4, 6), [at(2, 6), at(3, 6)]));
  expect([cell(Norin), asking(now.norin)]).toMatchObject([[2, 6], [{ kind: 'save', ability: 'con' }]]);
  await thrown([], async () => ack(await answer(now.norin, 'roll', hand(15))));
  // Просьба о проверке ждёт, пока не решён вопрос боя.
  expect([cell(Norin), asking(now.norin).length, now.norin.view.prompts!.length]).toEqual([[3, 6], 1, 1]);
  const asked = now.gm.view.prompts, entries = now.gm.view.log!.length;
  told();
  await now.app.close();
  const again = await setup(path);
  Object.assign(now, { app: again.app, gm: again.gm, tv: again.tv, mira: again.player, lev: await connect(again.app), norin: await connect(again.app) });
  for (const who of ['mira', 'lev', 'norin'] satisfies Seats[]) ack(await now[who].send({ type: 'login', key: seats[who].key! }));
  expect([now.gm.view.prompts, now.gm.view.log!.length, cell(Norin)]).toEqual([asked, entries, [3, 6]]);
  from = mark();
  await thrown([], async () => ack(await answer(now.norin, 'roll', hand(2))));
  ack(await now.norin.send({ type: 'habit', id: Norin, dice: 'table' }));
  // Отравление держалось, пока он был в газе.
  expect([cell(Norin), states(Norin), asking(), token(now.gm, Norin).movement!.spent]).toEqual([[4, 6], [], [], 15]);
  expect(since(from).map(([title]) => title)).toEqual(['Перемещение', 'Место на поле', 'Перемещение', 'Место на поле', 'Перемещение']);
  told();

  // ── 4–5. Приказ оружию — не заклинание: ячейка одна, а действием в тот же ход идут «Духовные стражи». Оружие остаётся ──
  const weapon = now.norin.view.field!.find(one => one.from === Norin)!.uid;
  expect(weapon).toBeTruthy();
  await thrown([12, 5], async () => {
    ack(await play(now.norin, Norin, c => c.category === 'effect' && c.art === 'spiritual-weapon', { point: at(5, 3) }));
    const [whom] = asking(now.norin);
    if (whom) ack(await answer(now.norin, whom.choices.find(c => c.at === veteran)!.id));
  });
  expect([hits(veteran), token(now.norin).slots!.levels[1]!.current]).toEqual([175, 2]);
  await thrown([], async () => ack(await cast(now.norin, 'spirit-guardians', 3)));
  ack(await answer(now.norin, '0'));
  // Кого духи не тронут, Норин называет сам: всех своих, кого видит.
  const spared = asking(now.norin)[0]!;
  ack(await now.norin.send({ type: 'answerPrompt', id: Norin, prompt: spared.id, choice: 'choices',
    choices: spared.choices.filter(c => [Mira, Lev].includes(c.at!)).map(c => c.id), context: context() }));
  expect(now.gm.view.field!.filter(one => one.from === Norin).map(one => one.name).sort()).toEqual(['Божественное оружие', 'Духовные стражи']);
  expect([speed(veteran), speed(Mira), hits(veteran)]).toEqual([15, 30, 175]);
  told();
  ack(await next(now.norin));

  // ── 7. «Волна грома» несёт ветерана через лаву: каждая клетка — своя запись. Отмена последней возвращает только её урон ──
  from = mark();
  const wave: Area = { kind: 'cube', origin: at(5, 4), size: 15, width: 15, angle: 0 };
  await thrown([3, 3, 2, ...ones(20)], async () => ack(await cast(now.mira, 'thunderwave', 1, { area: wave })));
  expect([cell(veteran), hits(veteran)]).toEqual([[7, 4], 150]);
  expect(since(from).map(([title, label]) => label ?? title)).toEqual(['Волна грома', 'Лава', 'Перемещение', 'Лава']);
  await undo(now.gm.view.log!.at(-1)!.id);
  expect([cell(veteran), hits(veteran), now.mira.view.sheet!.concentration]).toEqual([[7, 4], 160, { id: 'web', slot: 2 }]);
  told();
  // ГМ сдвинул его за лаву и толкнул обратно: в ауру он вошёл заново, лава бьёт за каждую клетку, вслед никто не бьёт.
  const ready = () => [Mira, Lev, Norin, hound].map(id => !!token(now.gm, id).actions?.reaction);
  const calm = ready();
  await gm({ type: 'push', id: veteran, at: at(8, 4) });
  expect([cell(veteran), speed(veteran)]).toEqual([[8, 4], 30]);
  from = mark();
  // Стена у моста заслоняет ауру: она достаёт только до последней клетки.
  await thrown([...ones(20), 5, 4, 4, 4], () => gm({ type: 'push', id: veteran, at: at(5, 4) }));
  expect(since(from).flatMap(([, label]) => label ?? [])).toEqual(['Лава', 'Лава', 'Духовные стражи']);
  expect([cell(veteran), hits(veteran), speed(veteran), ready(), asking()]).toEqual([[5, 4], 128, 15, calm, []]);
  told();
  ack(await next(now.mira));
  ack(await next());

  // ── 5. Гончая входит в ауру: спасбросок, скорость вдвое меньше, и дальше она в этот ход не идёт ──
  expect(now.gm.view.turn).toBe(hound);
  await thrown([5, 4, 4, 4], async () => ack(await walk(now.gm, hound, at(3, 3), [at(5, 3)])));
  expect([cell(hound), hits(hound), speed(hound), token(now.gm, hound).movement!.spent]).toEqual([[5, 3], 33, 25, 40]);
  told();
  // Кто уже опутан, второй раз не бросает.
  await thrown([], async () => ack(await next()));
  await thrown([20], async () => ack(await next()));
  expect([states(early), states(late)]).toEqual([['restrained'], []]);
  // ── 17. «Без них»: Лев уйдёт от врагов, и ни удара, ни вопроса ──
  await gm({ type: 'opportunities', enabled: false });
  ack(await next());

  // ── 14. Раунд 3. Дротик из укрытия летит с преимуществом, и Лев снова виден ──
  expect(now.gm.view).toMatchObject({ turn: Lev, initiative: { round: 3 } });
  ack(await play(now.lev, Lev, 'dart', { targets: [veteran] }));
  expect(now.lev.view.prompts).toMatchObject([{ kind: 'attack', plan: { kind: 'attack', mode: 'advantage' } }]);
  ack(await answer(now.lev, 'roll', hand(5, 17)));
  ack(await answer(now.lev, 'roll', hand(3)));
  expect([hits(veteran), token(now.lev).effects ?? []]).toEqual([121, []]);
  told();

  // ── 9. Стоять хочет посреди лавы: обхода нет, телефон предупреждает «Лава × 2», согласие, урон за каждую клетку ──
  const burning = plan(now.lev, Lev, at(6, 4));
  expect([burning.path!.cost, burning.hazards]).toMatchObject([30, [{ name: 'Лава', count: 2 }]]);
  await thrown(ones(20), async () => ack(await walk(now.lev, Lev, at(6, 4))));
  expect([cell(Lev), hits(Lev)]).toEqual([[6, 4], 63]);
  await thrown(ones(10), async () => ack(await walk(now.lev, Lev, at(8, 4))));
  expect([cell(Lev), hits(Lev), asking(), ready()]).toEqual([[8, 4], 53, [], calm]);
  told();

  // ── 17. «Решаю я»: ветеран уходит от Миры, и ход ждёт решения ГМа. Потом столу вернули «Бьют сами» ──
  await gm({ type: 'opportunities', enabled: true, by: 'gm' });
  await thrown([20, 2, 2, 2], async () => ack(await next(now.lev)));
  expect([now.gm.view.turn, hits(veteran), now.gm.view.chaseBy]).toEqual([veteran, 118, 'gm']);
  ack(await walk(now.gm, veteran, at(6, 3)));
  expect(cell(veteran)).toEqual([5, 4]);
  const threatened = asking().find(p => p.to === 'gm' && p.label === 'Удар вслед')!;
  expect(await next()).toEqual(refused('pending'));
  await thrown([], () => gm({ type: 'answerPrompt', id: 'gm', prompt: threatened.id, choice: 'choices', choices: [Mira] }));
  expect([cell(veteran), !!token(now.gm, Mira).actions?.reaction, asking()]).toEqual([[6, 3], true, []]);
  await gm({ type: 'opportunities', enabled: true, by: 'table' });
  expect([now.gm.view.opportunities, now.gm.view.chaseBy]).toEqual([true, undefined]);
  told();
  ack(await next());
  ack(await next(now.norin));

  // ── 15. «Туманное облако»: кто внутри, пропал у игроков и на ТВ. Новая концентрация сняла паутину. Концентрации нет — все снова видны ──
  const inside = [fanatic, wolf, second], shown = (client: Client) => inside.filter(id => client.view.tokens.some(t => t.id === id));
  expect(shown(now.tv)).toEqual(inside);
  told();
  await thrown([], async () => ack(await cast(now.mira, 'fog-cloud', 1, { area: { kind: 'sphere', origin: at(13, 5), size: 20, width: 20, angle: 0 } })));
  expect([field().includes('Паутина'), states(early), now.mira.view.sheet!.concentration]).toEqual([false, [], { id: 'fog-cloud', slot: 1 }]);
  for (const client of others()) expect(shown(client)).toEqual([]);
  const fogged = told();
  for (const id of inside) expect(fogged).not.toContain(id);

  // ── 20. Раунд 4. Лев бьёт в туман наугад: в пустую клетку, потом туда, где был фанатик. Промахи неотличимы, попадание безымянно ──
  ack(await next(now.mira));
  // Гончая начала ход в ауре Норина: спасбросок прошёл, урон вдвое.
  await thrown([20, 2, 2, 2], async () => ack(await next()));
  expect([now.gm.view.turn, hits(hound)]).toEqual([hound, 30]);
  for (const _ of [hound, early, late]) ack(await next());
  expect(now.gm.view).toMatchObject({ turn: Lev, initiative: { round: 4 } });
  told();
  const dart = async (to: Cell, die: number) => {
    ack(await play(now.lev, Lev, 'dart', { point: to }));
    // Кости в вопросе одни и те же, есть там кто-то или нет.
    expect(now.lev.view.prompts).toMatchObject([{ kind: 'attack', plan: { kind: 'attack', mode: 'disadvantage' } }]);
    ack(await answer(now.lev, 'roll', hand(19, die)));
  };
  // Норин за стеной Льва не видит, и ему не говорят ни слова.
  const near = () => [now.tv, now.mira, now.lev], heard = () => near().map(({ view: { outcome } }) => { const { id: _, blind, ...rest } = outcome!; return JSON.stringify([rest, { ...blind, at: null }]); });
  const misses: string[][] = [];
  for (const [to, note] of [[at(12, 7), 'Удар в пустую клетку'], [at(13, 7), 'Промах по: Фанатик культа']] as const) {
    await dart(to, 2);
    misses.push(heard());
    expect(now.norin.view.outcome).toBeUndefined();
    expect(now.gm.view.log!.at(-1)!.notes).toEqual([note]);
    await undo(now.gm.view.log!.at(-1)!.id);
  }
  expect(misses[0]).toEqual(misses[1]);
  const before = hits(fanatic);
  await dart(at(13, 7), 15);
  ack(await answer(now.lev, 'roll', hand(3)));
  expect([hits(fanatic), now.gm.view.outcome!.results]).toMatchObject([before - 7, [{ id: fanatic, hit: true, applied: 7 }]]);
  for (const client of near()) expect(client.view.outcome).toMatchObject({ label: 'Дротик', results: [], blind: { at: at(13, 7), hit: true, amount: 7 } });
  // ГМ переставил Миру ко Льву. Лев шагнул в туман, и карта его потеряла, а рука Миры нашла: знает только её телефон.
  await gm({ type: 'move', id: Mira, turn: now.gm.view.turn, relocate: true, from: at(4, 4), at: at(8, 3) });
  expect(now.mira.view.atHand).toBeUndefined();
  ack(await walk(now.lev, Lev, at(9, 4)));
  expect([now.mira.view.atHand, now.norin.view.atHand, now.mira.view.tokens.some(t => t.id === Lev)]).toEqual([[{ id: Lev, name: 'Лев', x: 9, y: 4 }], undefined, false]);
  const misty = told();
  for (const id of inside) expect(misty).not.toContain(id);

  // ── 21. Норин понял намерение гончей: называет его ГМ, бой не ждёт. ГМ закрыл КД волков и открыл снова ──
  ack(await next(now.lev));
  await thrown([], async () => ack(await next()));
  expect(now.gm.view.turn).toBe(Norin);
  // Кость осмотра падает сразу, а ответ ниже — на другую просьбу: обе названы, иначе 1–3 проваливают проверку.
  await thrown([20], async () => ack(await now.norin.send({ type: 'study', id: Norin, target: hound, way: 'insight', ...turnOf(Norin) })));
  await thrown([20], async () => ack(await answer(now.norin)));
  expect(now.gm.view.prompts).toMatchObject([{ kind: 'mood', to: hound, by: Norin }]);
  ack(await next(now.norin));
  told();
  named = hound;
  await gm({ type: 'mood', id: hound, text: 'Тянет время' });
  for (const client of [now.mira, now.norin]) expect(client.view.studies![hound]).toMatchObject({ mood: 'Тянет время' });
  expect(JSON.stringify(now.tv.view)).not.toContain('Тянет время');
  const kind = Object.keys(now.gm.view.known!).find(id => id.includes('wolf'))!, parts = now.gm.view.known![kind]!;
  await gm({ type: 'known', kind, parts: parts.filter(part => part !== 'ac') });
  expect(now.gm.view.known![kind]).not.toContain('ac');
  await gm({ type: 'known', kind, parts });
  told();

  // ── 22. Ход Миры. «Помощь» Льву, которого не видно: он на ногах, и это обычная помощь, без кубика ──
  expect(now.gm.view.turn).toBe(Mira);
  await thrown([], async () => ack(await play(now.mira, Mira, 'help', { targets: [Lev] })));
  expect(actionsOf(token(now.gm, Mira)).action).toBe('used');
  told();
  ack(await now.mira.send({ type: 'adjust', id: Mira, context: context(), revision: now.mira.view.sheet!.revision, change: { kind: 'endConcentration' } }));
  expect([shown(now.tv), shown(now.lev), field().includes('Туманное облако')]).toEqual([inside, inside, false]);
  told();

  // ── 19. Конец боя одним нажатием: слово у всех, награды нет нигде. Отмена и повтор ──
  const end = now.gm.view.log!.at(-1)!.n;
  await gm({ type: 'turn', id: null, verdict: 'victory', revision: now.gm.view.initiative!.revision, remove: [wolf] });
  for (const client of others()) expect(client.view).toMatchObject({ turn: null, ending: { verdict: 'victory' } });
  for (const client of [...others(), now.gm]) expect(client.view.initiative).toBeUndefined();
  expect(told()).not.toMatch(/"(?:spoils|xp|loot|reward)":(?!null|0\b)/);
  const closing = now.gm.view.log!.find(e => e.n > end)!.id;
  await undo(closing);
  expect([now.gm.view.turn, now.gm.view.initiative?.round, now.gm.view.tokens.some(t => t.id === wolf), field().includes('Духовные стражи')]).toEqual([Mira, 4, true, true]);
  told();
  await undo(now.gm.view.log!.at(-1)!.id);
  expect([now.gm.view.turn, now.gm.view.initiative, now.gm.view.tokens.some(t => t.id === wolf)]).toEqual([null, undefined, false]);
  told();
}, 60_000);

it('кампания, закрытая посреди удара, открывается с тем же вопросом, и бой доигрывается', async () => {
  const path = database(), shield = { ...profile.spells[0]!, id: 'shield', classId: 'wizard', level: 1, economy: 'reaction' as const, save: null };
  const game = await battle({ path, kind: 'veteran', foe: { hp: 60 }, more: { spells: [...profile.spells, shield], attacks: lev.attacks } });
  await game.turn(game.foe);
  await thrown([8], async () => ack(await play(game.gm, game.foe, 'mob:longsword', { targets: [game.hero] })));
  const asked = game.gm.view.prompts!;
  expect(asked).toMatchObject([{ kind: 'reaction', label: 'Щит', to: game.hero }]);
  await game.app.close();

  const { app, gm, tv } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect([gm.view.prompts, phone.view.prompts?.length, gm.view.turn]).toEqual([asked, 1, game.foe]);
  await thrown([], async () => ack(await phone.send({ type: 'answerPrompt', id: game.hero, prompt: asked[0]!.id, choice: asked[0]!.choices.find(c => !c.pass)!.id, context: gm.view.locationId })));
  expect(gm.view.outcome!.results).toMatchObject([{ hit: false }]);

  // Лава в старом бою. Перемещение одно, а каждое срабатывание места — своя строка.
  ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', what: { preset: 'lava' }, cells: [at(5, 4), at(6, 4)] } }));
  const { revision } = actionsOf(token(gm, game.foe)), from = gm.view.log!.at(-1)!.n;
  ack(await phone.send({ type: 'habit', id: game.hero, chase: 'auto' }));
  // Щит потратил реакцию, поэтому вслед никто не бьёт.
  await thrown(ones(20), async () => ack(await gm.send({ type: 'move', id: game.foe, turn: game.foe, from: at(3, 4), at: at(7, 4), waypoints: [at(5, 4), at(6, 4)], context: gm.view.locationId,
    revision, initiativeRevision: gm.view.initiative!.revision })));
  expect([token(gm, game.foe).x, token(gm, game.foe).health!.current]).toEqual([7, 40]);
  const crossing = gm.view.log!.filter(e => e.n > from);
  expect(crossing.filter(e => e.cause === 'move')).toHaveLength(1);
  expect(crossing.flatMap(e => e.outcome?.results ?? []).filter(r => r.id === game.foe).flatMap(r => r.types))
    .toEqual([{ type: 'fire', amount: 10 }, { type: 'fire', amount: 10 }]);
  expect([phone.view.field, tv.view.field].map(list => list?.map(({ name }) => name))).toEqual([['Лава'], ['Лава']]);
  ack(await gm.send({ type: 'turn', id: null, verdict: 'victory', context: gm.view.locationId, revision: gm.view.initiative!.revision }));
  expect(phone.view).toMatchObject({ turn: null, ending: { verdict: 'victory' } });
  expect(lastSave(path).scenes[0]).not.toHaveProperty('chain');
}, 60_000);
