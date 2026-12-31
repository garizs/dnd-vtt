import { expect, it, vi } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { parseFormula, rollCommand, rollDice, type Roll, type RollCommand, type RollMode } from '@vtt/shared/table/dice.ts';
import { colors, type View } from '@vtt/shared/table/protocol.ts';
import { PlayerRolls } from '../src/dice.ts';

const digital = (formula: string, mode: RollMode = 'normal') => ({ kind: 'digital', formula, mode } as const);
const open = (roll: RollCommand['roll']): RollCommand => ({ type: 'roll', visibility: 'public', roll });
const secret = (total: number): RollCommand => ({ type: 'roll', visibility: 'gm', roll: { kind: 'physical', total, formula: '9d1000', mode: 'normal' } });

it('rejects a hidden target and removes its ID from public roll history when it disappears', async () => {
  const { player, code, tv, gm } = await setup();
  ack(await player.send({ type: 'join', name: 'Кира', code, speed: 30, color: colors[0] }));
  const visible = gm.view.tokens.find(t => t.kind === 'mob' && !t.hidden)!;
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const request = open({ kind: 'physical', total: 11, formula: '1d20', mode: 'normal' });
  expect(await player.send({ ...request, targetId: hidden.id })).toEqual({ type: 'reject', reason: 'access' });
  expect(gm.view.rolls).toBeUndefined();
  ack(await player.send({ ...request, targetId: visible.id }));
  expect(tv.view.rolls?.[0]?.targetId).toBe(visible.id);
  ack(await gm.send({ type: 'hide', id: visible.id, hidden: true }));
  expect(gm.view.rolls?.[0]?.targetId).toBe(visible.id);
  for (const client of [tv, player]) expect(JSON.stringify(client.view)).not.toContain(visible.id);
});

it('parses signed dice and modifiers, including short and Cyrillic notation (PHB 2014 pp. 6–7)', () => {
  const sides: number[] = [];
  const result = rollDice(digital(' 2D6 + к8 − d4 - 3 '), n => { sides.push(n); return n; });
  expect(sides).toEqual([6, 6, 8, 4]);
  expect(result).toMatchObject({ formula: '2d6+1d8-1d4-3', total: 13 });
  expect(parseFormula('50d1000+9999')).toBeDefined();
  expect(rollDice(digital('d2-3'), () => 1)?.total).toBe(-2);
});

it('rejects malformed or oversized expressions before drawing any dice', () => {
  for (const input of ['', '5', '0d6', 'd0', 'd1', 'd1001', '50d8+d6', 'd6+10000', '1.5d6',
    '10d', '1 2d6', 'd4d6', 'd 8', 'd6++2', 'd6-+2', 'd6 9', 'd20+', 'd20 * 2', 'd20;alert(1)', 'd6'.padEnd(65)]) {
    const request = digital(input);
    expect(rollCommand.safeParse(open(request)).success, input).toBe(false);
    expect(rollDice(request, () => { throw Error(input); })).toBeUndefined();
  }
  for (const input of ['2d20', 'd20+d20', 'd6-d20', 'd8']) {
    expect(rollCommand.safeParse(open(digital(input, 'advantage'))).success).toBe(false);
  }
  for (const n of [10000, -10000, 1.5, NaN, Infinity]) expect(rollCommand.safeParse(secret(n)).success).toBe(false);
});

// PHB 2014 p. 173 / SRD 5.1 p. 76. Only the single d20 is doubled.
it.each([
  ['advantage', 1, 20, 20, 0], ['advantage', 17, 5, 17, 1], ['advantage', 20, 20, 20, 1],
  ['disadvantage', 1, 20, 1, 1], ['disadvantage', 17, 5, 5, 0], ['disadvantage', 5, 5, 5, 1],
] as const)('uses %s on %i and %i and rolls a bonus die once', (mode, first, second, natural, dropped) => {
  const faces = [first, second, 3];
  const sides: number[] = [];
  const result = rollDice(digital('d20+d4+5', mode), n => { sides.push(n); return faces.shift()!; });
  expect(sides).toEqual([20, 20, 4]);
  expect(result?.groups[0]).toEqual({ sign: 1, values: [first, second], dropped });
  expect(result).toMatchObject({ total: natural + 8, natural });
});

it('derives the author and digital outcome on the server and labels manual totals', async () => {
  const { player, gm, tv, code } = await setup();
  const request = open(digital('d20+5', 'advantage'));
  expect(await player.send(request)).toMatchObject({ reason: 'access' });
  expect(await tv.send(request)).toMatchObject({ reason: 'access' });
  const { id } = ack(await player.send({ type: 'join', name: 'Кира', code, speed: 30, color: colors[0] }));
  const fake = { ...request, roll: { ...digital('d20'), total: 20 } };
  expect(await player.send(fake)).toMatchObject({ reason: 'invalid' });
  const forgedAuthor = { ...request, author: 'ГМ', authorId: gm.view.tokens[0]!.id };
  ack(await player.send(forgedAuthor));
  const result = player.view.rolls![0]!;
  if (result.kind !== 'digital') throw Error('Expected digital roll');
  const faces = result.groups[0]!.values;
  expect(faces).toHaveLength(2);
  expect(faces.every(n => Number.isInteger(n) && n >= 1 && n <= 20)).toBe(true);
  expect(result).toMatchObject({ author: 'Кира', authorId: id, total: Math.max(...faces) + 5 });
  expect(gm.view.rolls).toEqual([result]);
  expect(tv.view.rolls).toEqual([result]);
  ack(await gm.send(open({ kind: 'physical', total: 0 })));
  expect(tv.view.rolls).toMatchObject([{ author: 'ГМ', total: 0, kind: 'physical' }]);
  expect(player.view.rolls).toHaveLength(2);
});

// PHB RU, с. 7 и 173. Игрок называет кости, и итог обязан на них выпасть. ГМ вписывает любое число.
it('takes a total from a player only together with the dice that can give it', async () => {
  const { player, gm, code } = await setup();
  ack(await player.send({ type: 'join', name: 'Кира', code, speed: 30, color: colors[0] }));
  const own = (total: number, formula?: string, mode?: RollMode) => player.send(open({ kind: 'physical', total, formula, mode }));
  for (const answer of [await own(12), await own(12, '1d20'), await own(12, '12', 'normal'), await own(12, '2d6', 'advantage')]) {
    expect(answer).toEqual({ type: 'reject', reason: 'invalid' });
  }
  for (const [formula, mode, min, max] of [['1d20+5', 'normal', 6, 25], ['1d20+5', 'advantage', 6, 25], ['1к20+1к4−2', 'normal', 0, 22], ['2d6-1d4', 'normal', -2, 11]] as const) {
    for (const total of [min - 1, max + 1, 999]) expect(await own(total, formula, mode)).toEqual({ type: 'reject', reason: 'roll', bad: { min, max } });
    for (const total of [min, max]) ack(await own(total, formula, mode));
  }
  expect(gm.view.rolls).toHaveLength(8);
  expect(gm.view.rolls![0]).toMatchObject({ kind: 'physical', total: 11, formula: '2d6-1d4' });
  ack(await gm.send(open({ kind: 'physical', total: 999 })));
});

it('keeps each private feed off the wire for all other seats, including at capacity and after reconnect', async () => {
  const path = database();
  const { app, player, gm, tv, code } = await setup(path);
  const other = await connect(app);
  const alice = ack(await player.send({ type: 'join', name: 'Алиса', code, speed: 30, color: colors[0] }));
  const bob = ack(await other.send({ type: 'join', name: 'Боря', code, speed: 30, color: colors[1] }));
  for (let total = 0; total < 15; total++) ack(await gm.send(open({ kind: 'physical', total })));
  ack(await other.send(secret(6789)));
  const counts = [other.traffic.length, tv.traffic.length];
  for (let total = 8120; total < 8130; total++) ack(await player.send(secret(total)));
  const playerCount = player.traffic.length;
  ack(await gm.send({ ...secret(0), roll: digital('1d789+222') }));
  expect(player.traffic).toHaveLength(playerCount);
  expect([other.traffic.length, tv.traffic.length]).toEqual(counts);
  expect(gm.view.rolls?.[0]).toMatchObject({ author: 'ГМ', formula: '1d789+222' });
  expect(gm.view.rolls?.[1]).toMatchObject({ authorId: alice.id, total: 8129 });
  expect(gm.view.preview?.rolls).toEqual(tv.view.rolls);
  expect(player.view.rolls?.filter(r => r.visibility === 'gm')).toHaveLength(6);
  expect(player.view.rolls?.filter(r => r.visibility === 'public')).toHaveLength(12);
  await app.close();

  const resumed = await setup(path);
  const rejoined = await connect(resumed.app);
  ack(await resumed.player.send({ type: 'login', key: alice.key! }));
  ack(await rejoined.send({ type: 'login', key: bob.key! }));
  expect(resumed.gm.view.rolls).toEqual(gm.view.rolls);
  expect(resumed.player.view.rolls).toEqual(player.view.rolls);
  expect(rejoined.view.rolls?.[0]).toMatchObject({ authorId: bob.id, total: 6789 });
  // The dice token alone can occur in a UUID. Check the complete private
  // formula in any field as well as the physical totals in the roll feed.
  expect(JSON.stringify([other.traffic, rejoined.traffic, tv.traffic, resumed.tv.traffic]))
    .not.toMatch(/1d789\+222|"total":812\d/);
  expect(JSON.stringify([player.traffic, resumed.player.traffic, tv.traffic, resumed.tv.traffic]))
    .not.toMatch(/1d789\+222|"total":6789/);
});

it('keeps the server order of public and private rolls sharing a millisecond across restart', async () => {
  const path = database();
  const { app, gm, player, code, tv } = await setup(path);
  const peer = await connect(app);
  const a = ack(await player.send({ type: 'join', name: 'Лада', code, speed: 30, color: colors[0] }));
  const b = ack(await peer.send({ type: 'join', name: 'Ивар', code, speed: 30, color: colors[1] }));
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
  try {
    ack(await gm.send(open({ kind: 'physical', total: 10 })));
    ack(await player.send(secret(21)));
    ack(await gm.send(open({ kind: 'physical', total: 12 })));
    const screens = [tv.traffic.length, player.traffic.length];
    ack(await peer.send(secret(30)));
    ack(await gm.send(secret(42)));
    expect([tv.traffic.length, player.traffic.length]).toEqual(screens);
    ack(await player.send(secret(23)));
    expect(new Set(gm.view.rolls!.map(r => r.at)).size).toBe(1);
  } finally {
    clock.mockRestore();
  }
  const totals = (view: View) => view.rolls?.map(r => r.total);
  expect(totals(gm.view)).toEqual([23, 42, 30, 12, 21, 10]);
  expect(totals(player.view)).toEqual([23, 12, 21, 10]);
  expect(totals(peer.view)).toEqual([30, 12, 10]);
  expect(totals(tv.view)).toEqual([12]);
  await app.close();
  const restored = await setup(path);
  const second = await connect(restored.app);
  ack(await restored.player.send({ type: 'login', key: a.key! }));
  ack(await second.send({ type: 'login', key: b.key! }));
  expect(restored.player.view.rolls).toEqual(player.view.rolls);
  expect(second.view.rolls).toEqual(peer.view.rolls);
  expect(restored.gm.view.rolls).toEqual(gm.view.rolls);
  expect(restored.tv.view.rolls).toBeUndefined();
});

it('does not reorder an older private roll if an unseen public roll evicts a witnessed one', () => {
  const feed = new PlayerRolls();
  const openRoll: Roll = { kind: 'physical', visibility: 'public', id: 'open', author: 'ГМ', at: 123, total: 3 };
  const own: Roll = { ...openRoll, visibility: 'gm', id: 'own', authorId: 'me', author: 'Лада', total: 4 };
  const hidden: Roll = { ...openRoll, id: 'unseen', targetId: 'secret', total: 5 };
  const view = (): View => ({ map: null, turn: null, self: 'me',
    tokens: [{ id: 'me', name: 'Лада', x: 0, y: 0, kind: 'hero', color: colors[0], portrait: null }] });
  const before = view(), after = view();
  feed.project(before, [openRoll, own]);
  expect(before.rolls).toEqual([openRoll, own]);
  feed.project(after, [hidden, own], hidden);
  expect(after).toEqual(before);
});

it('prevents public GM rolls during staging and never publishes secret rolls on reveal', async () => {
  const { gm, tv, player, code } = await setup();
  ack(await player.send({ type: 'join', name: 'Кира', code, speed: 30, color: colors[0] }));
  const request = open(digital('d20+5'));
  const scene = ack(await gm.send({ type: 'createScene', name: 'Лес', music: null })).id!;
  expect(await gm.send(request)).toMatchObject({ reason: 'sceneChanged' });
  ack(await gm.send(secret(9845)));
  ack(await gm.send({ type: 'curtain', closed: true }));
  ack(await gm.send({ type: 'showScene', id: scene }));
  expect(await player.send(secret(7))).toMatchObject({ reason: 'paused' });
  expect(await gm.send(request)).toMatchObject({ reason: 'paused' });
  ack(await gm.send(secret(9846)));
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(tv.view.rolls).toBeUndefined();
  expect(player.view.rolls).toBeUndefined();
  expect(gm.view.preview?.rolls).toBeUndefined();
  expect(JSON.stringify([player.traffic, tv.traffic])).not.toMatch(/"total":984[56]/);
});
