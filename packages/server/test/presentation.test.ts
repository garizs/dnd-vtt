import { expect, it } from 'vitest';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';
import { portraitChoices } from '@vtt/shared/table/presentation.ts';
import { ack, setup } from './table-fixture.ts';

const look = { name: 'Хранитель', color: colors[1], speed: 20 };
const portrait = 'data:image/jpeg;base64,/9j/YWJj';
const handout = 'data:image/jpeg;base64,/9j/ZGVm';
const mob = {
  type: 'add', ...look, portrait, at: { x: 5, y: 2 }, hidden: false, hp: null, ac: null, note: '',
  figure: { size: 'large', facing: 0, side: 'enemy' }, reveal: { name: false },
} as const;

it('limits the portrait picker to the public preview and rejects a stale selection behind the curtain', async () => {
  const { gm, tv, player, code } = await setup();
  ack(await player.send({ type: 'join', code, name: 'Мира', speed: 25, color: colors[0] }));
  ack(await gm.send({ type: 'curtain', closed: true }));
  const id = ack(await gm.send(mob)).id!;
  const hash = gm.view.tokens.find(t => t.id === id)!.portrait!;
  const image = { id, portrait: hash };
  const show = { type: 'present', image, caption: 'Гость' } as const;
  const choices = () => portraitChoices(gm.view);
  expect(choices()).toEqual([{ ...image, name: '???' }]);
  const before = [tv.traffic.length, player.traffic.length];
  async function unavailable() {
    expect(choices()).toEqual([]);
    expect(await gm.send(show)).toMatchObject({ type: 'reject', reason: 'stale' });
    expect(gm.view.presentation).toBeUndefined();
  }
  ack(await gm.send({ type: 'hide', id, hidden: true }));
  await unavailable();
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  ack(await gm.send({ type: 'reveal', id, revision: 0, reveal: { portrait: false } }));
  await unavailable();
  ack(await gm.send({ type: 'reveal', id, revision: 1, reveal: { name: false, portrait: true } }));
  // One covered corner of a large figure hides the entire portrait.
  const mask = paintFog(undefined, defaultGrid, { kind: 'brush', points: [{ x: 6, y: 3 }], radius: 0 }, false);
  const fog = { type: 'fog', context: gm.view.locationId!, mapRevision: gm.view.mapRevision!, mask, revision: 0 } as const;
  ack(await gm.send(fog));
  await unavailable();
  ack(await gm.send({ ...fog, mask: null, revision: 1 }));
  expect(choices()).toEqual([{ ...image, name: '???' }]);
  ack(await gm.send(show));
  expect([tv.traffic.length, player.traffic.length]).toEqual(before);
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(tv.view.presentation).toEqual({ image: hash, caption: show.caption });
  expect(tv.traffic).toContainEqual({ type: 'image', hash, data: portrait });
  expect(JSON.stringify(tv.traffic)).not.toContain(id);
  expect(JSON.stringify(tv.traffic)).not.toContain(look.name);
  expect(JSON.stringify(player.traffic)).not.toContain(portrait);
});

it('binds the choice to the same figure and exact portrait, even if another figure uses that image', async () => {
  const { gm, tv, player, code } = await setup();
  ack(await player.send({ type: 'join', code, name: 'Мира', speed: 25, color: colors[0] }));
  const id = ack(await gm.send({ ...mob, count: 2 })).id!;
  const hash = gm.view.tokens.find(t => t.id === id)!.portrait!;
  const show = { type: 'present', image: { id, portrait: hash }, caption: '' } as const;
  for (const client of [player, tv]) expect(await client.send(show)).toMatchObject({ reason: 'access' });
  ack(await gm.send({ type: 'edit', ...look, id, portrait: handout }));
  expect(await gm.send(show)).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ type: 'remove', id }));
  expect(await gm.send(show)).toMatchObject({ reason: 'stale' });
  expect(tv.view.presentation).toBeUndefined();
});

it('keeps manual handouts and allows replacing a handout only with an eligible portrait', async () => {
  const { gm, tv } = await setup();
  const id = ack(await gm.send(mob)).id!;
  const hidden = ack(await gm.send({ ...mob, at: { x: 0, y: 0 }, reveal: { portrait: false } })).id!;
  const hash = gm.view.tokens.find(t => t.id === id)!.portrait!;
  const show = { type: 'present', caption: 'Улика', image: handout } as const;
  ack(await gm.send(show));
  expect(gm.view.preview?.tokens).toEqual([]);
  expect(portraitChoices(gm.view)).toEqual([{ id, portrait: hash, name: '???' }]);
  expect(await gm.send({ ...show, image: { id: hidden, portrait: hash } })).toMatchObject({ reason: 'stale' });
  expect(tv.view.presentation?.caption).toBe(show.caption);
  const recaption = { ...show, image: { current: tv.view.presentation!.image }, caption: 'Письмо' };
  ack(await gm.send(recaption));
  expect(tv.view.presentation?.caption).toBe(recaption.caption);
  ack(await gm.send({ ...show, image: { id, portrait: hash }, caption: '' }));
  expect(tv.view.presentation).toEqual({ image: hash, caption: '' });
  expect(await gm.send(recaption)).toMatchObject({ reason: 'stale' });
  const oldPortrait = { ...recaption, image: { current: hash } };
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  ack(await gm.send({ type: 'hide', id, hidden: true }));
  expect(await gm.send(oldPortrait)).toMatchObject({ reason: 'stale' });
  expect(tv.view.presentation).toBeUndefined();
});
