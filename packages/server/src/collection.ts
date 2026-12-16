import { randomInt, randomUUID } from 'node:crypto';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import type { CollectionView, InitiativeResult } from '@vtt/shared/table/collection.ts';
import { sortInitiative } from '@vtt/shared/table/initiative.ts';
import type { Command, Token } from '@vtt/shared/table/protocol.ts';
import { startTurnOrEndCombat, visibleIds, type Campaign, type Scene } from './locations.ts';

type Request = Extract<Command, { type: 'collectInitiative' | 'initiativeRoll' | 'finishInitiative' | 'delay' }>;
type Seat = { role: 'play'; id: string } | { role: 'gm' | 'display' };
const eligible = (t: Token) => !t.hidden && !t.defeated;

export function callFor(campaign: Campaign, scene: Scene, seat: Seat): CollectionView | undefined {
  const call = scene.initiativeCall;
  if (!call || seat.role === 'display') return;
  const bonuses: Record<string, number> = {};
  const entries: Record<string, InitiativeResult> = {};
  for (const token of scene.tokens) {
    if (!eligible(token) || (seat.role === 'play' && token.id !== seat.id)) continue;
    const profile = campaign.sheets?.[token.id]?.profile;
    if (profile) bonuses[token.id] = profile.initiative;
    else if (token.kind === 'mob' && token.stats?.creature) bonuses[token.id] = token.stats.creature.initiative;
    if (call.entries[token.id]) entries[token.id] = call.entries[token.id]!;
  }
  // Publishing a global revision here would reveal every private monster roll.
  return { id: call.id, revision: seat.role === 'gm' ? call.revision : 0, entries, bonuses };
}

export function alignCall(before: Scene, after: Scene) {
  const call = after.initiativeCall;
  if (!call || before.initiativeCall?.id !== call.id) return;
  const prior = before.tokens.filter(eligible);
  const next = after.tokens.filter(eligible);
  if (prior.length === next.length && prior.every((t, i) => t.id === next[i]!.id)) return;
  const remaining = new Set(next.map(t => t.id));
  for (const id of Object.keys(call.entries)) if (!remaining.has(id)) delete call.entries[id];
  call.revision++;
}

// House rule. Defer an untouched turn once, only behind another eligible
// participant still to act this round. Never grant a second turn by wrapping.
export function canDelay(scene: Scene) {
  const order = scene.initiative?.order;
  if (!scene.turn || !order || scene.pendingMove || scene.postponed?.ids.includes(scene.turn)) return false;
  const token = scene.tokens.find(t => t.id === scene.turn);
  if (!token || !eligible(token) || token.movement?.spent || token.turnSpells?.length || token.turnActs) return false;
  const { action, bonus, reaction, interaction } = actionsOf(token);
  if (action || bonus || reaction || interaction) return false;
  const index = order.indexOf(scene.turn);
  const later = new Set(order.slice(index + 1));
  return index >= 0 && scene.tokens.some(t => later.has(t.id) && eligible(t));
}

export function collect(campaign: Campaign, scene: Scene, seat: Seat, cmd: Request) {
  if (seat.role !== 'gm' && (seat.role !== 'play' || cmd.type !== 'initiativeRoll' || cmd.id !== seat.id)) return 'access';
  if (cmd.context !== scene.id || scene.id !== campaign.activeId) return 'sceneChanged';
  if (campaign.curtain || campaign.presentation) return 'paused';
  if (scene.pendingMove) return 'pending';
  if (cmd.type === 'delay') {
    if (cmd.id !== scene.turn || !scene.initiative || scene.revision !== cmd.revision) return 'stale';
    if (!canDelay(scene)) return 'access';
    const { order, round } = scene.initiative;
    const pos = order.indexOf(cmd.id), target = order.indexOf(cmd.after);
    if (target <= pos || !scene.tokens.some(t => t.id === cmd.after && eligible(t))) return 'invalid';
    order.splice(pos, 1);
    order.splice(target, 0, cmd.id);
    const postponed = scene.postponed ??= { round, ids: [] };
    postponed.ids.push(cmd.id);
    const active = new Set(scene.tokens.filter(eligible).map(t => t.id));
    scene.turn = order.slice(pos).find(id => active.has(id))!;
    scene.revision++;
    startTurnOrEndCombat(scene);
    return;
  }
  if (scene.turn || scene.initiative) return 'stale';
  const call = scene.initiativeCall;
  if (cmd.type === 'collectInitiative') {
    if (call || scene.revision !== cmd.revision) return 'stale';
    if (!scene.tokens.some(eligible)) return 'access';
    scene.initiativeCall = { id: randomUUID(), revision: 0, entries: {} };
    scene.revision++;
    return;
  }
  if (!call || call.id !== cmd.call) return 'stale';
  if (cmd.type === 'finishInitiative') {
    if (cmd.revision !== call.revision) return 'stale';
    if (cmd.start) {
      // PHB 2014 p. 189. Highest initiative starts round one.
      const scores = Object.fromEntries(Object.entries(call.entries).map(([id, row]) => [id, row.total]));
      const order = sortInitiative(visibleIds(scene), scores);
      const active = new Set(scene.tokens.filter(eligible).map(t => t.id));
      const first = order.find(id => active.has(id));
      if (!first) return 'access';
      scene.initiative = { order, scores, round: 1 };
      scene.turn = first;
      startTurnOrEndCombat(scene);
    }
    delete scene.initiativeCall;
    scene.revision++;
    return;
  }
  const participant = scene.tokens.find(t => t.id === cmd.id && eligible(t));
  if (!participant) return 'access';
  const previous = call.entries[cmd.id];
  if ((previous?.id ?? null) !== cmd.previous || (seat.role === 'play' && previous)) return 'stale';
  const { roll } = cmd;
  if (roll.kind === 'physical') {
    call.entries[cmd.id] = { id: randomUUID(), ...roll };
  } else {
    // PHB 2014 pp. 173, 189. Initiative uses a Dexterity check. The bound
    // profile includes the sheet's proficiency, feats and special modifiers.
    const fixed = participant.kind === 'mob' ? participant.stats?.creature?.initiative : campaign.sheets?.[cmd.id]?.profile.initiative;
    if (fixed != null && roll.bonus != null && fixed !== roll.bonus) return 'access';
    // No sheet or manual modifier means an unmodified roll at this table.
    const bonus = fixed ?? roll.bonus ?? 0;
    const faces = [randomInt(1, 21)];
    if (roll.mode !== 'normal') faces.push(randomInt(1, 21));
    const total = (roll.mode === 'disadvantage' ? Math.min(...faces) : Math.max(...faces)) + bonus;
    if (Math.abs(total) > 999) return 'invalid';
    call.entries[cmd.id] = { id: randomUUID(), kind: 'digital', mode: roll.mode, bonus, faces, total };
  }
  call.revision++;
}
