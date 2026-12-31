import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { unzipSync, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { exportCampaign, importCampaign } from '../src/archive.ts';
import { currentScene, loadCampaign, type Campaign, type Scene } from '../src/locations.ts';
import { openSchema } from '../src/schema.ts';
import { compare, revertChanges } from '../src/revert.ts';
import { ack, database, edit, gather, setup } from './table-fixture.ts';
import { initiativeResult } from '@vtt/shared/table/collection.ts';
import { colors, type View } from '@vtt/shared/table/protocol.ts';

const reject = (reason: string) => ({ type: 'reject', reason });
const finish = (view: View, start = true) => ({
  type: 'finishInitiative' as const, context: view.locationId!, start,
  call: view.initiativeCall!.id, revision: view.initiativeCall!.revision,
});
const enter = (view: View, id: string, total: number) => ({
  type: 'initiativeRoll' as const, context: view.locationId!, call: view.initiativeCall!.id,
  previous: view.initiativeCall!.entries[id]?.id ?? null, id, roll: { kind: 'physical' as const, total },
});

it('waits for the roll of a newcomer, clears removed scores and rotates an undone call', async () => {
  const { gm, tv, player, code } = await setup();
  const [a, b, hidden] = gm.view.tokens.map(t => t.id) as [string, string, string];
  await gather(gm);
  expect(await gm.send({ type: 'startScene', id: gm.view.locationId! })).toEqual(reject('access'));
  expect(await gm.send({ type: 'turn', id: a })).toEqual(reject('pending'));
  ack(await gm.send(enter(gm.view, hidden, 42)));
  const submitted = enter(gm.view, b, 14);
  ack(await gm.send(submitted));
  const c = ack(await player.send({ type: 'join', code, name: 'Тень', color: colors[1], speed: 30 })).id!;
  expect(await gm.send(finish(gm.view))).toEqual(reject('unready'));
  ack(await player.send(enter(player.view, c, 16)));
  // The hidden stay in the list with their results. The defeated leave it.
  ack(await gm.send({ type: 'hide', id: b, hidden: true }));
  expect(gm.view.initiativeCall!.entries[b]?.total).toBe(14);
  ack(await gm.send({ type: 'defeat', id: b, defeated: true }));
  expect(gm.view.initiativeCall!.entries[b]).toBeUndefined();
  ack(await gm.send({ type: 'defeat', id: b, defeated: false }));
  ack(await gm.send({ type: 'hide', id: b, hidden: false }));
  for (const [id, total] of [[a, 16], [b, 1]] as const) ack(await gm.send(enter(gm.view, id, total)));
  ack(await gm.send(finish(gm.view)));
  // An equal total and equal Dexterity put the hero before the mob.
  expect(gm.view.initiative!.order).toEqual([hidden, c, a, b]);
  expect(gm.view.turn).toBe(hidden);
  expect(tv.view).toMatchObject({ turn: null, masterTurn: true, initiative: { order: [c, a, b] } });
  for (const field of ['scores', 'dex']) expect(tv.view.initiative).not.toHaveProperty(field);
  expect(gm.view.initiativeCall).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(gm.view.initiativeCall!.id).not.toBe(submitted.call);
  expect(await gm.send(submitted)).toEqual(reject('stale'));
  expect(gm.view.initiativeCall!.entries[c]?.total).toBe(16);
  ack(await gm.send({ type: 'defeat', id: c, defeated: true }));
  expect(gm.view.initiativeCall!.entries[c]).toBeUndefined();
  ack(await gm.send(finish(gm.view, false)));
  expect(gm.view.initiative).toBeUndefined();
  expect(player.view.initiativeCall).toBeUndefined();
});

it('persists the unfinished collection, validates dice and restores the changed order through ZIP', async () => {
  const file = database();
  const game = await setup(file);
  const [a, b, hidden] = game.gm.view.tokens.map(t => t.id) as [string, string, string];
  await gather(game.gm);
  for (const id of [b, hidden]) ack(await game.gm.send(enter(game.gm.view, id, b === id ? -1 : -2)));
  ack(await game.gm.send({ ...enter(game.gm.view, a, 1), roll: { kind: 'digital', mode: 'advantage', bonus: 3 } }));
  const pending = game.gm.view.initiativeCall!;
  expect(initiativeResult.safeParse({ ...pending.entries[a], total: 0 }).success).toBe(false);
  await game.app.close();
  const { gm, key, app } = await setup(file);
  expect(gm.view.initiativeCall).toEqual(pending);
  async function archive() {
    const call = (suffix: string, payload: object | Buffer) => app.inject({
      method: 'POST', url: '/api/table/campaigns' + suffix, payload,
      headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
        'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' },
    });
    const file = await call('/export', { kind: 'export' });
    expect(file.statusCode).toBe(200);
    expect((await call('/import', file.rawPayload)).statusCode).toBe(204);
    return () => call('', { kind: 'select', id: gm.view.campaigns!.at(-1)!.id });
  }
  await archive();
  ack(await gm.send(finish(gm.view)));
  ack(await gm.send({ type: 'initiative', order: [b, a, hidden], scores: gm.view.initiative!.scores!, revision: gm.view.initiative!.revision }));
  const restore = await archive();
  expect((await restore()).statusCode).toBe(204);
  expect(gm.view.initiative!.order).toEqual([b, a, hidden]);
  expect(gm.view.turn).toBe(a);
  expect(gm.view.initiative!.scores?.[a]).toBe(pending.entries[a]!.total);
});

it('Отмена открытия не закрывает другой сбор с тем же пустым списком', async () => {
  const { gm } = await setup();
  await gather(gm);
  const first = gm.view.undo!.id;
  ack(await gm.send(finish(gm.view, false)));
  await gather(gm);
  const current = gm.view.initiativeCall!;
  // Номер у сбора новый: вопрос, на который телефон отвечал до отмены, уже не тот.
  expect(await gm.send({ type: 'undo', id: first })).toEqual({ type: 'ack', kept: ['сбор инициативы изменили позже'] });
  expect(gm.view.initiativeCall).toEqual({ ...current, id: expect.any(String), revision: current.revision + 1 });
});

/** Как это лежало в сохранении прежних экранов: ход задержан, а в другой сцене инициативу собирают без мест. */
function former(campaign: Campaign) {
  const [fight] = campaign.scenes as [Scene], ids = fight.initiative!.order;
  Object.assign(fight, { postponed: { round: 1, ids: [ids[1]] } });
  Object.assign(fight.engine!.clock, { postponed: [ids[1]] });
}
it('сохранение прежних экранов открывается: задержанный ход идёт по очереди, сбор без мест продолжается', async () => {
  const file = database(), game = await setup(file), ids = game.gm.view.tokens.map(t => t.id) as [string, string, string];
  ack(await game.gm.send({ type: 'turn', id: ids[0] }));
  const { order } = game.gm.view.initiative!;
  await game.app.close();
  edit(file, former);
  const again = await setup(file);
  expect([again.gm.view.turn, again.gm.view.initiative!.order]).toEqual([ids[0], order]);
  for (const id of order.slice(1)) {
    ack(await again.gm.send({ type: 'advance', id: again.gm.view.turn!, revision: again.gm.view.initiative!.revision }));
    expect(again.gm.view.turn).toBe(id);
  }
  ack(await again.gm.send({ type: 'turn', id: null }));
  await gather(again.gm);
  ack(await again.gm.send(enter(again.gm.view, ids[0], 21)));
  const { entries } = again.gm.view.initiativeCall!;
  await again.app.close();
  edit(file, campaign => { delete (campaign.scenes[0]!.initiativeCall as { muster?: unknown }).muster; });
  const { gm } = await setup(file);
  expect(gm.view.muster).toMatchObject({ call: gm.view.initiativeCall!.id, heroes: [] });
  expect(gm.view.initiativeCall!.entries).toEqual(entries);
  ack(await gm.send(finish(gm.view)));
  expect(gm.view.turn).toBe(ids[0]);
});
it('архив прежних экранов читается без задержанного хода', async () => {
  const open = () => { const db = new DatabaseSync(':memory:'); openSchema(db); return db; };
  const db = open(), campaign = loadCampaign(), [scene] = campaign.scenes as [Scene], order = scene.tokens.map(t => t.id);
  Object.assign(scene, { turn: order[0], initiative: { order, round: 1, scores: {} } });
  const clean = exportCampaign(db, campaign), parts = unzipSync(clean), manifest = JSON.parse(Buffer.from(parts['campaign.json']!).toString());
  manifest.campaign.scenes[0].postponed = { round: 1, ids: [order[1]] };
  parts['campaign.json'] = Buffer.from(JSON.stringify(manifest));
  expect(await importCampaign(Buffer.from(zipSync(parts, { level: 0 })), open())).toEqual(await importCampaign(clean, open()));
});

/** Журнал прежней сборки: места у сбора не записаны ни в одном шаге. */
const formerLog = (_: Campaign, db: DatabaseSync) => {
  let cut = 0;
  for (const { id, changes } of db.prepare('SELECT id, changes FROM log').all()) {
    const now = String(changes), was = now.replace(/,?"muster":\{[^}]*\}/g, '');
    if (was !== now) cut++;
    db.prepare('UPDATE log SET changes=? WHERE id=?').run(was, id!);
  }
  expect(cut).toBeGreaterThan(1);
};
it.each([true, false])('отмена шага прежней сборки возвращает сбор, и его можно закончить: начало боя %s', async start => {
  const file = database(), game = await setup(file);
  await gather(game.gm);
  ack(await game.gm.send({ ...finish(game.gm.view, start), ...(start && { force: true }) }));
  await game.app.close();
  edit(file, formerLog);
  const { gm } = await setup(file), finished = gm.view.undo!.id;
  expect(await gm.send({ type: 'undo', id: finished })).toEqual({ type: 'ack' });
  expect(gm.view.muster).toMatchObject({ call: gm.view.initiativeCall!.id, heroes: [] });
  // Возврат снова заканчивает сбор, и его отмена открывает тот же.
  for (const open of [false, true]) {
    expect(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id })).toEqual({ type: 'ack' });
    expect(!!gm.view.initiativeCall).toBe(open);
  }
  ack(await gm.send({ ...finish(gm.view), force: true }));
  expect(gm.view.initiative!.order).toHaveLength(3);
  expect(gm.view.initiativeCall).toBeUndefined();
});
it('начало сбора из прежней сборки тоже отменяется', async () => {
  const file = database(), game = await setup(file);
  await gather(game.gm);
  ack(await game.gm.send(finish(game.gm.view, false)));
  await game.app.close();
  edit(file, formerLog);
  const { gm } = await setup(file);
  for (const open of [true, false]) {
    expect(await gm.send({ type: 'undo', id: gm.view.undo!.id })).toEqual({ type: 'ack' });
    expect(!!gm.view.initiativeCall).toBe(open);
  }
});
it('из записи прежней сборки не возвращаются ни задержанные в часах боя, ни сцена со сбором без мест', async () => {
  const { gm, bench } = await setup();
  ack(await gm.send({ type: 'turn', id: gm.view.tokens[0]!.id }));
  const after = structuredClone(bench.campaign()), before = structuredClone(after), { id: main, engine } = currentScene(before);
  Object.assign(engine!.clock, { postponed: engine!.clock.order.slice(1, 2) });
  // Удалённая с тех пор сцена, где собирали инициативу.
  const { engine: _, ...rest } = structuredClone(currentScene(before)), lost = randomUUID();
  before.scenes.push({ ...rest, id: lost, name: 'Мост', tokens: [], turn: null, initiative: null,
    initiativeCall: { id: randomUUID(), revision: 0, entries: {} } } as unknown as Scene);
  const changes = JSON.parse(JSON.stringify(compare(before, after, main)));
  expect(JSON.stringify(changes)).toContain('postponed');
  const result = revertChanges(after, changes, main, { acted: () => undefined, touched: () => false, rebuilt: () => false, replaced: () => false });
  if (result === 'full') throw Error('full');
  expect(currentScene(result.draft).engine!.clock).toEqual(currentScene(after).engine!.clock);
  expect(result.draft.scenes.find(s => s.id === lost)!.initiativeCall!.muster).toEqual({ from: lost, stay: true });
});
