import { z } from 'zod';
import { contains, footprint, onBody, sizeOf, swarm, tinyCapacity } from './footprint.ts';
import type { Cell, Token } from './protocol.ts';

// Editor limits. These rosters can mix creatures, so they do not imply
// the shared initiative check for identical creatures (PHB 2014 p. 189).
const name = z.string().trim().min(1).max(48).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
const ids = z.array(z.uuid()).max(40_000).refine(list => new Set(list).size === list.length);

// The name is local to the scene. Membership survives copying a scene with fresh mob ids.
// A submitted roster must match the one the GM edited, even after a reconnect.
export const groupCommand = z.object({
  type: z.literal('group'),
  previous: name.nullable(),
  expected: ids,
  name: name.nullable(),
  members: ids,
  hidden: z.boolean().optional(),
}).refine(cmd =>
  (cmd.previous === null) === (cmd.expected.length === 0)
  && (cmd.name === null
    ? cmd.previous !== null && !cmd.members.length && cmd.hidden === undefined
    : cmd.members.length > 0));
export type GroupCommand = z.infer<typeof groupCommand>;

export function mobGroups(tokens: readonly Token[]) {
  const groups = new Map<string, Token[]>();
  for (const token of tokens) {
    if (token.kind !== 'mob' || !token.group) continue;
    const list = groups.get(token.group);
    if (list) list.push(token);
    else groups.set(token.group, [token]);
  }
  return groups;
}

// PHB 2014 pp. 191–192 for space. Tiny capacity is a table convention (§6).
// Hidden and public layers can overlap. Moving the whole group onto either
// layer must also catch a collision *between* two members of a mixed group.
export function groupCollision(tokens: readonly Token[], members: ReadonlySet<string>, hidden: boolean): Cell | undefined {
  // Whoever has been on this layer together with a body stays there: somebody has died in a shared cell. Changing the layer is getting onto it.
  const layer = tokens.filter(t => !t.away && (!!t.hidden === hidden || members.has(t.id)));
  for (const token of layer) if (!!token.hidden !== hidden) {
    const other = layer.find(t => !!t.hidden === hidden && onBody(token, t));
    if (other) return footprint(token).find(cell => contains(other, cell));
  }
  const occupied = new Map<string, number>();
  for (const token of layer) {
    if (swarm(token)) continue;
    const units = sizeOf(token) === 'tiny' ? 1 : tinyCapacity;
    for (const cell of footprint(token)) {
      const key = cell.x + ',' + cell.y;
      const total = (occupied.get(key) ?? 0) + units;
      if (total > tinyCapacity) return cell;
      occupied.set(key, total);
    }
  }
}

export function applyGroup(tokens: readonly Token[], cmd: GroupCommand): Token[] | 'invalid' | 'access' | 'occupied' | 'stale' {
  const { previous, name, hidden } = cmd;
  const groups = mobGroups(tokens);
  const expected = new Set(cmd.expected);
  const current = previous === null ? [] : groups.get(previous);
  if (!current || current.length !== expected.size || current.some(t => !expected.has(t.id))) return 'stale';
  const key = name?.normalize().toLowerCase();
  for (const other of groups.keys()) {
    if (other !== previous && other.normalize().toLowerCase() === key) return 'invalid';
  }
  const members = new Set(cmd.members);
  const roster = new Map(tokens.map(t => [t.id, t]));
  for (const id of members) {
    const member = roster.get(id);
    if (!member) return 'stale';
    if (member.kind !== 'mob') return 'access';
    if (member.group && member.group !== previous) return 'stale';
  }
  if (hidden !== undefined && groupCollision(tokens, members, hidden)) return 'occupied';
  return tokens.map(token => {
    if (name && members.has(token.id)) {
      const updated = { ...token, group: name };
      if (hidden !== undefined) updated.hidden = hidden;
      return updated;
    }
    if (token.group !== previous) return token;
    const updated = { ...token };
    delete updated.group;
    return updated;
  });
}
