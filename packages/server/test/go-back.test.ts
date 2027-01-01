import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, maxHeroes, type Token } from '@vtt/shared/table/protocol.ts';
import type { Terrain } from '@vtt/shared/table/terrain.ts';
import { masterView } from '../src/battle-flags.ts';
import { assetsOf, bindingFields, campaignFields, sceneFields, tokenFields, undescribed } from '../src/fields.ts';
import { goBack, type Back } from '../src/go-back.ts';
import { currentScene, type Campaign } from '../src/locations.ts';
import { profile as base, token } from './battle-fixture.ts';
import { answer, bare, copyOf, dice, figures, lev, marked, random, refused, table, third, torin } from './return-fixture.ts';
import { ack, connect, database, lastSave, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
afterEach(() => { random.mockReset(); });

const all = () => true;
type Values = Record<string, unknown>;

/** Возврат, который ничего не меняет в том, что ему дали, и собран из описанных полей. */
function back(now: Campaign, saved: Campaign, { has = all, curtain = false }: { has?: Parameters<typeof goBack>[2]; curtain?: boolean } = {}): Back {
  const before = copyOf([now, saved]), made = goBack(now, saved, has, curtain);
  expect([now, saved]).toEqual(before);
  if (made === 'full') throw Error('full');
  expect(undescribed(made.next)).toEqual([]);
  // Ни одного прежнего номера: ни переехавшей фигуры, ни вопроса.
  for (const id of [...Object.keys(made.moved), ...Object.keys(made.renamed)]) expect(JSON.stringify(made.next)).not.toContain(id);
  return made;
}
/** Стол, открытый на этом состоянии, со всем остальным из прежнего файла. */
async function open(path: string, next: Campaign) {
  const file = database(), db = new DatabaseSync(path);
  db.prepare('VACUUM INTO ?').run(file);
  db.close();
  const copy = new DatabaseSync(file);
  copy.prepare('INSERT INTO journal (action, snapshot, at) VALUES (?, ?, ?)').run('return', JSON.stringify(next), Date.now());
  copy.close();
  const opened = await setup(file);
  const enter = async (key: string) => {
    const client = await connect(opened.app), answer = await client.send({ type: 'login', key });
    return { client, answer };
  };
  return { ...opened, file, enter };
}

it('раунд 3, раунд 7, назад и снова на раунд 7: каждый раз ровно то, что сохранено', async () => {
  const game = await table(), { gm, foe, yard, cellar } = game;
  await third(game);
  // Группа ушла в подвал и собирается отдыхать, бой во дворе ждёт ответа.
  await game.show(cellar);
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' }, context: cellar }));
  const early = game.save();
  await game.show(yard);
  const old = gm.view.prompts![0]!.id;
  ack(await answer(gm, old));
  // Удар прошёл: теперь бросок за концентрацию.
  ack(await answer(gm, gm.view.prompts![0]!.id, 'roll'));
  await game.round(7);
  await game.damage(foe, 2);
  const late = game.save(), there = (campaign: Campaign) => campaign.scenes.find(s => s.id === yard)!;
  expect([early.rest?.phase, there(early).initiative?.round, late.rest?.phase, there(late).initiative?.round]).toEqual(['gather', 3, undefined, 7]);

  const first = back(late, early), again = back(first.next, late), third_ = back(again.next, early);
  expect(bare(first.next)).toEqual(bare(early));
  expect(bare(again.next)).toEqual(bare(late));
  expect(bare(third_.next)).toEqual(bare(early));
  expect([first.moved, Object.keys(first.renamed)]).toEqual([{}, [old]]);
  expect([there(first.next).field?.length, there(first.next).waiting?.command.actor, currentScene(first.next).id]).toEqual([1, foe, cellar]);
});

it('каждый счётчик выше обоих прежних, новое поле попадает сюда само', () => {
  const id = randomUUID(), mob = randomUUID(), scenes = [randomUUID(), randomUUID()];
  /** Герой в двух сценах, моб в первой. Каждое поле со счётчиком получает своё число. */
  const make = (from: number) => {
    let n = from;
    const numbers = (fields: object) => Object.fromEntries(marked(fields, 'counter').map(key => [key, n += 3]));
    const one = (kind: 'hero' | 'mob', of: string): Token => ({ id: of, kind, name: 'Кто-то', x: 1, y: 1, color: colors[0], portrait: null, movement: { speed: 30, spent: 0 },
      health: { current: 5, max: 9, temp: 0 }, slots: { revision: n += 3, levels: [] }, actions: { action: null, bonus: false, reaction: false, revision: n += 3 }, ...numbers(tokenFields) });
    return { edition: '2014', owners: { key: id }, activeId: scenes[0], selectedId: scenes[0], soundtrack: null, ...numbers(campaignFields),
      sheets: { [id]: { profile: base, ...numbers(bindingFields), operation: 'old' } },
      scenes: scenes.map((of, i) => ({ id: of, name: 'Сцена ' + i, music: null, blank: true, map: null, turn: null, initiative: null, ...numbers(sceneFields),
        initiativeCall: { id: of, revision: n += 3, entries: {}, muster: { from: of } }, tokens: [one('hero', id), ...(i ? [] : [one('mob', mob)])] })) } as unknown as Campaign;
  };
  const low = make(0), high = make(500);
  /** Герой один во всех сценах: у его чисел берётся большее по всем. */
  const read = (campaign: Campaign) => {
    const of = (owner: object, fields: object, name: string) => marked(fields, 'counter').map((key): [string, number] => [name + '.' + key, (owner as Values)[key] as number]);
    const token = (t: Token): [string, number][] => [...of(t, tokenFields, t.id), [`${t.id}: slots`, t.slots!.revision], [`${t.id}: actions`, t.actions!.revision]];
    const rows = [...of(campaign, campaignFields, 'campaign'), ...of(campaign.sheets![id]!, bindingFields, 'sheet'), ...campaign.scenes.flatMap((s): [string, number][] =>
      [...of(s, sceneFields, s.id), [s.id + '.call', s.initiativeCall!.revision], ...s.tokens.flatMap(token)])];
    const largest = new Map<string, number>(), least = new Map<string, number>();
    for (const [key, n] of rows) {
      largest.set(key, Math.max(n, largest.get(key) ?? n));
      least.set(key, Math.min(n, least.get(key) ?? n));
    }
    return { largest, least };
  };
  for (const [now, saved] of [[low, high], [high, low]] as const) {
    const { next } = back(now, saved), { least } = read(next);
    expect(least.size).toBeGreaterThan(25);
    for (const [key, n] of least) expect(n, key).toBe(Math.max(read(now).largest.get(key)!, read(saved).largest.get(key)!) + 1);
    expect(next.sheets![id]!.operation).toBeUndefined();
    for (const scene of next.scenes) expect(scene.initiativeCall!.id).not.toBe(scene.id);
  }
});

it('кто вошёл позже, остаётся за краем с нынешним листом и прежним ключом: с листом и без', async () => {
  const game = await table(), { a, foe, turn } = game;
  await turn(foe);
  const saved = game.save();
  const late = await game.join('Торин', torin), guest = await game.join('Ивар');
  await game.damage(late.id, 7);
  const now = game.save(), { next } = back(now, saved);
  for (const id of [late.id, guest.id]) {
    expect(figures(next, id).map(t => [t.away, t.x, t.y])).toEqual(next.scenes.map(() => [true, 0, 0]));
    expect(currentScene(next).initiative!.order).not.toContain(id);
  }
  expect([next.aside, next.owners]).toEqual([[late.id, guest.id], now.owners]);
  expect(Object.keys(next.owners)).toEqual(Object.keys(now.owners));
  expect(next.sheets![late.id]!.profile).toEqual(now.sheets![late.id]!.profile);

  const { gm, enter } = await open(game.path, next);
  for (const { id, key } of [late, guest, a]) {
    const { client, answer } = await enter(key);
    ack(answer);
    expect([client.view.self, client.view.aside]).toEqual([id, id === a.id ? undefined : [id]]);
  }
  expect(token(gm, late.id)).toMatchObject({ away: true, health: { current: 33, max: 40 } });
  ack(await gm.send({ type: 'aside', id: late.id, on: false }));
  expect([token(gm, late.id).away, gm.view.initiative!.order.includes(late.id)]).toEqual([undefined, true]);
});

it('назад, где Торина ещё не было, и снова вперёд: он на своём месте и в очереди, а убранный ГМом — нет', async () => {
  const game = await table(), { gm, foe, turn } = game;
  await turn(foe);
  const early = game.save(), late = await game.join('Торин', torin), now = game.save();
  const there = back(now, early).next, { next } = back(there, now);
  expect([there.aside, there.latecomers]).toEqual([[late.id], [late.id]]);
  expect([next.aside, next.latecomers]).toEqual([undefined, undefined]);
  expect(figures(next, late.id).map(t => [t.x, t.y, t.away])).toEqual(figures(now, late.id).map(t => [t.x, t.y, t.away]));
  expect(currentScene(next).initiative!.order).toEqual(currentScene(now).initiative!.order);
  // Два возврата подряд туда, где его нет, памяти не стирают.
  expect(back(back(there, early).next, now).next.aside).toBeUndefined();

  ack(await gm.send({ type: 'aside', id: late.id, on: true }));
  expect(back(back(game.save(), early).next, now).next.aside).toEqual([late.id]);
  // Вернулся и снова убран: это уже решение ГМа.
  const opened = await open(game.path, there);
  ack(await opened.gm.send({ type: 'aside', id: late.id, on: false }));
  ack(await opened.gm.send({ type: 'aside', id: late.id, on: true }));
  expect(back(lastSave(opened.file), now).next.aside).toEqual([late.id]);
});

it('наложения вошедшего позже идут по часам сохранения, а чего без источника нет, то кончается', async () => {
  const game = await table(), { gm, a, foe, turn } = game;
  await turn(foe);
  const saved = game.save();
  const late = await game.join('Торин', torin), dragon = await game.add('wolf', 12, 4);
  await turn(null);
  await game.effect([late.id], { condition: 'deafened' }, { until: [{ minutes: 60 }] });
  ack(await gm.send({ type: 'time', minutes: 6 }));
  await turn(foe);
  await game.effect([late.id], { condition: 'frightened' }, { from: dragon, until: [{ minutes: 10 }] });
  await game.effect([late.id], { condition: 'poisoned' }, { until: [{ minutes: 1 }] });
  await game.effect([a.id], { known: 'bless' }, { from: late.id, concentration: true });
  const now = game.save(), { next } = back(now, saved);
  const left = (campaign: Campaign) => campaign.scenes.map(s => masterView(s, late.id)?.map(e =>
    [e.key, s.engine!.active.find(a => a.key === e.uid || a.focus === e.uid)!.expiry.find(t => t.rounds != null)?.rounds]));
  expect(left(now)[0]!.map(([key]) => key).toSorted()).toEqual(['concentration', 'deafened', 'frightened', 'poisoned']);
  // «Благословение» досталось Мире, которой в этой точке ещё никто не помог: держать нечего.
  expect(left(next)).toEqual(left(now).map(rows => rows!.filter(([key]) => key === 'deafened' || key === 'poisoned')));
  expect(left(next)[0]).toContainEqual(['poisoned', 10]);
  // Длительность теперь хранится остатком, а не раундом начала в чужой истории.
  expect(left(next)[0]).toContainEqual(['deafened', 540]);
  expect(masterView(currentScene(next), a.id)).toBeUndefined();

  const opened = await open(game.path, next);
  ack((await opened.enter(late.key)).answer);
  ack(await opened.gm.send({ type: 'advance', id: opened.gm.view.turn!, revision: opened.gm.view.initiative!.revision }));
});

it('наложенное Львом под новым номером остаётся за Львом', async () => {
  const game = await table(), { gm, b, foe, turn } = game;
  await turn(foe);
  const saved = game.save();
  ack(await gm.send({ type: 'remove', id: b.id }));
  const again = await game.join('Лев', lev), late = await game.join('Торин', torin);
  await game.effect([late.id], { condition: 'charmed' }, { from: again.id, until: [{ minutes: 10 }] });
  await game.effect([late.id], { condition: 'poisoned' }, { from: again.id, until: [{ edge: { of: 'source', at: 'turnEnd' }, skip: 0 }] });
  const { next, moved } = back(game.save(), saved);
  expect(moved).toEqual({ [again.id]: b.id });
  const o = await open(game.path, next);
  for (let i = 0; i < 8; i++) ack(await o.gm.send({ type: 'advance', id: o.gm.view.turn!, revision: o.gm.view.initiative!.revision }));
  expect(masterView(currentScene(next), late.id)?.map(e => [e.key, e.from])).toEqual([['charmed', b.id], ['poisoned', b.id]]);
  expect(token(o.gm, late.id).effects?.map(e => e.key)).toEqual(['charmed']);
});

it('«не с нами» — про людей: Лев уходит с карты точки, а вернувшийся с тех пор встаёт на неё', async () => {
  const game = await table(), { gm, a, b, foe, turn } = game;
  const aside = async (id: string, on: boolean) => ack(await gm.send({ type: 'aside', id, on }));
  await aside(a.id, true);
  await turn(b.id);
  const saved = game.save();
  await aside(a.id, false);
  await aside(b.id, true);
  const { next } = back(game.save(), saved), scene = currentScene(next);
  expect(next.aside).toEqual([b.id]);
  expect(figures(next, b.id).map(t => t.away)).toEqual([true, true]);
  expect(figures(next, a.id).map(t => t.away)).toEqual([undefined, undefined]);
  expect([scene.turn === b.id, scene.initiative!.order.toSorted()]).toEqual([false, [a.id, foe].toSorted()]);
});

it('кому на карте точки места нет, ждёт за краем', async () => {
  const game = await table(), { gm, a, b, yard } = game;
  ack(await gm.send({ type: 'aside', id: a.id, on: true }));
  const saved = game.save();
  ack(await gm.send({ type: 'aside', id: a.id, on: false }));
  const scene = saved.scenes.find(s => s.id === yard)!;
  scene.grid = { ...defaultGrid, cols: 5, rows: 7 };
  const wall = scene.tokens.find(t => t.kind === 'mob')!;
  for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) if (!scene.tokens.some(t => !t.away && t.x === x && t.y === y)) scene.tokens.push({ ...copyOf(wall), id: randomUUID(), x, y });
  const { next } = back(game.save(), saved);
  expect(next.aside).toEqual([a.id]);
  expect(figures(next, a.id).map(t => t.away)).toEqual([true, true]);
  expect(figures(next, b.id).map(t => t.away)).toEqual([undefined, undefined]);
});

it('герой мастера уходит, убранный герой возвращается без ключа, вошедший заново получает прежнюю фигуру', async () => {
  const game = await table(), { gm, a, b } = game, saved = game.save();
  const extra = ack(await gm.send({ type: 'addHero', name: 'Проводник', speed: 30, color: colors[2], at: { x: 8, y: 7 } })).id!;
  ack(await gm.send({ type: 'remove', id: b.id }));
  const gone = back(game.save(), saved);
  expect([figures(gone.next, extra), figures(gone.next, b.id).length, Object.values(gone.next.owners), gone.moved]).toEqual([[], 2, [a.id], {}]);
  expect(gone.next.sheets![b.id]!.profile).toEqual(saved.sheets![b.id]!.profile);

  const again = await game.join('Лев', lev), now = game.save();
  expect(again.id).not.toBe(b.id);
  const { next, moved } = back(now, saved);
  expect([moved, Object.values(next.owners), next.aside]).toEqual([{ [again.id]: b.id }, [a.id, b.id], undefined]);
  expect(Object.keys(next.owners)).toEqual(Object.keys(now.owners));
  const { client, answer } = await (await open(game.path, next)).enter(again.key);
  ack(answer);
  expect([client.view.self, client.view.sheet!.characterId]).toEqual([b.id, 'lev']);
});

it('вместе больше восьми героев: возврата нет, ничего не изменилось', async () => {
  const game = await table(), { gm, b } = game;
  for (let i = 2; i < maxHeroes; i++) await game.join('Гость ' + i);
  const saved = game.save();
  ack(await gm.send({ type: 'remove', id: b.id }));
  await game.join('Девятый');
  const now = game.save(), before = copyOf([now, saved]);
  expect(goBack(now, saved, all, false)).toBe('full');
  expect([now, saved]).toEqual(before);
});

it('занавес опущен, если был опущен тогда или сейчас. Показ картинки снят, название и правила нынешние', async () => {
  const game = await table(), saved = { ...game.save(), name: 'Прежняя', rules: 'Старые' }, now: Campaign = { ...game.save(), name: 'Новая', presentation: { image: 'a'.repeat(64), caption: '' } };
  delete now.rules;
  expect([back(now, saved).next.curtain, back(now, { ...saved, curtain: true }).next.curtain, back(now, saved, { curtain: true }).next.curtain]).toEqual([undefined, true, true]);
  // Занавес, который стол опустил сам на время возврата, уже в нынешней игре и не считается.
  expect(back({ ...now, curtain: true }, saved).next.curtain).toBeUndefined();
  const { next } = back(now, { ...saved, presentation: now.presentation });
  expect([next.presentation, next.name, next.rules]).toEqual([undefined, 'Новая', undefined]);
});

it('ответ на прежний вопрос не действует, на новый доводит удар до конца', async () => {
  const game = await table(), { gm, a } = game;
  await third(game);
  const saved = game.save(), old = gm.view.prompts![0]!.id;
  ack(await answer(gm, old));
  const { next, renamed } = back(game.save(), saved), { enter, file, ...opened } = await open(game.path, next);
  const { client } = await enter(a.key);
  expect(client.view.prompts).toMatchObject([{ id: renamed[old], kind: 'reaction' }]);
  const before = lastSave(file);
  expect(await answer(client, old, 'use:0')).toEqual(refused('stale'));
  expect(lastSave(file)).toEqual(before);
  dice(3);
  ack(await answer(client, renamed[old]!));
  // До ответа на последний вопрос урон не записан. После ответа он проходит один раз.
  expect(token(opened.gm, a.id).health!.current).toBe(40);
  expect(lastSave(file).scenes[0]!.waiting?.asked).toHaveLength(1);
  expect(opened.gm.view.prompts).toMatchObject([{ kind: 'save', to: a.id, ability: 'con' }]);
  dice(20);
  ack(await answer(client, client.view.prompts![0]!.id, 'roll'));
  expect(token(opened.gm, a.id).health!.current).toBe(35);
  expect(lastSave(file).scenes[0]!.waiting).toBeUndefined();
});

it('вопрос о концентрации: старый номер ничего не тратит, новый принят', async () => {
  const game = await table(), { gm, a, b, foe, turn } = game;
  await turn(foe);
  await game.effect([b.id], { known: 'bless' }, { from: a.id, concentration: true });
  await game.damage(a.id, 12);
  const saved = game.save(), old = gm.view.prompts![0]!.id;
  dice(1);
  ack(await answer(gm, old, 'roll'));
  const { next, renamed } = back(game.save(), saved), { enter, file } = await open(game.path, next), { client } = await enter(a.key), before = lastSave(file);
  expect(await answer(client, old, 'roll')).toEqual(refused('stale'));
  expect(lastSave(file)).toEqual(before);
  dice(20);
  ack(await answer(client, renamed[old]!, 'roll'));
  expect([client.view.prompts, token(client).effects?.map(e => e.key)]).toEqual([undefined, ['concentration']]);
});

it('черновик отдыха принимает новые номера, а устаревший остаётся устаревшим', async () => {
  const game = await table(), { gm, a, b } = game;
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'short' }, context: gm.view.locationId }));
  for (const { client, id } of [a, b]) ack(await client.send({ type: 'rest', id, change: { kind: 'join', rest: gm.view.rest!.id }, context: client.view.locationId }));
  const saved = game.save();
  expect(saved.rest!.phase).toBe('rest');
  const result = (id: string, health: number) => {
    const { profile, revision } = saved.sheets![id]!, { healthRevision = 0, slots } = figures(saved, id)[0]!;
    return { base: { sheet: revision, health: healthRevision + health, slots: slots!.revision }, profile, own: '{}' };
  };
  for (const row of saved.rest!.heroes) row.result = result(row.id, row.id === a.id ? 0 : 5);
  await game.damage(a.id, 5);
  const { next } = back(game.save(), saved);
  const bases = Object.fromEntries(next.rest!.heroes.map(({ id, result }) => [id, result && 'base' in result && result.base]));
  const hero = figures(next, a.id)[0]!;
  expect(bases).toEqual({ [a.id]: { sheet: next.sheets![a.id]!.revision, health: hero.healthRevision, slots: hero.slots!.revision }, [b.id]: result(b.id, 5).base });

  const { client, answer } = await (await open(game.path, next)).enter(a.key);
  ack(answer);
  expect(client.view.rest!.stale).toBeUndefined();
  ack(await client.send({ type: 'rest', id: a.id, context: client.view.locationId,
    change: { kind: 'result', rest: next.rest!.id, result: { ...result(a.id, 0), base: bases[a.id] as never }, done: true } }));
});

it('отдых, который кончился до сохранения, после возврата не объявляют ещё раз', async () => {
  const game = await table(), { gm } = game;
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'short' }, context: gm.view.locationId }));
  const going = game.save(), ended = copyOf(going);
  Object.assign(ended.rest!, { phase: 'over' });
  expect([going, ended].map(saved => back(game.save(), saved).next.rest?.phase)).toEqual(['gather', undefined]);
});

it('портрета и карты больше нет: пусто на их месте, сетка, стены и туман остаются', async () => {
  const game = await table(), { a, yard } = game, saved = game.save(), scene = saved.scenes.find(s => s.id === yard)!;
  const grid = { ...defaultGrid, cols: 20 }, terrain: Terrain = { walls: [{ kind: 'wall', from: { x: 5, y: 5 }, to: { x: 5, y: 7 } }] }, lost = 'b'.repeat(64);
  const fog = paintFog(undefined, grid, { kind: 'rect', points: [{ x: 9, y: 0 }, { x: 11, y: 2 }], radius: 0 }, false);
  Object.assign(scene, { map: lost, asset: lost, grid, terrain, fog });
  for (const t of figures(saved, a.id)) t.portrait = lost;
  const { next } = back(game.save(), saved, { has: () => false }), there = next.scenes.find(s => s.id === yard)!;
  expect([there.map, 'asset' in there, there.terrain, there.fog, there.grid]).toEqual([null, false, terrain, fog, grid]);
  expect([figures(next, a.id).map(t => t.portrait), [...assetsOf(next)]]).toEqual([[null, null], []]);
  const { client, answer } = await (await open(game.path, next)).enter(a.key);
  ack(answer);
  expect(client.view.map).toBeNull();
});
