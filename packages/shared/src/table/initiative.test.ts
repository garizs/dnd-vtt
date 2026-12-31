import { describe, expect, it } from 'vitest';
import {
  advanceInitiative, editInitiative, insertByScore, reconcileInitiative, sortInitiative, startInitiative, type Initiative, type Tie,
} from './initiative.ts';

const state = (): Initiative => ({ order: ['a', 'b', 'c'], round: 4, scores: { a: 12, b: 20, c: -1 } });
const even = (): Tie => ({ dex: 10, hero: false });

describe('starting and advancing initiative', () => {
  it('rotates the input order so the chosen participant opens round one', () => {
    const ids = ['a', 'b', 'c'];
    expect(startInitiative(ids, 'b')).toEqual({ order: ['b', 'c', 'a'], round: 1, scores: {} });
    expect(ids).toEqual(['a', 'b', 'c']);
    expect(startInitiative(['a'], 'a')).toEqual({ order: ['a'], round: 1, scores: {} });
  });

  it('rejects an absent opener, an empty order and duplicate ids', () => {
    expect(() => startInitiative([], 'a')).toThrow(RangeError);
    expect(() => startInitiative(['a'], 'b')).toThrow(RangeError);
    expect(() => startInitiative(['a', 'a'], 'a')).toThrow(RangeError);
  });

  it('counts a new round only when crossing the end, including a sole participant', () => {
    expect(advanceInitiative(state(), 'a')).toEqual({ initiative: state(), turn: 'b' });
    expect(advanceInitiative(state(), 'c')).toEqual({ initiative: { ...state(), round: 5 }, turn: 'a' });
    expect(advanceInitiative(startInitiative(['a'], 'a'), 'a'))
      .toEqual({ initiative: { order: ['a'], round: 2, scores: {} }, turn: 'a' });
    expect(() => advanceInitiative(state(), 'missing')).toThrow(RangeError);
  });
});

describe('reconciling the participants on the map', () => {
  it('preserves the current turn and manual order while appending newcomers once', () => {
    expect(reconcileInitiative(state(), 'b', ['c', 'b', 'a', 'd', 'd'])).toEqual({
      initiative: { ...state(), order: ['a', 'b', 'c', 'd'] }, turn: 'b',
    });
  });

  it('removes departed participants and their scores without disturbing the active turn', () => {
    expect(reconcileInitiative(state(), 'b', ['b', 'c'])).toEqual({
      initiative: { order: ['b', 'c'], round: 4, scores: { b: 20, c: -1 } }, turn: 'b',
    });
  });

  it('passes a vanished active turn to the next remaining participant', () => {
    expect(reconcileInitiative(state(), 'a', ['c'])).toEqual({
      initiative: { order: ['c'], round: 4, scores: { c: -1 } }, turn: 'c',
    });
    expect(reconcileInitiative(state(), 'c', ['a', 'b'])).toEqual({
      initiative: { order: ['a', 'b'], round: 5, scores: { a: 12, b: 20 } }, turn: 'a',
    });
  });

  it('lets additions at the end act before the round wraps', () => {
    expect(reconcileInitiative(state(), 'c', ['a', 'd'])).toEqual({
      initiative: { order: ['a', 'd'], round: 4, scores: { a: 12 } }, turn: 'd',
    });
    expect(reconcileInitiative(state(), 'c', ['d'])).toEqual({
      initiative: { order: ['d'], round: 4, scores: {} }, turn: 'd',
    });
  });

  it('ends initiative if nobody is left, including the sole participant', () => {
    expect(reconcileInitiative(state(), 'b', [])).toEqual({ initiative: null, turn: null });
    expect(reconcileInitiative(startInitiative(['a'], 'a'), 'a', []))
      .toEqual({ initiative: null, turn: null });
  });

  it('recovers a stale active id without inventing a round transition', () => {
    expect(reconcileInitiative(state(), 'missing', ['a', 'c'])).toEqual({
      initiative: { order: ['a', 'c'], round: 4, scores: { a: 12, c: -1 } }, turn: 'a',
    });
  });
});

describe('skipping defeated participants', () => {
  it('keeps skipped participants and scores while advancing to a living participant', () => {
    expect(advanceInitiative(state(), 'a', new Set(['b']))).toEqual({ initiative: state(), turn: 'c' });
    expect(advanceInitiative(state(), 'a', new Set(['c']))).toEqual({ initiative: state(), turn: 'b' });
    expect(advanceInitiative(state(), 'a', new Set(['missing']))).toEqual({ initiative: state(), turn: 'b' });
  });

  it('counts the round boundary even when the first or last positions are skipped', () => {
    expect(advanceInitiative(state(), 'b', new Set(['c']))).toEqual({
      initiative: { ...state(), round: 5 }, turn: 'a',
    });
    expect(advanceInitiative(state(), 'c', new Set(['a']))).toEqual({
      initiative: { ...state(), round: 5 }, turn: 'b',
    });
    expect(advanceInitiative(state(), 'b', new Set(['a', 'c']))).toEqual({
      initiative: { ...state(), round: 5 }, turn: 'b',
    });
  });

  it('ends initiative when every participant is skipped', () => {
    expect(advanceInitiative(state(), 'a', new Set(['a', 'b', 'c'])))
      .toEqual({ initiative: null, turn: null });
    expect(reconcileInitiative(state(), 'a', ['a', 'b', 'c'], new Set(['a', 'b', 'c'])))
      .toEqual({ initiative: null, turn: null });
    expect(advanceInitiative(startInitiative(['a'], 'a'), 'a', new Set(['a'])))
      .toEqual({ initiative: null, turn: null });
  });

  it('passes a newly defeated active turn forward without removing its position or score', () => {
    expect(reconcileInitiative(state(), 'a', ['a', 'b', 'c'], new Set(['a', 'b'])))
      .toEqual({ initiative: state(), turn: 'c' });
    expect(reconcileInitiative(state(), 'c', ['a', 'b', 'c'], new Set(['a', 'c'])))
      .toEqual({ initiative: { ...state(), round: 5 }, turn: 'b' });
  });

  it('restores eligibility in the original position without interrupting the active turn', () => {
    const defeated = reconcileInitiative(state(), 'a', ['a', 'b', 'c'], new Set(['b']));
    expect(defeated).toEqual({ initiative: state(), turn: 'a' });
    const restored = reconcileInitiative(defeated.initiative!, defeated.turn!, ['a', 'b', 'c'], new Set());
    expect(restored).toEqual({ initiative: state(), turn: 'a' });
    expect(advanceInitiative(restored.initiative!, restored.turn!, new Set()))
      .toEqual({ initiative: state(), turn: 'b' });
  });

  it('removes departed participants and their scores while retaining skipped ones', () => {
    expect(reconcileInitiative(state(), 'a', ['b', 'c'], new Set(['b']))).toEqual({
      initiative: { order: ['b', 'c'], round: 4, scores: { b: 20, c: -1 } }, turn: 'c',
    });
    expect(reconcileInitiative(state(), 'c', ['a', 'b'], new Set(['a']))).toEqual({
      initiative: { order: ['a', 'b'], round: 5, scores: { a: 12, b: 20 } }, turn: 'b',
    });
    expect(reconcileInitiative(state(), 'a', ['b'], new Set(['b'])))
      .toEqual({ initiative: null, turn: null });
  });

  it('appends reinforcements before wrapping and skips defeated reinforcements', () => {
    expect(reconcileInitiative(state(), 'c', ['a', 'b', 'c', 'd'], new Set(['c']))).toEqual({
      initiative: { ...state(), order: ['a', 'b', 'c', 'd'] }, turn: 'd',
    });
    expect(reconcileInitiative(state(), 'c', ['a', 'd'], new Set(['d']))).toEqual({
      initiative: { order: ['a', 'd'], round: 5, scores: { a: 12 } }, turn: 'a',
    });
    expect(reconcileInitiative(state(), 'c', ['d', 'e'], new Set(['d']))).toEqual({
      initiative: { order: ['d', 'e'], round: 4, scores: {} }, turn: 'e',
    });
  });

  it('recovers a stale active id at the first eligible position without a round transition', () => {
    expect(reconcileInitiative(state(), 'missing', ['a', 'b', 'c'], new Set(['a', 'b'])))
      .toEqual({ initiative: state(), turn: 'c' });
  });

  it('does not mutate the skip set or source initiative', () => {
    const original = state();
    Object.freeze(original.order);
    Object.freeze(original.scores);
    const skipped: ReadonlySet<string> = new Set(['b']);
    const advanced = advanceInitiative(original, 'a', skipped).initiative!;
    const reconciled = reconcileInitiative(original, 'b', ['a', 'b', 'c'], skipped).initiative!;
    for (const result of [advanced, reconciled]) {
      expect(result.order).not.toBe(original.order);
      expect(result.scores).not.toBe(original.scores);
    }
    expect([...skipped]).toEqual(['b']);
    expect(original).toEqual(state());
  });
});

describe('manual initiative editing and sorting', () => {
  it('accepts a manual permutation and partial scores without sorting or changing the round', () => {
    expect(editInitiative(state(), ['c', 'a', 'b'], { b: -999, a: 999 }))
      .toEqual({ order: ['c', 'a', 'b'], round: 4, scores: { a: 999, b: -999 } });
    expect(editInitiative(state(), ['a', 'b', 'c'], {})).toEqual({ ...state(), scores: {} });
  });

  it.each([
    ['a', 'b'], ['a', 'b', 'c', 'd'], ['a', 'a', 'c'], ['a', 'b', 'd'],
  ])('rejects a non-permutation %j', (...order) => {
    expect(editInitiative(state(), order, {})).toBeNull();
  });

  it.each([NaN, Infinity, -Infinity, 1.5, -1000, 1000])('rejects invalid score %s', score => {
    expect(editInitiative(state(), state().order, { a: score })).toBeNull();
  });

  it('rejects scores for participants outside the order', () => {
    expect(editInitiative(state(), state().order, { hidden: 20 })).toBeNull();
  });

  it('sorts descending with stable ties, zero and negative scores ahead of unscored ids', () => {
    expect(sortInitiative(['a', 'b', 'c', 'd', 'e', 'f'], { a: 0, c: 20, d: 20, f: -999 }, even))
      .toEqual(['c', 'd', 'a', 'f', 'b', 'e']);
    expect(sortInitiative(['c', 'a', 'b'], {}, even)).toEqual(['c', 'a', 'b']);
    expect(sortInitiative([], {}, even)).toEqual([]);
  });

  // PHB 2014 p. 189 leaves a tie to the table. This table compares Dexterity, then puts a hero first.
  it('settles a tie by Dexterity, then puts a hero before a mob, but never lets them outweigh the total', () => {
    const rows: Record<string, Tie> = {
      slow: { dex: 8, hero: true }, mob: { dex: 14, hero: false }, hero: { dex: 14, hero: true }, quick: { dex: 18, hero: false },
    };
    const order = Object.keys(rows), tie = (id: string) => rows[id]!;
    expect(sortInitiative(order, Object.fromEntries(order.map(id => [id, 14])), tie)).toEqual(['quick', 'hero', 'mob', 'slow']);
    expect(sortInitiative(order, { slow: 15, mob: 14, hero: 14, quick: 14 }, tie)).toEqual(['slow', 'quick', 'hero', 'mob']);
    // Without results there is nothing to compare.
    expect(sortInitiative(order, {}, tie)).toEqual(order);
  });

  it('inserts newcomers by their scores without moving anybody else', () => {
    // The GM has put a before b by hand.
    expect(insertByScore(state(), ['d', 'e'], { d: 5, e: 15 }, even))
      .toEqual({ order: ['e', 'a', 'b', 'd', 'c'], round: 4, scores: { a: 12, b: 20, c: -1, d: 5, e: 15 } });
    const equal = { order: ['a', 'b'], round: 2, scores: { a: 12, b: 12 } };
    expect(insertByScore(equal, ['d'], { d: 12 }, even).order).toEqual(['a', 'b', 'd']);
    expect(insertByScore(equal, ['d'], { d: 12 }, id => ({ dex: 10, hero: id === 'd' })).order).toEqual(['d', 'a', 'b']);
  });

  it('puts any score before a participant without one and takes a queued newcomer out first', () => {
    const waiting = { order: ['a', 'x', 'd'], round: 1, scores: { a: 12 } };
    expect(insertByScore(waiting, ['d'], { d: -5 }, even)).toEqual({ order: ['a', 'd', 'x'], round: 1, scores: { a: 12, d: -5 } });
    expect(waiting.order).toEqual(['a', 'x', 'd']);
  });

  it('handles ids that also name Object prototype properties as ordinary participants', () => {
    const order = ['toString', '__proto__', 'a'];
    const scores = Object.fromEntries([['__proto__', 10], ['a', 1]]);
    expect(sortInitiative(order, scores, even)).toEqual(['__proto__', 'a', 'toString']);
    expect(editInitiative({ order, round: 1, scores: {} }, order, scores)?.scores).toEqual(scores);
    expect(reconcileInitiative({ order, round: 1, scores }, 'a', ['__proto__']).initiative?.scores)
      .toEqual(Object.fromEntries([['__proto__', 10]]));
  });
});

it('never mutates or aliases input arrays and score records', () => {
  const original = state();
  Object.freeze(original.order);
  Object.freeze(original.scores);
  Object.freeze(original);
  const order = Object.freeze(['c', 'b', 'a']) as unknown as string[];
  const scores = Object.freeze({ a: 1 });
  const edited = editInitiative(original, order, scores)!;
  const advanced = advanceInitiative(original, 'a').initiative;
  const reconciled = reconcileInitiative(original, 'a', ['a', 'c']).initiative!;
  sortInitiative(order, scores, even);
  for (const result of [edited, advanced, reconciled]) {
    expect(result.order).not.toBe(original.order);
    expect(result.scores).not.toBe(original.scores);
  }
  edited.order.push('new');
  edited.scores.a = 2;
  advanced.order.push('new');
  advanced.scores.a = 2;
  reconciled.order.push('new');
  reconciled.scores.a = 2;
  expect(original).toEqual(state());
  expect(order).toEqual(['c', 'b', 'a']);
  expect(scores).toEqual({ a: 1 });
});
