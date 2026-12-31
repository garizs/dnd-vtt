import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import type { Roll } from '@vtt/shared/table/dice.ts';
import type { DisplayImpact, View } from '@vtt/shared/table/protocol.ts';
import { combatFor } from './battle-event.ts';

export type DisplayEvent =
  | { kind: 'roll'; roll: Roll }
  | { kind: 'damage'; impact: DisplayImpact }
  /** ids of a wave that has come, the hidden among them. */
  | { kind: 'arrival'; id: string; ids: string[]; expiresAt: number }
  | { kind: 'level'; id: string; heroes: NonNullable<View['leveled']>['heroes']; expiresAt: number }
  | { kind: 'ending'; scene: string; word: NonNullable<View['ending']> }
  | { kind: 'undo'; ticket: string; id: string; expiresAt: number };

export type Ending = Extract<DisplayEvent, { kind: 'ending' }>;
/** The end of a fight on a screen that has seen it. Another scene and a fight brought back take the word away. */
export function endingOn(view: View, last?: Ending, event?: DisplayEvent): Ending | undefined {
  const ending = event?.kind === 'ending' ? event : last;
  return ending && ending.scene === view.locationId && !view.initiative && !view.muster && ending.word.expiresAt > Date.now() ? ending : undefined;
}

// A TV connection (or the GM's live preview) only knows events it witnessed.
// Changing scene, closing the curtain or reconnecting discards this state.
export class DisplayEvents {
  readonly scene: string;
  readonly impacts = new Map<string, DisplayImpact>();
  arrival?: NonNullable<View['arrival']>;
  leveled?: NonNullable<View['leveled']>;
  private roll?: Roll;
  private death?: CombatEvent;
  private undo?: { ticket: string; token: string };

  constructor(scene: string) { this.scene = scene; }

  /** A death save goes to the shared screen alone: the GM and the owner have it on the figure, and the other phones
   * learn nothing of it. The event to send with this frame, if there is one. */
  deathSave(view: View, thrown?: CombatEvent, event?: DisplayEvent) {
    const shown = thrown ?? this.death, undone = !thrown && event?.kind === 'undo' && event.ticket === shown?.id;
    // Losing sight of the hero forgets the roll for good, see combatFor.
    this.death = shown && combatFor(shown, { role: 'display' }, view);
    const seen = this.death;
    if (undone) this.death = undefined;
    return undone ? seen && { ...seen, undone } : thrown && seen;
  }

  // Run against the final public roster, never the GM's unfiltered scene.
  // Return true for a new impact even when the coarse HP gauge hasn't moved,
  // for reinforcements this screen can see and for a new level: everybody knows the heroes by name.
  project(view: View, event?: DisplayEvent, ticket?: string) {
    const visible = (id: string) => view.tokens.some(t => t.id === id);
    if (event?.kind === 'roll' && event.roll.visibility === 'public'
        && (!event.roll.authorId || visible(event.roll.authorId)) && (!event.roll.targetId || visible(event.roll.targetId))) {
      this.roll = event.roll;
    }
    const roll = this.roll;
    if (roll) {
      const actor = roll.authorId && view.tokens.find(t => t.id === roll.authorId);
      if ((roll.authorId && !actor) || (roll.targetId && !visible(roll.targetId))) this.roll = undefined;
      else view.rolls = [actor ? { ...roll, author: actor.name } : roll];
    }
    const now = Date.now();
    for (const [id, hit] of this.impacts) {
      if (hit.expiresAt <= now || !visible(id)) this.impacts.delete(id);
    }
    if (this.arrival) {
      const tokens = this.arrival.tokens.filter(visible);
      this.arrival = tokens.length && this.arrival.expiresAt > now ? { ...this.arrival, tokens } : undefined;
    }
    if (this.leveled && this.leveled.expiresAt <= now) this.leveled = undefined;
    if (event?.kind === 'level') {
      const { id, heroes, expiresAt } = event;
      this.leveled = { id, heroes, expiresAt };
      return true;
    }
    if (event?.kind === 'arrival') {
      const { id, expiresAt } = event, tokens = event.ids.filter(visible);
      if (!tokens.length) return false;
      this.arrival = { id, tokens, expiresAt };
      return true;
    }
    if (this.undo && !visible(this.undo.token)) this.undo = undefined;
    if (event?.kind === 'damage' && visible(event.impact.token)) {
      const { token } = event.impact;
      this.impacts.set(token, event.impact);
      this.undo = ticket ? { token, ticket } : undefined;
      return true;
    }
    if (event?.kind === 'undo' && this.undo?.ticket === event.ticket) {
      const { token } = this.undo;
      this.impacts.set(token, { token, id: event.id, expiresAt: event.expiresAt, corrected: true });
      this.undo = undefined;
      return true;
    }
    return false;
  }
}
