import { afterEach, expect, it, vi } from 'vitest';
import { colors, exampleSpeed } from '@vtt/shared/table/protocol.ts';
import { ack, connect, setup } from './table-fixture.ts';

afterEach(() => vi.restoreAllMocks());

async function table() {
  const session = await setup();
  const { player, gm, code } = session;
  const { id } = ack(await player.send({ type: 'join', code, name: 'Тая', speed: exampleSpeed, color: colors[0] }));
  const context = gm.view.locationId!;
  const drag = { type: 'drag' as const, id: id!, context };
  const move = { type: 'move' as const, id: id!, context, from: { x: 2, y: 4 }, at: { x: 3, y: 4 }, turn: null };
  return { ...session, drag, move };
}

it('reserves only the dragged hero, never transmits the gesture and preserves the GM drop', async () => {
  const { gm, player, app, tv, code, drag, move } = await table();
  const other = await connect(app);
  const { id } = ack(await other.send({ type: 'join', code, name: 'Алекс', speed: exampleSpeed, color: colors[1] }));
  const counts = [tv, player, other].map(c => c.traffic.length);
  expect(ack(await gm.send(drag)).drag).toBe(true);
  expect([tv, player, other].map(c => c.traffic.length)).toEqual(counts);
  expect(await player.send(move)).toEqual({ type: 'reject', reason: 'dragging' });
  ack(await other.send({ ...move, id: id!, from: { x: 2, y: 5 }, at: { x: 3, y: 5 } }));
  ack(await gm.send({ ...move, at: { x: 4, y: 4 } }));
  // Пока мастер держит фигуру, игроку отвечают именно это; отпустил — место уже другое.
  expect(await player.send(move)).toEqual({ type: 'reject', reason: 'dragging' });
  expect(player.view.tokens.find(t => t.id === move.id)).toMatchObject({ x: 4, y: 4 });
});

it('releases the reservation on cancellation and disconnection, with no release from another socket', async () => {
  const { gm, app, key, player, tv, drag, move } = await table();
  const second = await connect(app);
  ack(await second.send({ type: 'login', key }));
  const release = { ...drag, id: null };
  for (const client of [player, tv]) {
    expect(await client.send(drag)).toMatchObject({ reason: 'access' });
    expect(await client.send(release)).toMatchObject({ reason: 'access' });
  }
  ack(await gm.send(drag));
  ack(await second.send(release));
  expect(await player.send(move)).toMatchObject({ reason: 'dragging' });
  ack(await gm.send(release));
  ack(await player.send(move));
  ack(await second.send(drag));
  const back = { ...move, from: move.at, at: move.from };
  expect(await player.send(back)).toMatchObject({ reason: 'dragging' });
  await second.close();
  ack(await player.send(back));
});

it('expires at five seconds even without an explicit release', async () => {
  const { gm, player, drag, move } = await table();
  const now = vi.spyOn(performance, 'now').mockReturnValue(10);
  ack(await gm.send(drag));
  now.mockReturnValue(5009);
  expect(await player.send(move)).toMatchObject({ reason: 'dragging' });
  now.mockReturnValue(5010);
  ack(await player.send(move));
});

it('does not block the live scene while the GM prepares another location', async () => {
  const { gm, player, drag, move } = await table();
  ack(await gm.send(drag));
  const { id } = ack(await gm.send({ type: 'createScene', name: 'Новый зал', music: null }));
  ack(await gm.send({ ...drag, context: id }));
  ack(await gm.send(drag));
  ack(await player.send(move));
});
