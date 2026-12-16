import { expect, it } from 'vitest';
import { actionChange, actionsOf, applyAction, beginTurn, canStandUp, movementBudget } from './actions.ts';
import { planMove, riskyDestinations, type RouteOptions } from './movement.ts';
import {
  canUseMode, effectiveSpeed, modeOf, movementMode, movementRate, movementState, spendMovement, spentByMode,
  type MovementMode, type MovementState,
} from './movement-speed.ts';
import { colors, type Token } from './protocol.ts';

const cell = (x: number, y = 0) => ({ x, y });
const actor = (movement: Partial<MovementState> = {}): Token => ({
  id: 'a', name: 'Лия', kind: 'hero', ...cell(0), color: colors[0], portrait: null,
  movement: { speed: 30, spent: 0, ...movement },
});
const mode = (token: Token, mode: MovementMode) => applyAction(token, token.id, false, { kind: 'mode', mode });

// PHB 2014 pp. 182, 190–192. Two difficult squares (5 ft each) have
// additive costs for crawling and moving without a special speed.
it.each(['climb', 'swim'] as const)('charges each %s penalty once and uses the native speed when present', kind => {
  const token = actor();
  expect(mode(token, kind)).toBeUndefined();
  const row = { cols: 3, rows: 1 };
  const plan = (difficult?: string) =>
    planMove([token], token, token.id, cell(2), false, row, undefined, { ground: { difficult } });
  expect(plan()).toMatchObject({ budget: 30, path: { cost: 20 } });
  expect(plan('6').path?.cost).toBe(30);
  applyAction(token, token.id, false, { kind: 'prone' });
  expect(movementRate(token)).toBe(3);
  expect(plan('6')).toMatchObject({ reason: 'range', path: { cost: 40 } });
  expect(plan('6').reachable.has('C1')).toBe(false);
  token.movement!.speeds = { [kind]: 35 };
  expect(plan('6')).toMatchObject({ budget: 35, path: { cost: 30 } });
  expect(plan('6').reachable.get('C1')?.cost).toBe(30);
  applyAction(token, token.id, true, { kind: 'upright' });
  expect(plan('6').path?.cost).toBe(20);
  expect(plan().path?.cost).toBe(10);
});

// PHB 2014 pp. 190–192. The second diagonal still costs 10 ft after
// switching speeds (DMG 2014 pp. 251–252), including in a restored turn.
it('uses a shared budget and parity when switching between all five speeds', () => {
  const token = actor({ spent: 5, odd: true, speeds: { fly: 60, climb: 20, swim: 40, burrow: 10 } });
  const route = (mode?: MovementMode) =>
    planMove([token], token, token.id, cell(1, 1), false, undefined, undefined, { mode, alternating: true });
  expect(spentByMode(token)).toEqual({ walk: 5 });
  expect(route('fly')).toMatchObject({ budget: 60, remaining: 55, path: { cost: 10 } });
  expect(modeOf(token)).toBe('walk');
  expect(mode(token, 'fly')).toBeUndefined();
  spendMovement(token, route().path!.cost);
  delete token.movement!.odd;
  expect(mode(token, 'climb')).toBeUndefined();
  expect(route()).toMatchObject({ budget: 20, remaining: 5, path: { cost: 5 } });
  spendMovement(token, 5);
  expect(mode(token, 'burrow')).toBeUndefined();
  expect(route()).toMatchObject({ budget: 10, remaining: 0, reason: 'range' });
  expect(mode(token, 'swim')).toBeUndefined();
  expect(route().remaining).toBe(20);
  spendMovement(token, 10);
  expect(mode(token, 'walk')).toBeUndefined();
  expect(route().remaining).toBe(0);
  expect(route('fly').remaining).toBe(30);
  expect(spentByMode(token)).toEqual({ walk: 5, fly: 10, climb: 5, swim: 10 });
  expect(movementState.parse(token.movement)).toEqual(token.movement);
  expect(actionsOf(token)).toMatchObject({ action: null, revision: 5 });
  beginTurn(token);
  expect(spentByMode(token)).toEqual({});
  expect(route().remaining).toBe(30);
});

// PHB 2014 pp. 7, 72, 190–192, 291. Dash tracks the modified speed.
// Standing uses half speed, even if Action Surge granted a second Dash.
it('updates each Dash after exhaustion or a mode change and charges standing at the current speed', () => {
  const token = actor({ spent: 5, speeds: { fly: 50 } });
  token.turnActs = { extraActions: 1 };
  for (const budget of [60, 90]) {
    expect(applyAction(token, token.id, false, { kind: 'dash' })).toBeUndefined();
    expect(movementBudget(token)).toBe(budget);
  }
  expect(mode(token, 'fly')).toBeUndefined();
  expect(movementBudget(token)).toBe(150);
  token.movement!.conditions = { exhaustion: 2 };
  expect(movementBudget(token)).toBe(75);
  expect(movementBudget(token, 'walk')).toBe(45);
  applyAction(token, token.id, false, { kind: 'prone' });
  expect(applyAction(token, token.id, false, { kind: 'stand' })).toBeUndefined();
  expect(spentByMode(token)).toEqual({ walk: 5, fly: 12 });
  expect(planMove([token], token, token.id).remaining).toBe(58);
  beginTurn(token);
  expect(modeOf(token)).toBe('fly');
  expect(movementBudget(token)).toBe(25);
  expect(token.movement!.spent).toBe(0);
});

// PHB 2014 pp. 7, 195, 290–292. One level below the threshold is
// significant for both exhaustion and dragging a smaller creature.
it('stacks dragging and exhaustion and exempts a target two sizes smaller', () => {
  const token = actor({ speeds: { swim: 55 } });
  for (const [exhaustion, speed] of [30, 30, 15, 15, 15, 0, 0].entries()) {
    token.movement!.conditions = { exhaustion, dragging: 'tiny' };
    expect(effectiveSpeed(token)).toBe(speed);
    token.movement!.conditions.dragging = 'small';
    expect(effectiveSpeed(token)).toBe(Math.floor(speed / 2));
  }
  token.movement!.conditions = { exhaustion: 2, dragging: 'huge' };
  expect(effectiveSpeed(token, 'swim')).toBe(13);
  token.figure = { size: 'huge', side: 'party', facing: 0 };
  token.movement!.conditions.dragging = 'medium';
  expect(effectiveSpeed(token, 'swim')).toBe(27);
});

// PHB 2014 pp. 190–192, 290–292. A zero speed cannot pay for standing.
it.each(['grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified'] as const)(
  'prevents movement and standing while %s without refunding the turn', condition => {
    const token = actor({ spent: 10, mode: 'fly', speeds: { fly: 60, climb: 40, burrow: 20 } });
    applyAction(token, token.id, false, { kind: 'dash' });
    applyAction(token, token.id, false, { kind: 'prone' });
    token.movement!.conditions = { [condition]: true };
    for (const kind of movementMode.options) expect(movementBudget(token, kind)).toBe(0);
    expect(canStandUp(token)).toBe(false);
    expect(applyAction(token, token.id, false, { kind: 'stand' })).toBe('range');
    const plan = planMove([token], token, token.id, cell(1));
    expect(plan.reason).toBe('range');
    expect(plan.reachable.size).toBe(0);
    delete token.movement!.conditions;
    expect(planMove([token], token, token.id).remaining).toBe(110);
    expect(canStandUp(token)).toBe(true);
  },
);

it('allows choosing a speed during exploration but reserves changes to speeds and conditions for the GM', () => {
  const token = actor();
  const change = {
    kind: 'conditions', conditions: { restrained: true }, fearSource: '44e62925-f21f-4d40-b418-af8f73372e07',
    speeds: { fly: 60, swim: 15 },
  } as const;
  const before = structuredClone(token);
  expect(applyAction(token, null, false, change)).toBe('access');
  expect(applyAction(token, 'other', false, { kind: 'mode', mode: 'swim' })).toBe('access');
  expect(mode(token, 'fly')).toBe('access');
  expect(mode(token, 'burrow')).toBe('access');
  expect(token).toEqual(before);
  expect(applyAction(token, null, true, change)).toBeUndefined();
  expect(token.fearSource).toBe(change.fearSource);
  expect(applyAction(token, null, false, { kind: 'mode', mode: 'fly' })).toBeUndefined();
  expect(effectiveSpeed(token)).toBe(0);
  const clear = { kind: 'conditions', conditions: {}, fearSource: null } as const;
  expect(applyAction(token, 'other', true, clear)).toBeUndefined();
  expect(effectiveSpeed(token)).toBe(60);
  expect(token.fearSource).toBeUndefined();
  expect(applyAction(token, null, true, { ...clear, speeds: {} })).toBeUndefined();
  expect(modeOf(token)).toBe('walk');
  expect(canUseMode(token, 'fly')).toBe(false);
});

// PHB 2014 pp. 190–192, 195. An exit can become reachable when the
// actor switches to a faster mode. Use the creature's existing stat block.
it('uses monster speeds for the same route, reach warnings and overlay', () => {
  const token: Token = {
    ...actor({ spent: 30 }), kind: 'mob', x: 1,
    stats: { ac: 15, note: '', creature: {
      size: 'medium', type: 'Зверь', initiative: 2, darkvision: 0, speeds: { burrow: 35 }, attacks: [],
    } },
  };
  const opponent = { ...actor(), id: 'other' };
  const tokens = [token, opponent];
  const route = () => planMove(tokens, token, token.id, cell(2));
  expect(route().reason).toBe('range');
  expect(mode(token, 'burrow')).toBeUndefined();
  expect(route().exits.map(e => e.id)).toEqual([opponent.id]);
  expect(riskyDestinations(tokens, token, route())).toContain('C1');
});

// PHB 2014 p. 290. The destination is further from the source, but
// reaching it by way of D1 would require a forbidden step back towards A1.
it('checks every step between waypoints and filters both the preview and the overlay', () => {
  const token = { ...actor(), x: 1 };
  const allowStep: RouteOptions['allowStep'] = (from, to) => to.x >= from.x;
  const route = (options: RouteOptions) =>
    planMove([token], token, token.id, cell(2), false, { cols: 4, rows: 1 }, undefined, { allowStep, ...options });
  expect(route({}).path?.cost).toBe(5);
  const waypoints = [cell(3)];
  const blocked = route({ waypoints });
  expect(blocked.reason).toBe('blocked');
  expect(blocked.paths.has('C1')).toBe(false);
  expect(blocked.reachable.has('C1')).toBe(false);
  expect(route({ waypoints, strictness: 'off' }).path?.cost).toBe(15);
});

it('keeps corrections, turn resets and the saved breakdown consistent with the total', () => {
  const token = actor({ spent: 5, odd: true, mode: 'swim' });
  const correct = (spent: number) => applyAction(token, token.id, true, { kind: 'movement', spent });
  spendMovement(token, 10);
  expect(correct(20)).toBeUndefined();
  expect(spentByMode(token)).toEqual({ walk: 5, swim: 15 });
  expect(correct(10)).toBeUndefined();
  expect(spentByMode(token)).toEqual({ walk: 5, swim: 5 });
  expect(token.movement!.odd).toBe(true);
  expect(movementState.safeParse(token.movement).success).toBe(true);
  expect(correct(3)).toBeUndefined();
  expect(spentByMode(token)).toEqual({ walk: 3 });
  expect(token.movement!.odd).toBe(true);
  expect(correct(2)).toBeUndefined();
  expect(spentByMode(token)).toEqual({ walk: 2 });
  expect(correct(0)).toBeUndefined();
  expect(token.movement).toEqual({ speed: 30, spent: 0, mode: 'swim' });
});

it('accepts old movement records and rejects malformed changes and inconsistent saved totals', () => {
  const original = { speed: 30, spent: 10, odd: true };
  expect(movementState.parse(original)).toEqual(original);
  for (const extra of [
    { mode: 'teleport' }, { speeds: { fly: -1 } }, { conditions: { exhaustion: 7 } },
    { conditions: { dragging: 'giant' } }, { conditions: { prone: true } },
    { byMode: { walk: 5 } }, { byMode: { walk: 15, fly: -5 } },
  ]) expect(movementState.safeParse({ ...original, ...extra }).success).toBe(false);
  expect(actionChange.safeParse({ kind: 'mode', mode: 'fly', speeds: { fly: 60 } }).success).toBe(false);
  expect(actionChange.safeParse({ kind: 'conditions', conditions: {}, fearSource: 'fake' }).success).toBe(false);
});

// PHB 2014 pp. 190, 192 / SRD 5.1 pp. 91, 256. A creature with a
// walking speed of zero can still fly. Switching modes cannot refund a step.
it('keeps a native 30 ft flight budget when walking speed is zero', () => {
  const token: Token = {
    ...actor({ speed: 0 }), kind: 'mob',
    stats: { ac: 12, note: '', creature: {
      size: 'medium', type: 'Зверь', initiative: 2, darkvision: 0, speeds: { fly: 30 }, attacks: [],
    } },
  };
  const route = () => planMove([token], token, token.id, cell(6), false, { cols: 8, rows: 1 });
  expect(route().reachable.size).toBe(0);
  expect(mode(token, 'fly')).toBeUndefined();
  expect(route().reachable.size).toBe(6);
  expect(route().reachable.get('G1')?.cost).toBe(30);
  spendMovement(token, 5);
  token.x = 1;
  expect(mode(token, 'walk')).toBeUndefined();
  expect(route()).toMatchObject({ reason: 'range', remaining: 0 });
  expect(mode(token, 'fly')).toBeUndefined();
  expect(route().remaining).toBe(25);
  expect(route().reachable.get('G1')?.cost).toBe(25);
  expect(route().reachable.has('H1')).toBe(false);
  expect(spentByMode(token)).toEqual({ fly: 5 });
});
