import type { Roll } from '@vtt/shared/table/dice.ts';
import type { DisplayImpact, View } from '@vtt/shared/table/protocol.ts';

export type DisplayEvent =
  | { kind: 'roll'; roll: Roll }
  | { kind: 'damage'; impact: DisplayImpact }
  | { kind: 'undo'; ticket: string; id: string; expiresAt: number };

// A TV connection (or the GM's live preview) only knows events it witnessed.
// Changing scene, closing the curtain or reconnecting discards this state.
export class DisplayEvents {
  readonly scene: string;
  readonly impacts = new Map<string, DisplayImpact>();
  private roll?: Roll;
  private undo?: { ticket: string; token: string };

  constructor(scene: string) { this.scene = scene; }

  // Run against the final public roster, never the GM's unfiltered scene.
  // Return true for a new impact even when the coarse HP gauge hasn't moved.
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
