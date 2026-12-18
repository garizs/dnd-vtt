import { isDeepStrictEqual as equal } from 'node:util';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import type { Command, Token } from '@vtt/shared/table/protocol.ts';
import { currentScene, syncParty, type Campaign } from './locations.ts';
import { draftCampaign } from './terrain.ts';

// Only the last fully resolved strike is reversible across independent edits.
// Other kinds of command (turn changes, a new expenditure, ownership, session
// or build changes) end the window even if the counters later happen to match.
const independent = new Set<Command['type']>([
  'roll', 'hide', 'reveal', 'mark', 'camera', 'fog', 'area', 'lighting', 'terrain',
  'move', 'health', 'figure', 'inspiration', 'reward', 'selectScene', 'group',
]);

function economy(token: Token) {
  const { revision, ...actions } = actionsOf(token);
  return { actions, turnActs: token.turnActs, turnSpells: token.turnSpells, slots: token.slots };
}

/** Never rewind a second edit via the old campaign snapshot. A manual HP
 * correction on an affected target temporarily blocks reversal. Undoing that
 * correction can restore eligibility, so compare HP and saves, not revisions. */
export class CombatUndo {
  readonly event: CombatEvent;
  private readonly before: Campaign;
  private readonly after: Campaign;
  private readonly changed: Set<string>;

  constructor(event: CombatEvent, before: Campaign, after: Campaign) {
    this.event = event;
    this.before = before;
    this.after = after;
    const old = new Map(currentScene(before).tokens.map(t => [t.id, t.healthRevision]));
    this.changed = new Set(currentScene(after).tokens.filter(t => old.get(t.id) !== t.healthRevision).map(t => t.id));
  }

  keep(cmd: Command) {
    return independent.has(cmd.type) && !this.event.pending && !this.event.results.some(t => t.pending);
  }

  available(current: Campaign) {
    const now = currentScene(current), after = currentScene(this.after);
    if (now.id !== after.id || now.pendingMove || now.turn !== after.turn
        || now.initiative?.round !== after.initiative?.round) return false;
    const actor = this.event.actor;
    const old = new Map(after.tokens.map(t => [t.id, t]));
    const tokens = new Map(now.tokens.map(t => [t.id, t]));
    if (!tokens.has(actor) || !equal(economy(tokens.get(actor)!), economy(old.get(actor)!))) return false;
    for (const id of this.changed) {
      const token = tokens.get(id);
      if (!token || !equal(token.health, old.get(id)?.health) || token.raging !== old.get(id)?.raging) return false;
    }
    for (const id of new Set([actor, ...this.changed])) {
      const at = this.after.sheets?.[id], live = current.sheets?.[id];
      if (at?.operation !== live?.operation || !equal(at?.profile.deathSaves, live?.profile.deathSaves)
          || !equal(at?.profile.concentration, live?.profile.concentration)
          || !equal(at?.profile.pact, live?.profile.pact)
          || !equal(at?.profile.resources, live?.profile.resources)) return false;
    }
    return true;
  }

  restore(current: Campaign) {
    if (!this.available(current)) return;
    const draft = draftCampaign(current), scene = currentScene(draft);
    const actor = this.event.actor;
    const old = new Map(currentScene(this.before).tokens.map(t => [t.id, t]));
    for (const token of scene.tokens) {
      const previous = old.get(token.id);
      if (!previous) continue;
      if (this.changed.has(token.id)) {
        token.health = previous.health;
        token.deathSaves = previous.deathSaves;
        token.deathRoll = previous.deathRoll;
        token.healthRevision = (token.healthRevision ?? 0) + 1;
        token.raging = previous.raging;
      }
      if (token.id === actor) {
        if (token.actions) token.actions = { ...actionsOf(previous), revision: token.actions.revision + 1 };
        token.turnActs = previous.turnActs;
        token.turnSpells = previous.turnSpells;
        if (token.slots && previous.slots && token.slots.revision !== previous.slots.revision) {
          token.slots = { ...previous.slots, revision: token.slots.revision + 1 };
        }
      }
      if (token.id !== actor && !this.changed.has(token.id)) continue;
      const source = this.before.sheets?.[token.id], binding = draft.sheets?.[token.id];
      if (!source || !binding) continue;
      binding.profile.deathSaves = source.profile.deathSaves;
      binding.profile.concentration = source.profile.concentration;
      if (token.id === actor) {
        binding.operation = source.operation;
        binding.profile.pact = source.profile.pact;
        binding.profile.resources = source.profile.resources;
      }
      binding.revision++;
    }
    if (syncParty(draft, scene)) return draft;
  }
}
