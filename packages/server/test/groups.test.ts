import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { copyScene, currentScene, loadCampaign, syncRoster } from '../src/locations.ts';
import { applyGroup, groupCollision, groupCommand, mobGroups, type GroupCommand } from '@vtt/shared/table/groups.ts';
import { colors, type Token } from '@vtt/shared/table/protocol.ts';

function mob(x: number, hidden = false): Token {
  return {
    id: randomUUID(), kind: 'mob', name: 'Дозорный', portrait: null, color: colors[0],
    x, y: 3, hidden, movement: { speed: 30, spent: 10 },
  };
}
const a = mob(1), b = mob(2, true), c = mob(3);
const create: GroupCommand = {
  type: 'group', previous: null, expected: [], name: 'Дозор', members: [a.id, b.id],
};
const edit: GroupCommand = { ...create, previous: create.name, expected: create.members };
const remove: GroupCommand = { ...edit, name: null, members: [] };

function changed(tokens: Token[], cmd: GroupCommand) {
  const result = applyGroup(tokens, groupCommand.parse(cmd));
  if (typeof result === 'string') throw Error(result);
  return result;
}

describe('private encounter groups', () => {
  it('accepts valid changes only, trimming both names and checking roster shape', () => {
    expect(groupCommand.parse({ ...edit, name: '  Бойцы  ', previous: ' Дозор ' })).toEqual({ ...edit, name: 'Бойцы' });
    for (const invalid of [
      { name: '' }, { name: '   ' }, { name: 'а'.repeat(49) }, { name: 'Ночь\nДень' },
      { expected: [] }, { expected: [a.id, a.id] }, { members: ['x'] }, { members: [a.id, a.id] },
      { members: [] }, { previous: null }, { name: null }, { ...remove, hidden: true },
      { previous: null, expected: [], name: null, members: [] },
    ]) expect(groupCommand.safeParse({ ...edit, ...invalid }).success).toBe(false);
  });

  it('keeps individual visibility unless explicitly changed, including for removed members', () => {
    const tokens = [a, b, c];
    const original = structuredClone(tokens);
    const first = changed(tokens, create);
    expect(first).toEqual([{ ...a, group: 'Дозор' }, { ...b, group: 'Дозор' }, c]);
    const second = changed(first, {
      ...edit, expected: [b.id, a.id], members: [a.id, c.id], name: 'Засада', hidden: true,
    });
    expect(second).toEqual([{ ...a, group: 'Засада', hidden: true }, b, { ...c, group: 'Засада', hidden: true }]);
    expect(changed(first, remove)).toEqual(tokens);
    expect(tokens).toEqual(original);
  });

  it('rejects heroes, stale memberships, accidental transfers and a duplicate name', () => {
    const hero: Token = { ...c, kind: 'hero' };
    expect(applyGroup([a, b, hero], { ...create, members: [c.id] })).toBe('access');
    expect(applyGroup([a], create)).toBe('stale');
    const first = changed([a, b, c], create);
    expect(applyGroup(first.slice(1), remove)).toBe('stale');
    expect(applyGroup(first, { ...edit, expected: [a.id, c.id], hidden: false })).toBe('stale');
    expect(applyGroup(first, { ...create, name: 'Отряд' })).toBe('stale');
    expect(applyGroup(first, { ...create, members: [c.id], name: 'дозор' })).toBe('invalid');
    expect(mobGroups(changed(first, { ...edit, name: 'ДОЗОР' })).get('ДОЗОР')).toHaveLength(2);
  });

  it.each([true, false])('refuses the entire batch if one cell on hidden=%s is occupied', hidden => {
    const blocker = mob(hidden ? a.x : b.x, hidden);
    const tokens = changed([a, b, c, blocker], create);
    const original = structuredClone(tokens);
    expect(groupCollision(tokens, new Set(edit.members), hidden)).toMatchObject({ x: blocker.x, y: blocker.y });
    expect(applyGroup(tokens, { ...edit, members: [...edit.members, c.id], name: 'Засада', hidden })).toBe('occupied');
    expect(tokens).toEqual(original);
    const overlap = changed([a, { ...b, x: a.x }], create);
    expect(applyGroup(overlap, { ...edit, hidden })).toBe('occupied');
  });

  it('updates initiative once, preserving the active turn and movement when reinforcements arrive', () => {
    const scene = currentScene(loadCampaign());
    scene.tokens = changed(structuredClone([a, b, c]), { ...create, hidden: true });
    scene.turn = c.id;
    syncRoster(scene);
    expect(scene.initiative?.order).toEqual([c.id]);
    const revision = scene.revision;
    scene.tokens = changed(scene.tokens, { ...edit, hidden: false });
    syncRoster(scene);
    expect(scene.revision).toBe(revision + 1);
    expect(scene.initiative?.order).toEqual([c.id, a.id, b.id]);
    expect(scene.turn).toBe(c.id);
    expect(scene.tokens[2]!.movement!.spent).toBe(10);
    scene.turn = a.id;
    scene.tokens = changed(scene.tokens, { ...edit, hidden: true });
    syncRoster(scene);
    expect(scene.revision).toBe(revision + 2);
    expect(scene.initiative).toMatchObject({ order: [c.id], round: 2 });
    expect(scene.turn).toBe(c.id);
    expect(scene.tokens[2]!.movement!.spent).toBe(0);
  });

  it('retains the group across a scene copy but rejects commands with the original ids', () => {
    const campaign = loadCampaign();
    const source = currentScene(campaign);
    source.tokens = changed([a, b], { ...create, hidden: true });
    copyScene(campaign, source.id);
    const copy = currentScene(campaign, true);
    const members = mobGroups(copy.tokens).get('Дозор')!.map(t => t.id);
    expect(members).toHaveLength(2);
    expect(members.every(id => !edit.members.includes(id))).toBe(true);
    expect(applyGroup(copy.tokens, remove)).toBe('stale');
    copy.tokens = changed(copy.tokens, { ...edit, members, expected: members, hidden: false });
    expect(copy.tokens.every(t => !t.hidden)).toBe(true);
    expect(source.tokens.every(t => t.hidden)).toBe(true);
  });
});
