import { expect, it } from 'vitest';
import { ack, database, setup } from './table-fixture.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { initiativeResult } from '@vtt/shared/table/collection.ts';
import { colors, type View } from '@vtt/shared/table/protocol.ts';

const reject = (reason: string) => ({ type: 'reject', reason });
const open = (view: View) => ({
  type: 'collectInitiative' as const, context: view.locationId!, revision: view.initiativeRevision!,
});
const finish = (view: View, start = true) => ({
  type: 'finishInitiative' as const, context: view.locationId!, start,
  call: view.initiativeCall!.id, revision: view.initiativeCall!.revision,
});
const enter = (view: View, id: string, total: number) => ({
  type: 'initiativeRoll' as const, context: view.locationId!, call: view.initiativeCall!.id,
  previous: null, id, roll: { kind: 'physical' as const, total },
});
const delay = (view: View, after: string) => ({
  type: 'delay' as const, context: view.locationId!, id: view.turn!, revision: view.initiative!.revision, after,
});
const advance = (view: View) => ({
  type: 'advance' as const, context: view.locationId!, id: view.turn!, revision: view.initiative!.revision,
});

it('invalidates confirmation on roster edits and corrections, clears removed scores and rotates an undone call', async () => {
  const { gm, tv, player, code } = await setup();
  const [a, b, hidden] = gm.view.tokens.map(t => t.id) as [string, string, string];
  const initial = open(gm.view);
  ack(await gm.send(initial));
  const empty = finish(gm.view);
  expect(await gm.send(initial)).toEqual(reject('stale'));
  expect(await gm.send({ type: 'turn', id: a })).toEqual(reject('pending'));
  expect(await gm.send(enter(gm.view, hidden, 42))).toEqual(reject('access'));
  const submitted = enter(gm.view, b, 14);
  ack(await gm.send(submitted));
  expect(await gm.send(empty)).toEqual(reject('stale'));
  const confirmed = finish(gm.view);
  const c = ack(await player.send({ type: 'join', code, name: 'Тень', color: colors[1], speed: 30 })).id!;
  expect(await gm.send(confirmed)).toEqual(reject('stale'));
  ack(await player.send(enter(player.view, c, 16)));
  const ready = finish(gm.view);
  ack(await gm.send({ type: 'hide', id: b, hidden: true }));
  expect(gm.view.initiativeCall!.entries[b]).toBeUndefined();
  expect(await gm.send(ready)).toEqual(reject('stale'));
  ack(await gm.send({ type: 'hide', id: b, hidden: false }));
  ack(await gm.send(enter(gm.view, a, 16)));
  ack(await gm.send(finish(gm.view)));
  expect(gm.view.initiative!.order).toEqual([a, c, b]);
  expect(tv.view.initiative!.scores).toBeUndefined();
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

it('delays an untouched turn once without refreshing a reaction spent while waiting', async () => {
  const { gm, player, code } = await setup();
  const [a, b] = gm.view.tokens.map(t => t.id) as [string, string];
  const id = ack(await player.send({ type: 'join', code, name: 'Мар', color: colors[0], speed: 30 })).id!;
  ack(await gm.send({ type: 'turn', id }));
  const first = delay(gm.view, a);
  expect(await player.send(first)).toEqual(reject('access'));
  expect(await gm.send(delay(gm.view, id))).toEqual(reject('invalid'));
  ack(await gm.send(first));
  expect(gm.view.turn).toBe(a);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(gm.view.turn).toBe(id);
  expect(await gm.send(first)).toEqual(reject('stale'));
  ack(await gm.send(delay(gm.view, a)));
  const own = () => actionsOf(player.view.tokens.find(t => t.id === id)!);
  ack(await player.send({ type: 'action', id, revision: own().revision,
    initiativeRevision: player.view.initiative!.revision, change: { kind: 'reaction' } }));
  ack(await gm.send(advance(gm.view)));
  expect(own().reaction).toBe(true);
  expect(gm.view.initiative!.canDelay).toBe(false);
  expect(await gm.send(delay(gm.view, b))).toEqual(reject('access'));
  ack(await player.send(advance(player.view)));
  expect(gm.view.turn).toBe(b);
  expect(await gm.send(delay(gm.view, a))).toEqual(reject('access'));
  ack(await gm.send(advance(gm.view)));
  ack(await gm.send(advance(gm.view)));
  expect(gm.view.initiative!.round).toBe(2);
  expect(gm.view.initiative!.canDelay).toBe(true);
  expect(own().reaction).toBe(false);
  ack(await player.send({ type: 'action', id, revision: own().revision,
    initiativeRevision: player.view.initiative!.revision, change: { kind: 'action' } }));
  expect(await gm.send(delay(gm.view, b))).toEqual(reject('access'));
});

it('persists the unfinished collection, validates dice and restores the delayed order through ZIP', async () => {
  const file = database();
  const game = await setup(file);
  const [a, b] = game.gm.view.tokens.map(t => t.id) as [string, string];
  ack(await game.gm.send(open(game.gm.view)));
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
  ack(await gm.send(delay(gm.view, b)));
  const restore = await archive();
  expect((await restore()).statusCode).toBe(204);
  expect(gm.view.initiative!.order).toEqual([b, a]);
  expect(gm.view.turn).toBe(b);
  expect(gm.view.initiative!.scores?.[a]).toBe(pending.entries[a]!.total);
});
