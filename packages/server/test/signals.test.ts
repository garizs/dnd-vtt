import { afterEach, expect, it, vi } from 'vitest';
import { currentScene, loadCampaign } from '../src/locations.ts';
import { createSignals } from '../src/signals.ts';
import { ack, database, setup } from './table-fixture.ts';
import { clearLine, distance, trace } from '@vtt/shared/table/distance.ts';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { displayCamera, fullMap } from '@vtt/shared/table/camera.ts';
import { colors, defaultGrid, type Cell } from '@vtt/shared/table/protocol.ts';

const a = { x: 2, y: 3 }, b = { x: 5, y: 6 };
const reject = (reason: string) => ({ type: 'reject', reason });
const mask = paintFog(undefined, defaultGrid, { kind: 'brush', radius: 0, points: [{ x: 3, y: 4 }] }, false);

it('counts the whole polyline, preserving the parity of diagonals across segments', () => {
  expect(distance([a, b])).toBe(15);
  expect(distance([a, b], true)).toBe(20);
  const path = [a, { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 5 }];
  expect(distance(path, true)).toBe(20);
  expect(trace(path)).toEqual(path);
  expect(trace([a, a, b])).toEqual([a, { x: 3, y: 4 }, { x: 4, y: 5 }, b]);
  expect(clearLine([b, a], defaultGrid, mask)).toBe(false);
  expect(clearLine([a, { x: 5, y: 3 }, b], defaultGrid, mask)).toBe(true);
  expect(clearLine([{ x: -1, y: 0 }], defaultGrid)).toBe(false);
  expect(clearLine([a], defaultGrid, 'bad')).toBe(false);
  for (let x = 0; x < 16; ++x) for (let y = 0; y < 9; ++y) {
    const path = trace([b, { x, y }]);
    expect(path).toEqual(trace([{ x, y }, b]).reverse());
    expect(path.length).toBeLessThanOrEqual(1 + Math.abs(x - b.x) + Math.abs(y - b.y));
  }
});

afterEach(() => { vi.useRealTimers(); });
it('expires only the most recent signal and discards signals that have lost visibility', () => {
  vi.useFakeTimers();
  const campaign = loadCampaign(), scene = currentScene(campaign);
  const publish = vi.fn(), signals = createSignals(publish);
  signals.point(scene, [a]);
  vi.advanceTimersByTime(3600);
  signals.point(scene, [a, b]);
  vi.advanceTimersByTime(9999);
  expect(signals.current(campaign)?.points).toEqual([a, b]);
  expect(publish).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(publish).toHaveBeenCalledOnce();
  expect(signals.current(campaign)).toBeUndefined();
  signals.point(scene, [a, b]);
  scene.fog = mask;
  expect(signals.current(campaign)).toBeUndefined();
  delete scene.fog;
  expect(signals.current(campaign)).toBeUndefined();
  signals.point(scene, [a]);
  scene.mapRevision = 1;
  expect(signals.current(campaign)).toBeUndefined();
});

it('withdraws live pings under fog and never replays them after revealing the cell or author', async () => {
  const { gm, tv, player, code } = await setup();
  const hero = ack(await player.send({ type: 'join', name: 'Лия', code, speed: 30, color: colors[0] })).id!;
  const context = gm.view.locationId!;
  const signal = { type: 'signal' as const, context, points: [b] };
  const cover = async (at?: Cell) => {
    const mask = at ? paintFog(undefined, defaultGrid, { kind: 'brush', radius: 0, points: [at] }, false) : null;
    ack(await gm.send({ type: 'fog', context, mask, mapRevision: gm.view.mapRevision!, revision: gm.view.fogRevision! }));
    for (const frame of [gm.view, gm.view.preview, tv.view, player.view]) expect(frame?.signal).toBeUndefined();
  };
  ack(await gm.send(signal));
  expect(tv.view.signal?.points).toEqual([b]);
  await cover(b);
  const before = tv.traffic.length;
  expect(await player.send(signal)).toEqual(reject('access'));
  expect(await gm.send(signal)).toEqual(reject('access'));
  expect(tv.traffic).toHaveLength(before);
  await cover();
  ack(await player.send(signal));
  expect(tv.view.signal?.from).toBe(hero);
  await cover(gm.view.tokens.find(t => t.id === hero)!);
  expect(JSON.stringify(tv.view)).not.toContain(hero);
  await cover();
});

it('follows the public turn on TV and in preview, losing the target immediately under fog', async () => {
  const { gm, tv, player, code } = await setup();
  const id = ack(await player.send({ type: 'join', name: 'Лия', code, speed: 30, color: colors[0] })).id!;
  const context = gm.view.locationId!;
  const follow = { ...fullMap, zoom: 2, follow: true } as const;
  ack(await gm.send({ type: 'camera', context, camera: follow, revision: gm.view.cameraRevision! }));
  expect(displayCamera(tv.view, defaultGrid)).toEqual(fullMap);
  ack(await gm.send({ type: 'turn', context, id }));
  const hero = gm.view.tokens.find(t => t.id === id)!;
  const centre = { x: (hero.x + .5) / defaultGrid.cols, y: (hero.y + .5) / defaultGrid.rows, zoom: 2 };
  expect(displayCamera(tv.view, defaultGrid)).toEqual(centre);
  expect(displayCamera(gm.view.preview!, defaultGrid)).toEqual(centre);
  expect(player.view.camera).toBeUndefined();
  const mask = paintFog(undefined, defaultGrid, { kind: 'brush', radius: 0, points: [hero] }, false);
  for (const fog of [mask, null]) {
    ack(await gm.send({ type: 'fog', context, mask: fog, mapRevision: gm.view.mapRevision!, revision: gm.view.fogRevision! }));
    for (const screen of [tv.view, gm.view.preview!]) {
      expect(screen.camera).toEqual(follow);
      expect(displayCamera(screen, defaultGrid)).toEqual(fog ? fullMap : centre);
      if (fog) expect(JSON.stringify(screen)).not.toContain(id);
    }
  }
});

it('persists a camera only on the chosen scene, never sends the framing to phones and blocks stale changes', async () => {
  const file = database();
  const { app, gm, tv, player, code } = await setup(file);
  ack(await player.send({ type: 'join', name: 'Ира', code, speed: 30, color: colors[0] }));
  const context = gm.view.locationId, camera = { x: 0.12, y: 0.75, zoom: 3 };
  const cmd = { type: 'camera', context, camera, revision: gm.view.cameraRevision! } as const;
  expect(await player.send(cmd)).toEqual(reject('access'));
  expect(await tv.send(cmd)).toEqual(reject('access'));
  const received = player.traffic.length;
  ack(await gm.send(cmd));
  expect(tv.view.camera).toEqual(camera);
  expect(gm.view.preview?.camera).toEqual(camera);
  expect(tv.view.cameraRevision).toBeUndefined();
  expect(player.traffic).toHaveLength(received);
  expect(await gm.send(cmd)).toEqual(reject('stale'));
  ack(await gm.send({ ...cmd, revision: gm.view.cameraRevision!, camera: null }));
  expect(tv.view.camera).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(tv.view.camera).toEqual(camera);
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(tv.view.camera).toBeUndefined();
  expect(await gm.send({ ...cmd, revision: gm.view.cameraRevision! })).toEqual(reject('paused'));
  ack(await gm.send({ type: 'curtain', closed: false }));
  await app.close();
  expect((await setup(file)).tv.view.camera).toEqual(camera);
});

it('keeps signals out of history, protects obscured paths, does not probe hidden figures, and clears on pause', async () => {
  const { gm, tv, player, code, app } = await setup();
  const hero = ack(await player.send({ type: 'join', name: 'Лия', code, speed: 30, color: colors[0] })).id!;
  const context = gm.view.locationId!;
  const signal = (...points: Cell[]) => ({ type: 'signal' as const, points, context });
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const at = { x: hidden.x, y: hidden.y };
  expect(await gm.send(signal(at))).toEqual(reject('access'));
  expect(await tv.send(signal(a))).toEqual(reject('access'));
  expect(await player.send({ ...signal(a), context: undefined })).toEqual(reject('sceneChanged'));
  ack(await gm.send({ type: 'fog', mask, context, mapRevision: 0, revision: 0 }));
  const undo = gm.view.undo;
  expect(await player.send(signal(a, b))).toEqual(reject('access'));
  expect(await gm.send(signal(a, b))).toEqual(reject('access'));
  const before = gm.view.tokens;
  ack(await player.send(signal(at)));
  expect(tv.view.signal?.from).toBe(hero);
  expect(JSON.stringify(tv.traffic)).not.toContain(hidden.id);
  expect(gm.view.signal).toEqual(tv.view.signal);
  expect(await player.send(signal(b))).toEqual(reject('access'));
  ack(await gm.send(signal(a, { x: 5, y: 3 }, b)));
  expect(player.view.signal?.points).toHaveLength(3);
  expect(gm.view.undo).toEqual(undo);
  expect(gm.view.tokens).toEqual(before);
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(await player.send(signal(a))).toEqual(reject('paused'));
  expect(tv.view.signal).toBeUndefined();
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(player.view.signal).toBeUndefined();
  await app.close();
});
