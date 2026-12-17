import { expect, it } from 'vitest';
import { actRequest } from '@vtt/shared/table/abilities.ts';
import { colors, type Area, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { abilityTarget, wireRequest, type AbilityChoice } from './ability-target.ts';

const actor: Token = {
  id: crypto.randomUUID(), name: 'Мира', kind: 'hero', portrait: null, x: 2, y: 4, color: colors[0],
};
const ally: Token = { ...actor, id: crypto.randomUUID(), name: 'Ивар', x: 4 };
const hidden: Token = { ...ally, id: crypto.randomUUID(), name: 'Тень', x: 3, hidden: true, kind: 'mob' };
const view: View = { self: actor.id, turn: actor.id, tokens: [actor, ally, hidden], map: null, blank: true };
const area: Area = { origin: { x: 2, y: 4 }, kind: 'cone', angle: 0, size: 15, width: 5 };
const breath: AbilityChoice = {
  card: {
    id: 'trait:breath#0', key: 'trait:breath', name: 'Дыхание', summary: '', desc: [], source: 'Раса',
    economy: 'action', stats: [], level: 1,
  },
  spec: { range: 'self', aoe: { type: 'cone', size: 15 }, harmful: true },
};

it('keeps the map picker local while retaining the original cost and slot', () => {
  const cards = [{ id: breath.card.id, slot: 2 }];
  const request = wireRequest({ kind: 'abilities', cards, pick: true });
  expect(request).toEqual({ kind: 'abilities', cards });
  expect(actRequest.safeParse(request).success).toBe(true);
});

it('never submits empty, duplicate, mixed, hidden, paused or stale selections', () => {
  for (const targets of [[], [ally.id, ally.id], [hidden.id], [ally.id, hidden.id]]) {
    expect(abilityTarget(view, actor, breath, { targets }).aim).toBeUndefined();
  }
  expect(abilityTarget(view, actor, breath, { area, targets: [ally.id] }).aim).toBeUndefined();
  expect(abilityTarget({ ...view, paused: true }, actor, breath, { targets: [ally.id] }).aim).toBeUndefined();
  const lost = { ...view, tokens: [actor] };
  expect(abilityTarget(lost, actor, breath, { targets: [ally.id] }).aim).toBeUndefined();
});

it('sends only the area, checks the origin against walls and leaves special ranges to the GM', () => {
  const state = abilityTarget(view, actor, breath, { area, targets: [] });
  expect(state.aim).toEqual({ label: breath.card.name, targets: [], area, range: 'self' });
  expect(state.distant).toBe(false);
  const blocked: View = { ...view, terrain: { walls: [
    { kind: 'door', closed: true, from: { x: 3, y: 3 }, to: { x: 3, y: 5 } },
  ] } };
  const beyond = { ...area, origin: { x: 4, y: 4 } };
  expect(abilityTarget(blocked, actor, breath, { area: beyond, targets: [] }).aim).toBeUndefined();
  const target = abilityTarget(view, actor, { ...breath, spec: { range: 5, harmful: false } }, { targets: [ally.id] });
  expect(target.distant).toBe(true);
  expect(target.aim).toEqual({ label: breath.card.name, targets: [ally.id], range: 5 });
});
