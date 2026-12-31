import { scene as example } from '@garizs/dnd-core/data/examples';
import { conditions } from '@garizs/dnd-core/data/states';
import type { Condition } from '@garizs/dnd-core/mechanic';
import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { conditionsOf, statesOf } from '@vtt/shared/table/effects.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { command, type Command, type EffectChange } from '@vtt/shared/table/protocol.ts';
import { currentScene } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack, database, lastSave, setup } from './table-fixture.ts';
import { answer, play } from './battle-play.ts';

type Add = Extract<EffectChange, { kind: 'add' }>;
const rejected = (reason: string) => ({ type: 'reject', reason });
const bless: HeroProfile['spells'][number] = { ...profile.spells[0]!, id: 'bless', level: 1, concentration: true, save: null };
const hold: typeof bless = { ...bless, id: 'hold-person', level: 2, save: { ability: 'wis', dc: 15 } };

/** Жрец Лия с листом, Ивар без листа, гоблин. Лия умеет «Благословение» и «Удержание личности». */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ ...options, more: { spells: [...profile.spells, bless, hold], ...options.more } });
  const { gm, player } = game;
  const effect = (change: EffectChange, by: Client = gm) => by.send({ type: 'effect', change });
  const own = (id: string, client: Client = gm) => token(client, id).effects ?? [];
  return {
    ...game, effect, own,
    add: async (what: Add['what'], targets: string[], more: Partial<Add> = {}) => ack(await effect({ kind: 'add', targets, what, ...more })),
    names: (id: string) => own(id).map(e => e.name),
    states: (id: string) => statesOf(token(gm, id)),
    holds: (id: string) => own(id).filter(e => e.concentration === e.uid),
    time: (minutes: number) => gm.send({ type: 'time', minutes }),
    undo: async () => ack(await gm.send({ type: 'undo', id: gm.view.undo!.id })),
    round: async (n = 1) => { for (let i = 0; i < n * gm.view.initiative!.order.length; i++) {
      ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision }));
    } },
  };
}
/** Окно мастера собирает команду само, стол проверяется ею же. */
const layForm = async () => {
  const from = (file: string) => import(/* @vite-ignore */ new URL('../../web/src/gm/' + file, import.meta.url).href);
  const form: { chosen(what: { spell: LaySpell }, on: { targets: string[]; from: string; hidden: boolean }): object; layCommand(lay: object): Command | string } = await from('lay.ts');
  return { form, spells: (await from('lay-book.ts')).laySpells as LaySpell[] };
};
type LaySpell = { key: string };
const creature = (kind: string, name: string, x: number, y: number, hidden = false) =>
  ({ ...monsterDetails(kind)!.mob, type: 'add', name, hidden, at: { x, y } }) as Extract<Command, { type: 'add' }>;

it('ставит все состояния и истощение герою и мобу одной командой, отменяет их и хранит', async () => {
  const path = database();
  const { app, key, login, gm, hero, foe, own, add, undo, turn } = await table({ path });
  const wolf = ack(await gm.send(creature('wolf', 'Волк', 8, 4))).id!;
  await turn(foe);
  const until: Add['until'] = [{ edge: { of: 'source', at: 'turnEnd' }, skip: 1 }];
  // Окаменевший невосприимчив к яду, поэтому «Отравленный» идёт раньше.
  for (const condition of conditions.toSorted((a, b) => Number(a === 'petrified') - Number(b === 'petrified'))) {
    await add({ condition }, [hero, foe], { from: wolf, until });
  }
  await add({ exhaustion: 3 }, [hero, foe]);
  for (const id of [hero, foe]) {
    for (const condition of conditions) {
      expect(own(id).filter(e => e.key === condition && e.from === wolf), condition).toMatchObject([{ on: id, until, since: { round: 1 } }]);
    }
    expect(conditionsOf(token(gm, id))?.exhaustion).toBe(3);
  }
  const uids = [...own(hero), ...own(foe)].map(e => e.uid);
  expect(new Set(uids).size).toBe(uids.length);
  await undo();
  for (const id of [hero, foe]) expect(conditionsOf(token(gm, id))).not.toHaveProperty('exhaustion');
  await undo();
  for (const id of [hero, foe]) {
    expect(own(id).some(e => e.key === 'petrified')).toBe(false);
    expect(own(id).some(e => e.key === 'poisoned')).toBe(true);
  }

  const kept = [hero, foe].map(id => own(id));
  const send = (payload: object | Buffer, suffix = '') => app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload,
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
      'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
  const zip = (await send({ kind: 'export' }, '/export')).rawPayload;
  expect((await send(zip, '/import')).statusCode).toBe(204);
  await app.close();
  const next = await setup(path);
  expect([hero, foe].map(id => token(next.gm, id).effects)).toEqual(kept);
  ack(await next.player.send({ type: 'login', key: login.key! }));
  expect(token(next.player).effects).toHaveLength(kept[0]!.length);
});

// PHB RU, с. 290. Каждая причина живёт своим сроком. Пример M-16.
it('держит одно состояние от двух причин, пока не кончится последняя', async () => {
  const { given } = example('M-16');
  const { gm, hero, foe, turn, add, states, own, round } = await table();
  await turn(foe);
  await add({ condition: 'poisoned' }, [hero], { until: [{ minutes: given.rounds! / 10 }] });
  await add({ condition: 'poisoned' }, [hero], { until: [{ minutes: given.minutes! }] });
  await round();
  expect([states(hero), own(hero).length]).toEqual([['poisoned'], 1]);
  await round(8);
  expect(states(hero)).toEqual(['poisoned']);
  await round();
  expect([gm.view.clock, states(hero)]).toEqual([11, []]);
});

// PHB RU, с. 203 и 205. Пример M-4: два одинаковых заклинания не складываются, но второе ждёт своей очереди.
it('снимает с концентрацией только своё «Благословение»', async () => {
  const { gm, player, hero, friend, foe, turn, add, effect, own, holds } = await table();
  await turn(hero);
  ack(await play(player, hero, 'bless', { slot: 1, targets: [hero, friend] }));
  expect(player.view.sheet!.concentration).toEqual({ id: 'bless', slot: 1 });
  const [held] = holds(hero);
  // Игрок уже сосредоточен на этом заклинании: цели вешаются на ту же концентрацию.
  await add({ known: 'bless' }, [hero, friend], { from: hero });
  expect(holds(hero)).toEqual([held]);
  await add({ known: 'bless', slot: 2 }, [friend], { from: friend });
  expect(own(friend).filter(e => e.key === 'bless')).toHaveLength(2);
  const quit = () => player.send({ type: 'adjust', id: hero, revision: player.view.sheet!.revision, context: player.view.locationId,
    change: { kind: 'endConcentration' } });
  ack(await quit());
  expect(player.view.sheet!.concentration).toBeNull();
  expect(own(hero)).toEqual([]);
  expect(own(friend).filter(e => e.key === 'bless')).toMatchObject([{ from: friend, power: 2 }]);
  expect(await quit()).toEqual(rejected('access'));
  // Мастер снял наложение с последней цели — держать больше нечего.
  ack(await effect({ kind: 'end', uids: [own(friend).find(e => e.key === 'bless')!.uid] }));
  expect(own(friend)).toEqual([]);
  expect(await effect({ kind: 'end', uids: [held!.uid] })).toEqual(rejected('stale'));
  expect(gm.view.turn).not.toBe(foe);
});

// PHB RU, с. 203 и 290. Недееспособность обрывает концентрацию, отмена возвращает её вместе со всем, что она держала.
it('ошеломлённый жрец теряет «Благословение» с обоих, отмена возвращает', async () => {
  const { player, hero, friend, foe, turn, add, own, names, holds, undo, health, gm } = await table();
  await turn(foe);
  await add({ known: 'bless' }, [hero, friend], { from: hero });
  const before = [own(hero), own(friend)];
  expect(names(friend)).toEqual(['Благословение']);
  for (const fall of [() => add({ condition: 'stunned' }, [hero]), async () => ack(await health(hero, { kind: 'damage', amount: 60 }))]) {
    await fall();
    expect([holds(hero), own(friend)]).toEqual([[], []]);
    expect(player.view.sheet).toMatchObject({ concentration: null });
    await undo();
    expect([own(hero), own(friend)]).toEqual(before);
    expect(player.view.sheet!.concentration).toEqual({ id: 'bless', slot: 1 });
  }
  // Новая концентрация началась раньше отмены: вернувшаяся уступает ей.
  await add({ condition: 'stunned' }, [hero]);
  const stun = gm.view.undo!.id;
  ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: [own(hero)[0]!.uid] } }));
  await add({ known: 'fly' }, [friend], { from: hero });
  await gm.send({ type: 'undo', id: stun });
  expect(holds(hero)).toMatchObject([{ rule: 'fly' }]);
  expect(names(friend)).toEqual(['Летит']);
});

it('скелет не отравлен, причина записана мастеру', async () => {
  const { gm, player, tv, foe, hero, add, own } = await table({ kind: 'skeleton' });
  await add({ condition: 'poisoned' }, [foe]);
  expect(own(foe)).toEqual([]);
  const entry = gm.view.log!.at(-1)!;
  expect(entry).toMatchObject({ cause: 'effect', name: token(gm, foe).name });
  expect(entry.notes).toEqual([token(gm, foe).name + ': «Отравлен» не действует, невосприимчивость']);
  await add({ condition: 'poisoned' }, [foe, hero]);
  expect([own(foe).length, own(hero).length]).toEqual([0, 1]);
  expect(JSON.stringify([player.traffic, tv.traffic])).not.toContain('невосприимчивость');
});

// Р-4: значок состояния врага виден всем сразу. Имя заклинания, источник, срок и сложность — только мастеру.
it('показывает всем состояние, а чем оно вызвано — только мастеру и хозяину', async () => {
  const { gm, player, guest, tv, hero, foe, turn, add, effect, own } = await table();
  const caster = ack(await gm.send(creature('mage', 'Чародей в тени', 9, 4, true))).id!;
  await turn(foe);
  const all = [player, guest, tv];
  // На телефоне Лии заклинание названо в её же карточках, поэтому слова ищем у остальных.
  const wire = () => JSON.stringify([guest, tv].map(c => c.traffic));
  const save = { ability: 'wis', dc: 27, at: 'turnEnd' } as const;
  await add({ known: 'hold-person' }, [foe], { from: caster, save });
  for (const client of all) expect(token(client, foe).states).toEqual(['paralyzed']);
  expect(own(foe)).toMatchObject([{ name: 'Удержание личности', from: caster }]);
  for (const secret of [/[:,[]27[,}\]]/, /Удержание/, /hold-person/, /"until"/, /"effects":\[\{/]) expect(wire()).not.toMatch(secret);
  expect(wire()).not.toContain(caster);

  const { uid } = own(foe)[0]!;
  ack(await effect({ kind: 'hide', uid, hidden: true }));
  // В раскрытой карточке скрытое тоже не названо.
  ack(await gm.send({ type: 'reveal', id: foe, revision: token(gm, foe).revealRevision ?? 0, reveal: { conditions: true } }));
  for (const client of all) {
    expect(token(client, foe).states).toBeUndefined();
    expect(token(client, foe).enemy?.conditions).toBeUndefined();
  }
  expect(own(foe)[0]).toMatchObject({ hide: 'gm', uid });
  ack(await effect({ kind: 'hide', uid, hidden: false }));
  expect(own(foe)[0]).not.toHaveProperty('hide');
  expect(token(tv, foe).states).toEqual(['paralyzed']);

  await add({ known: 'hold-person' }, [hero], { from: caster, save });
  const [mine] = own(hero, player);
  expect(mine).toMatchObject({ conditions: expect.arrayContaining(['paralyzed']) });
  // Колдуна в тени не видно, поэтому хозяину сказано, что с ним, но не чем.
  expect(JSON.stringify(mine)).not.toContain('Удержание');
  for (const field of ['retry', 'from', 'hide']) expect(mine).not.toHaveProperty(field);
  expect(effectiveSpeed(token(player))).toBe(0);
  for (const client of [guest, tv]) {
    expect(token(client, hero).states).toEqual(['paralyzed']);
    expect(token(client, hero)).not.toHaveProperty('effects');
  }
  expect(wire()).not.toMatch(/[:,[]27[,}\]]/);
  expect(wire()).not.toContain(caster);
  expect(JSON.stringify([guest.traffic, tv.traffic])).not.toContain('Удержание');
});

// PHB RU, с. 288, 222 и 261.
it('считает КД и полёт с наложениями, снимает долгое по времени мастера', async () => {
  const { gm, player, tv, hero, foe, turn, add, effect, own, names, time, step, put } = await table();
  await put(foe, 9, 4);
  const ac = () => gm.view.heroCards![hero]!.ac;
  await add({ known: 'shield-of-faith' }, [hero], { from: hero });
  expect(ac()).toBe(14);
  ack(await effect({ kind: 'end', uids: [own(hero).find(e => e.key === 'shield-of-faith')!.uid] }));
  expect([ac(), own(hero)]).toEqual([12, []]);

  await add({ known: 'fly' }, [hero], { until: [{ minutes: 60 }] });
  await add({ known: 'mage-armor' }, [hero]);
  await add({ condition: 'frightened' }, [hero], { from: foe, until: [{ minutes: 1 }] });
  await turn(foe);
  expect(await time(60), 'в бою').toEqual(rejected('access'));
  await turn(hero);
  const mode = await player.send({ type: 'action', id: hero, change: { kind: 'mode', mode: 'fly' },
    revision: token(player).actions!.revision, initiativeRevision: player.view.initiative!.revision });
  ack(mode);
  expect(effectiveSpeed(token(player))).toBe(60);
  ack(await step());
  // Бой кончился: минутное ушло, долгое осталось и считает время дальше.
  await turn(null);
  expect(names(hero)).toEqual(['Летит', 'Доспехи мага']);
  const { clock } = gm.view;
  expect(clock).toBe(1);
  ack(await time(60));
  expect([names(hero), gm.view.clock, player.view.clock, tv.view.clock]).toEqual([['Доспехи мага'], 601, 601, undefined]);
  ack(await time(420));
  expect(names(hero)).toEqual([]);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect([names(hero), gm.view.clock]).toEqual([['Доспехи мага'], 601]);
  expect(await player.send({ type: 'time', minutes: 5 })).toEqual(rejected('access'));

  // Конец боя сдвинул часы. Пока идёт новый бой, отмена прежнего конца их не трогает.
  await turn(foe);
  await turn(null);
  const end = gm.view.log!.at(-1)!.id;
  expect(gm.view.clock).toBe(602);
  await turn(hero);
  expect(await gm.send({ type: 'undo', id: end })).toMatchObject({ kept: ['Ход уже ушёл дальше, очередь осталась как есть'] });
  expect(gm.view.clock).toBe(603);
  await turn(null);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect([gm.view.turn, gm.view.clock]).toEqual([hero, 603]);
});

it('отказывает команде, которую нельзя выполнить, и ничего не меняет', async () => {
  const { gm, player, tv, hero, friend, foe, turn, effect, own, add, time } = await table();
  const change = (more: object) => ({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'prone' }, ...more } });
  for (const more of [{ targets: [] }, { what: { condition: 'dead' } }, { what: { exhaustion: 7 } }, { until: [] },
    { until: [{ minutes: 0 }] }, { until: [{ edge: { of: 'target', at: 'turnEnd' }, skip: 2 }] }, { until: [{ rounds: 3 }] },
    { save: { ability: 'wis', dc: 61, at: 'turnEnd' } }, { note: 'x' }]) {
    expect(command.safeParse(change(more)).success, JSON.stringify(more)).toBe(false);
  }
  for (const minutes of [0, 1441, 1.5]) expect(command.safeParse({ type: 'time', minutes }).success).toBe(false);
  const refused: [Partial<Add>, string][] = [
    [{ targets: [hero, hero] }, 'invalid'], [{ targets: [crypto.randomUUID()] }, 'invalid'], [{ from: crypto.randomUUID() }, 'invalid'],
    [{ until: [{ edge: { of: 'source', at: 'turnEnd' }, skip: 1 }] }, 'invalid'],
    [{ what: { known: 'fireball' } }, 'invalid'], [{ what: { known: 'aid' } }, 'invalid'], [{ what: { known: 'fly', slot: 2 } }, 'invalid'],
    [{ what: { known: 'hex', chosen: { ability: 'luck' } } }, 'invalid'], [{ what: { known: 'bless', chosen: { ability: 'str' } } }, 'invalid'],
  ];
  const { length } = gm.view.log!;
  for (const [more, reason] of refused) {
    expect(await effect({ kind: 'add', targets: [hero], what: { condition: 'prone' }, ...more }), JSON.stringify(more)).toEqual(rejected(reason));
  }
  expect(await effect({ kind: 'hide', uid: 'нет такого', hidden: true })).toEqual(rejected('stale'));
  for (const by of [player, tv]) expect(await effect({ kind: 'add', targets: [hero], what: { condition: 'prone' } }, by)).toEqual(rejected('access'));
  expect([own(hero), gm.view.log!.length]).toEqual([[], length]);

  // Ошеломлённый сосредоточиться не может.
  await add({ condition: 'stunned' }, [friend]);
  expect(await effect({ kind: 'add', targets: [hero], what: { known: 'bless' }, from: friend })).toEqual(rejected('invalid'));
  expect(own(hero)).toEqual([]);
  await turn(foe);
  expect(await time(1)).toEqual(rejected('access'));
});

it('форма мастера ставит и снимает отметки, не трогая чужих наложений без надобности', async () => {
  const { gm, hero, foe, friend, turn, add, own, states } = await table();
  await turn(foe);
  const form = async (flags: Partial<Record<Condition, boolean>> & { exhaustion?: number }, fearSource: string | null = null) =>
    ack(await gm.send({ type: 'action', id: hero, revision: token(gm, hero).actions?.revision ?? 0,
      initiativeRevision: gm.view.initiative!.revision, change: { kind: 'conditions', conditions: flags, fearSource } }));
  await add({ condition: 'restrained' }, [hero], { from: foe, until: [{ minutes: 10 }] });
  await add({ condition: 'frightened' }, [hero], { from: friend });
  await add({ condition: 'poisoned' }, [hero]);
  await add({ condition: 'frightened' }, [hero]);
  const imposed = own(hero).filter(e => e.from !== hero);
  await form({ restrained: true, exhaustion: 2 }, friend);
  expect(own(hero)).toEqual(expect.arrayContaining(imposed));
  expect(own(hero).find(e => e.key === 'exhaustion')).toMatchObject({ power: 2 });
  await form({ grappled: true }, foe);
  expect(own(hero).map(e => [e.key, e.from]).sort()).toEqual([['frightened', foe], ['grappled', hero], ['poisoned', hero]]);
  expect(token(gm, hero)).toMatchObject({ fearSource: foe });
  expect(states(hero)).not.toContain('prone');
  // PHB RU, с. 290. Потерявший сознание падает и, очнувшись, лежит.
  await form({ unconscious: true });
  await form({});
  expect(states(hero)).toEqual(['poisoned', 'prone']);
  // И вне боя потерявший сознание падает.
  await turn(null);
  await add({ condition: 'unconscious' }, [friend]);
  expect(states(friend)).toEqual(['incapacitated', 'prone', 'unconscious']);
});

it('герой носит наложения между сценами, а ушедший источник снимает своё везде', async () => {
  const path = database();
  const { app, gm, player, hero, foe, turn, add, own, effect, names, states } = await table({ path });
  const first = gm.view.locationId!;
  const ghost = ack(await gm.send(creature('ghost', 'Призрак', 8, 8))).id!;
  await add({ condition: 'frightened' }, [hero, foe], { from: ghost });
  await add({ condition: 'poisoned' }, [hero], { from: ghost, until: [{ minutes: 60 }] });
  // Минутное копия не берёт: она начинается до боя.
  const long = { until: [{ minutes: 60 }], concentration: true } satisfies Partial<Add>;
  await add({ known: 'shield-of-faith' }, [foe], { from: ghost, until: [{ minutes: 1 }] });
  await add({ known: 'hold-person' }, [foe], { from: hero, ...long });
  await add({ known: 'bane' }, [hero], { from: ghost, ...long });

  // У мобов копии свои наложения друг от друга, у героя один список на все сцены.
  const copy = ack(await gm.send({ type: 'copyScene', id: first })).id!;
  const mobs = gm.view.tokens.filter(t => t.kind === 'mob'), twin = mobs.find(t => t.name === 'Призрак')!, goblin = mobs.find(t => t !== twin)!;
  const inCopy = own(goblin.id);
  expect(inCopy.map(e => [e.key, e.on, e.from])).toEqual([['frightened', goblin.id, twin.id], ['hold-person', goblin.id, hero]]);
  expect(own(hero).find(e => e.key === 'frightened')!.from).toBe(ghost);
  expect(await effect({ kind: 'add', targets: [hero], what: { condition: 'prone' } }), 'герой в другой сцене').toEqual(rejected('party'));
  expect(await effect({ kind: 'end', uids: [own(hero)[0]!.uid] })).toEqual(rejected('party'));
  await add({ condition: 'blinded' }, [goblin.id]);
  ack(await gm.send({ type: 'selectScene', id: first }));
  expect(states(foe)).toEqual(['frightened', 'incapacitated', 'paralyzed']);

  // Концентрация героя держала гоблинов в обеих сценах.
  ack(await player.send({ type: 'adjust', id: hero, revision: player.view.sheet!.revision, context: player.view.locationId,
    change: { kind: 'endConcentration' } }));
  expect(states(foe)).toEqual(['frightened']);
  ack(await gm.send({ type: 'selectScene', id: copy }));
  expect(states(goblin.id)).toEqual(['blinded', 'frightened']);

  // Призрак ушёл: кончились испуг и его «Порча», яд живёт своим сроком. Испуг от двойника остался.
  ack(await gm.send({ type: 'selectScene', id: first }));
  ack(await gm.send({ type: 'remove', id: ghost }));
  expect([names(hero), states(foe)]).toEqual([['Отравлен'], []]);
  ack(await gm.send({ type: 'selectScene', id: copy }));
  expect([names(hero), states(goblin.id)]).toEqual([['Отравлен'], ['blinded', 'frightened']]);
  ack(await gm.send({ type: 'selectScene', id: first }));
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(names(hero)).toEqual(['Испуган', 'Отравлен', 'Порча']);

  // Вместе со сценой уходят и её существа.
  ack(await gm.send({ type: 'showScene', id: copy }));
  await turn(hero);
  await turn(null);
  ack(await gm.send({ type: 'deleteScene', id: first }));
  expect(names(hero)).toEqual(['Отравлен']);
  await app.close();
  expect(token((await setup(path)).gm, hero).effects).toHaveLength(1);
});

// Записи, сделанные до версии 3, называют поля, которых больше нет.

// Гость без листа: числа у него нет, Сл назвал мастер. PHB RU, с. 284: спасбросок Мудрости в конце каждого хода цели.
it('окно «Наложить» мастера: «Удержание личности» от гостя держит обе цели с названной сложностью', async () => {
  const { form, spells } = await layForm();
  const path = database(), { gm, hero, foe, friend, turn, effect, states, holds, own } = await table({ path });
  await turn(foe);
  const lay = form.chosen({ spell: spells.find(s => s.key === 'hold-person')! }, { targets: [foe, hero], from: friend, hidden: false });
  ack(await gm.send(form.layCommand({ ...lay, dc: '13' }) as Command));
  expect(holds(friend)).toHaveLength(1);
  for (const id of [foe, hero]) {
    expect(states(id)).toEqual(['incapacitated', 'paralyzed']);
    expect(own(id).find(e => e.key === 'hold-person')).toMatchObject({ from: friend, concentration: holds(friend)[0]!.uid });
  }
  // Число мастера ждёт конца хода у каждой цели.
  const laid = currentScene(lastSave(path)).engine!.active.filter(a => a.ref === 'effect:hold-person');
  expect(laid.map(({ bearer, dc }) => [bearer, dc])).toEqual([[foe, 13], [hero, 13]]);
  ack(await effect({ kind: 'end', uids: [holds(friend)[0]!.uid] }));
  expect([states(foe), states(hero)]).toEqual([[], []]);
});

it('окно «Наложить» мастера: стол принимает каждое заклинание списка', async () => {
  const { form, spells } = await layForm();
  const { gm, hero, foe, friend, own } = await table(), refused: string[] = [], empty: string[] = [];
  for (const spell of spells) {
    const reply = await gm.send(form.layCommand(form.chosen({ spell }, { targets: [hero, foe], from: friend, hidden: false })) as Command);
    if (reply.type !== 'ack') { refused.push(spell.key + ': ' + JSON.stringify(reply)); continue; }
    // «Сотворение пламени» сразу спрашивает, метнуть ли его.
    while (gm.view.prompts?.length) ack(await answer(gm, 'pass'));
    if (![hero, foe, friend].some(id => own(id).length)) {
      // У гостя нет ни дубинки, ни колчана, и никто не убит холодом. Мастер об этом читает в журнале.
      expect(gm.view.log!.at(-1)!.notes, spell.key).toEqual([expect.stringMatching(/новых наложений нет/)]);
      empty.push(spell.key);
    }
    ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  }
  expect(refused).toEqual([]);
  expect(empty.length).toBeLessThan(10);
});
