import { randomUUID } from 'node:crypto';
import { guestBonus, type CollectionView, type InitiativeResult } from '@vtt/shared/table/collection.ts';
import type { Command, Token } from '@vtt/shared/table/protocol.ts';
import type { Campaign, Scene } from './locations.ts';
import type { BadRoll } from './modules.ts';
import { bonusOf, byHand, dexterities, digital, initiativeBounds, previewOrder, reasonsOf, throwFaces, usualMode } from './queue.ts';
import { awaited, finishInitiative } from './start.ts';

type Request = Extract<Command, { type: 'initiativeRoll' | 'finishInitiative' }>;
type Seat = { role: 'play'; id: string } | { role: 'gm' | 'display' };
const eligible = (t: Token) => !t.defeated;
/** Whom the gathering is about. A hero the GM has put aside is not awaited, unlike one who has not taken a place yet. */
const invited = ({ aside }: Pick<Campaign, 'aside'>) => (t: Token) => eligible(t) && !aside?.includes(t.id);

export function callFor(campaign: Campaign, scene: Scene, seat: Seat): CollectionView | undefined {
  const call = scene.initiativeCall;
  if (!call || seat.role === 'display') return;
  // The table refuses any roll of a hero put aside, so his phone is not asked for one.
  if (seat.role === 'play' && campaign.aside?.includes(seat.id)) return;
  const bonuses: Record<string, number> = {};
  const modes: Record<string, ReturnType<typeof usualMode>> = {};
  const whys: Record<string, string[]> = {};
  const entries: Record<string, InitiativeResult> = {};
  const concerns = invited(campaign), run = previewOrder(campaign, scene);
  for (const token of scene.tokens) {
    if (!concerns(token) || (seat.role === 'play' && token.id !== seat.id)) continue;
    const bonus = bonusOf(campaign, token, run);
    if (bonus !== undefined) {
      bonuses[token.id] = bonus;
      modes[token.id] = usualMode(run, token);
      const why = reasonsOf(run, token);
      if (why) whys[token.id] = why;
    }
    if (call.entries[token.id]) entries[token.id] = call.entries[token.id]!;
  }
  // Publishing a global revision here would reveal every private monster roll.
  if (seat.role !== 'gm') return { id: call.id, revision: 0, entries, bonuses, modes, whys };
  // The list goes back as a whole, without those who have left since.
  const surprised = call.surprised?.filter(id => scene.tokens.some(t => t.id === id));
  return { id: call.id, revision: call.revision, entries, bonuses, modes, whys, dex: dexterities(campaign, scene),
    waiting: awaited(campaign, scene).map(t => t.id), surprised: surprised?.length ? surprised : undefined };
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

export function collect(campaign: Campaign, scene: Scene, seat: Seat, cmd: Request, notes: string[] = []) {
  if (seat.role !== 'gm' && (seat.role !== 'play' || cmd.type !== 'initiativeRoll' || cmd.id !== seat.id)) return 'access';
  if (cmd.context !== scene.id || scene.id !== campaign.activeId) return 'sceneChanged';
  if (campaign.curtain || campaign.presentation) return 'paused';
  if (scene.waiting) return 'pending';
  if (scene.turn || scene.initiative) return 'stale';
  const call = scene.initiativeCall;
  if (!call || call.id !== cmd.call) return 'stale';
  if (cmd.type === 'finishInitiative') return finishInitiative(campaign, scene, cmd, notes);
  const participant = scene.tokens.find(t => t.id === cmd.id && eligible(t));
  if (!participant) return 'access';
  if (participant.away) return 'place';
  const previous = call.entries[cmd.id];
  if ((previous?.id ?? null) !== cmd.previous || (seat.role === 'play' && previous)) return 'stale';
  // PHB 2014 pp. 173, 189. Initiative uses a Dexterity check. The bound
  // profile includes the sheet's proficiency, feats and special modifiers.
  const { roll } = cmd, run = previewOrder(campaign, scene), fixed = bonusOf(campaign, participant, run);
  const refuse = (bad: BadRoll['bad']): BadRoll => ({ reason: 'roll', bad });
  if (roll.kind === 'physical') {
    // The GM writes down what the group has agreed on, a player only what can fall.
    const bounds = initiativeBounds(fixed);
    if (seat.role !== 'gm' && (roll.total < bounds.min || roll.total > bounds.max)) return refuse(bounds);
    call.entries[cmd.id] = { id: randomUUID(), ...roll };
  } else {
    if (fixed != null && roll.bonus != null && fixed !== roll.bonus) return 'access';
    if (seat.role !== 'gm' && Math.abs(roll.bonus ?? 0) > guestBonus && fixed == null) return refuse(initiativeBounds());
    // No sheet or manual modifier means an unmodified roll at this table.
    const bonus = fixed ?? roll.bonus ?? 0;
    const mode = roll.mode ?? usualMode(run, participant);
    const result = roll.kind === 'hand' ? byHand(mode, bonus, roll.input) : digital(mode, bonus, throwFaces(mode, cmd));
    if ('bad' in result) return refuse(result.bad);
    if (Math.abs(result.total) > 999) return 'invalid';
    call.entries[cmd.id] = result;
  }
  call.revision++;
}
