import { DatabaseSync } from 'node:sqlite';
import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import type { Command, EffectChange } from '@vtt/shared/table/protocol.ts';
import type { Campaign } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

/* «Начать бой» на той же карте: герой боится того же существа, хотя у мобов в копии новые номера. */

type Add = Extract<EffectChange, { kind: 'add' }>;
const hour: Add['until'] = [{ minutes: 60 }];

/** Герой в C5, мумия через клетку от него, владыка в стороне. Испуг от мумии, яд от обоих. */
async function table({ path }: { path?: string } = {}) {
  const game = await battle({ path, kind: 'mummy', foe: { name: 'Мумия', hidden: false, at: { x: 5, y: 4 } } });
  const { gm, player, hero, foe: mummy } = game, home = gm.view.locationId!;
  const go = async (cmd: object) => ack(await gm.send(cmd as Command));
  const lord = (await go({ ...monsterDetails('mummy-lord')!.mob, type: 'add', name: 'Владыка мумий', hidden: false, at: { x: 9, y: 7 } })).id!;
  const add = (what: Add['what'], targets: string[], more: Partial<Add> = {}) =>
    go({ type: 'effect', change: { kind: 'add', targets, what, until: hour, ...more } });
  await add({ condition: 'frightened' }, [hero], { from: mummy });
  const feared = gm.view.log!.at(-1)!.id;
  await add({ condition: 'poisoned' }, [hero], { from: mummy });
  const venom = gm.view.log!.at(-1)!.id;
  await add({ condition: 'poisoned' }, [hero], { from: lord });
  const named = ({ view }: Client, name: string) => view.tokens.find(t => t.name === name)!.id;
  return {
    ...game, home, mummy, lord, feared, venom, go, add, named,
    start: () => go({ type: 'startScene', id: home }),
    finish: (start: boolean) => go({ type: 'finishInitiative', context: gm.view.locationId, start, force: true,
      call: gm.view.initiativeCall!.id, revision: gm.view.initiativeCall!.revision }),
    undo: (id = gm.view.log!.at(-1)!.id) => go({ type: 'undo', id }),
    /** Состояние и имя того, кто его наложил, как их видит экран. */
    sources: (client: Client = player) => token(client, hero).effects?.map(e => [e.key, client.view.tokens.find(t => t.id === e.from)?.name]),
    raw: () => token(gm, hero).effects?.map(e => [e.key, e.from]),
    step: (x: number, y: number) => player.send({ type: 'move', id: hero, turn: gm.view.turn, from: { x: token(gm, hero).x, y: token(gm, hero).y }, at: { x, y } }),
  };
}
const all = [['frightened', 'Мумия'], ['poisoned', 'Мумия'], ['poisoned', 'Владыка мумий']];
function saved(path: string): Campaign {
  const db = new DatabaseSync(path, { readOnly: true });
  const { snapshot } = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  db.close();
  return JSON.parse(String(snapshot));
}
/** Список героя один во всех сценах. */
const alike = (path: string, hero: string) =>
  new Set(saved(path).scenes.map(s => JSON.stringify(s.engine!.active.filter(a => a.bearer===hero)))).size;

// PHB 2014, с. 290: не подойти к источнику страха, пока он виден.
it('в бою на той же карте источник тот же: имя видно, к нему не подойти', async () => {
  const path = database(), { gm, player, tv, guest, hero, mummy, turn, start, finish, sources, raw, step, named } = await table({ path });
  expect(sources()).toEqual(all);
  const before = token(player).effects!.map(({ uid }) => uid);
  await start();
  await finish(true);
  const twin = named(gm, 'Мумия');
  expect(twin).not.toBe(mummy);
  expect([sources(), sources(gm), token(player).fearSource]).toEqual([all, all, twin]);
  expect(token(player).effects!.map(({ uid }) => uid)).toEqual(before);
  expect(alike(path, hero)).toBe(1);

  await turn(hero);
  expect(await step(3, 4), 'шаг к мумии').toMatchObject({ type: 'reject' });
  ack(await step(1, 4));
  // Какое существо стоит в заготовке, экранам знать незачем.
  for (const { traffic } of [gm, player, tv, guest]) expect(JSON.stringify(traffic)).not.toContain('twins');

  // Мумии в бою не стало, и страха тоже. Яд своё отравление не забирает.
  ack(await gm.send({ type: 'remove', id: twin }));
  expect(sources()).toEqual([['poisoned', undefined], ['poisoned', 'Владыка мумий']]);
  expect(raw()![0]![1]).toBe(twin);
  expect(alike(path, hero)).toBe(1);
});

it('концентрация существа держит героя и в бою', async () => {
  const { gm, hero, mummy, lord, add, start, finish, named, sources, go } = await table();
  await go({ type: 'effect', change: { kind: 'end', uids: token(gm, hero).effects!.map(e => e.uid) } });
  await add({ known: 'bane' }, [hero], { from: lord, concentration: true });
  await add({ condition: 'poisoned' }, [hero], { from: mummy });
  await start();
  await finish(true);
  expect(sources(gm)).toEqual([['bane', 'Владыка мумий'], ['poisoned', 'Мумия']]);
  const now = named(gm, 'Владыка мумий'), hold = token(gm, now).effects!.find(e => e.uid === e.concentration)!;
  expect(token(gm, hero).effects![0]!.concentration).toBe(hold.uid);
  await go({ type: 'effect', change: { kind: 'end', uids: [hold.uid] } });
  expect(sources(gm)).toEqual([['poisoned', 'Мумия']]);
});

it('«Отменить» расстановку и отмена «Начала боя» возвращают прежнее существо', async () => {
  const path = database(), { gm, hero, home, mummy, lord, start, finish, undo, raw, sources, add, named } = await table({ path });
  const former = raw();
  expect(former).toEqual([['frightened', mummy], ['poisoned', mummy], ['poisoned', lord]]);
  await start();
  expect(raw()).not.toEqual(former);
  // Наложенное во время расстановки остаётся на герое, и источник у него есть.
  await add({ condition: 'charmed' }, [hero], { from: named(gm, 'Владыка мумий') });
  await finish(false);
  expect([gm.view.activeId, raw()]).toEqual([home, [...former!, ['charmed', lord]]]);
  expect(alike(path, hero)).toBe(1);
  // Запись из расстановки отменяется и после неё.
  await undo(gm.view.log!.findLast(e => e.cause === 'effect')!.id);
  expect(raw()).toEqual(former);

  await start();
  const inFight = raw(), begun = gm.view.log!.at(-1)!.id;
  await undo(begun);
  expect([gm.view.activeId, raw()]).toEqual([home, former]);
  expect(gm.view.log!.at(-1)!.kept).toBeUndefined();
  // Отмена отмены возвращает и бой, и существ боя.
  await undo();
  expect([gm.view.activeId === home, raw(), sources()]).toEqual([false, inFight, all]);
  expect(alike(path, hero)).toBe(1);
});

it('состояние, наложенное до боя, отменяется и возвращается в бою', async () => {
  const path = database(), { gm, hero, feared, venom, start, finish, undo, sources, raw, named } = await table({ path });
  await start();
  await finish(true);
  await undo(venom);
  expect(sources()).toEqual([all[0], all[2]]);
  await undo(feared);
  expect(sources()).toEqual([all[2]]);
  // Отмена отмены: испуг снова от мумии, которая стоит на карте.
  await undo();
  expect(sources()).toContainEqual(all[0]);
  expect(raw()).toContainEqual(['frightened', named(gm, 'Мумия')]);
  expect(alike(path, hero)).toBe(1);
});

it('бой закончен, программа закрыта, кампания выгружена: источник прежний', async () => {
  const path = database(), { app, gm, hero, home, mummy, lord, login, start, finish, sources, raw } = await table({ path });
  await start();
  await finish(true);
  ack(await gm.send({ type: 'turn', id: null }));
  const after = raw();
  expect(sources()).toEqual(all);
  await app.close();
  const again = await setup(path), phone = await connect(again.app);
  ack(await phone.send({ type: 'login', key: login.key! }));
  expect(token(phone, hero).effects!.map(e => [e.key, e.from])).toEqual(after);
  const zip = await again.app.inject({ method: 'POST', url: '/api/table/campaigns/export', payload: { kind: 'export' },
    headers: { authorization: 'Bearer ' + again.key, 'if-match': String(again.gm.view.campaign!.version) } });
  expect(zip.statusCode).toBe(200);
  const { campaign } = JSON.parse(Buffer.from(unzipSync(zip.rawPayload)['campaign.json']!).toString()) as { campaign: Campaign };
  const run = campaign.scenes.find(s => s.id === campaign.activeId)!;
  expect(Object.keys(run.twins!).sort()).toEqual(run.tokens.filter(t => t.kind === 'mob').map(t => t.id).sort());

  // Группа вернулась на ту же карту, и ГМ начинает заново: мумия та же.
  const go = async (cmd: object) => ack(await again.gm.send(cmd as Command));
  await go({ type: 'showScene', id: home });
  await go({ type: 'startScene', id: home });
  expect(sources(phone)).toEqual(all);
  await go({ type: 'undo', id: again.gm.view.log!.at(-1)!.id });
  expect(token(phone, hero).effects!.map(e => e.from)).toEqual([mummy, mummy, lord]);
  expect(alike(path, hero)).toBe(1);
});

it('ручная копия и бой в другом месте ничего не переводят', async () => {
  const { gm, home, start, finish, raw, go } = await table();
  const former = raw(), copy = (await go({ type: 'copyScene', id: home })).id!;
  expect(raw()).toEqual(former);
  await go({ type: 'selectScene', id: copy, prep: true });
  await go({ type: 'startScene', id: copy });
  await finish(true);
  expect(gm.view.activeId).not.toBe(home);
  expect(raw()).toEqual(former);
  await go({ type: 'showScene', id: home });
  await start();
  expect(raw()).not.toEqual(former);
});
