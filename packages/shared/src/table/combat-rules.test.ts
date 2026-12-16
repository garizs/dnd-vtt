import { expect, it } from 'vitest';
import { actionChange, applyAction } from './actions.ts';
import { initiativeInput, initiativeResult } from './collection.ts';
import { applyGroup, groupCommand } from './groups.ts';
import { effectiveSpeed } from './movement-speed.ts';
import { deathSaves } from './profile.ts';
import { colors, type Token } from './protocol.ts';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

function piece(n: number): Token {
  return {
    id: id(n), name: 'Дозорный', kind: 'mob', color: colors[0], portrait: null,
    x: 1, y: 1, movement: { speed: 30, spent: 0 },
  };
}

// PHB 2014 pp. 189–190, 290–292. Losing movement and losing actions are distinct.
it.each([
  ['grappled', false], ['restrained', false], ['paralyzed', true],
  ['petrified', true], ['stunned', true], ['unconscious', true],
] as const)('checks movement and each action independently while %s', (condition, blocked) => {
  const actor: Token = { ...piece(1), kind: 'hero' };
  actor.movement!.conditions = { [condition]: true };
  expect(effectiveSpeed(actor)).toBe(0);
  for (const kind of ['action', 'bonus', 'reaction'] as const) {
    const turn = kind === 'reaction' ? id(2) : actor.id;
    expect(applyAction(actor, turn, false, { kind })).toBe(blocked ? 'access' : undefined);
  }
  if (blocked) expect(actor.actions).toBeUndefined();
  else expect(actor.actions).toMatchObject({ action: 'used', bonus: true, reaction: true });
});

// PHB 2014 p. 197. Keep old records of the third success readable.
it('allows up to three death save marks but never both terminal outcomes', () => {
  for (const record of [{ ok: 3, fail: 2 }, { ok: 2, fail: 3 }, { ok: 0, fail: 0, stable: true }]) {
    expect(deathSaves.parse(record)).toEqual(record);
  }
  for (const record of [
    { ok: 3, fail: 3 }, { ok: 0, fail: 3, stable: true }, { ok: -1, fail: 0 },
    { ok: 4, fail: 0 }, { ok: 0, fail: 4 }, { ok: 0, fail: 1.5 },
  ]) expect(deathSaves.safeParse(record).success).toBe(false);
});

// PHB 2014 pp. 173, 189. Neither a natural 1 nor a natural 20 replaces the total.
it.each([
  ['normal', [1], -2], ['advantage', [1, 20], 17], ['disadvantage', [20, 1], -2],
] as const)('validates %s initiative against the original faces and one modifier', (mode, faces, total) => {
  const row = { id: id(1), kind: 'digital', bonus: -3, mode, faces, total };
  expect(initiativeResult.parse(row)).toEqual(row);
  expect(initiativeResult.safeParse({ ...row, total: total + 1 }).success).toBe(false);
  for (const invalid of mode === 'normal' ? [[0], [21], [1, 1]] : [[1], [0, 20], [1, 21], [1, 1, 1]]) {
    const kept = mode === 'disadvantage' ? Math.min(...invalid) : Math.max(...invalid);
    expect(initiativeResult.safeParse({ ...row, faces: invalid, total: kept - 3 }).success).toBe(false);
  }
});

it('keeps a manually entered initiative total separate from generated rolls', () => {
  for (const total of [-999, 0, 999]) {
    const input = initiativeInput.parse({ kind: 'physical', total });
    const record = { ...input, id: id(1) };
    expect(initiativeResult.parse(record)).toEqual(record);
    expect(initiativeResult.safeParse({ ...record, faces: [20] }).success).toBe(false);
  }
  for (const total of [-1000, 1000, 0.5]) {
    expect(initiativeInput.safeParse({ kind: 'physical', total }).success).toBe(false);
  }
});

// Table convention (§6). Revealing a group is one operation across both layers.
it('reveals a fourth tiny creature but rejects a fifth without revealing part of the group', () => {
  const tokens = Array.from({ length: 5 }, (_, n) => ({
    ...piece(n), hidden: n >= 3, figure: { size: 'tiny', side: 'enemy', facing: 0 } as const,
  }));
  const reveal = groupCommand.parse({
    type: 'group', previous: null, expected: [], name: 'Дозор', members: [id(3)], hidden: false,
  });
  const result = applyGroup(tokens, reveal);
  expect(result).toMatchObject([...tokens.slice(0, 3), { hidden: false, group: 'Дозор' }, { hidden: true }]);
  expect(applyGroup(tokens, { ...reveal, members: [id(3), id(4)] })).toBe('occupied');
  expect(tokens.filter(t => !t.hidden)).toHaveLength(3);
});

it('bounds manual movement and group edits independently of creature statistics', () => {
  for (const spent of [0, 9999, -1, 10_000]) {
    expect(actionChange.safeParse({ kind: 'movement', spent }).success).toBe(spent >= 0 && spent <= 9999);
  }
  const members = Array.from({ length: 40_000 }, (_, n) => id(n));
  const edit = { type: 'group', previous: null, expected: [], name: 'А'.repeat(48), members };
  expect(groupCommand.safeParse(edit).success).toBe(true);
  expect(groupCommand.safeParse({ ...edit, members: [...members, id(40_000)] }).success).toBe(false);
});
