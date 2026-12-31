import { randomInt, randomUUID } from 'node:crypto';
import { formulaBounds, rollDice, type Roll, type RollCommand } from '@vtt/shared/table/dice.ts';
import { currentScene, type Campaign } from './locations.ts';
import { defaultGrid, type View } from '@vtt/shared/table/protocol.ts';
import { visibleToken } from '@vtt/shared/table/fog.ts';
import type { BadRoll } from './modules.ts';
import { canSee } from './vision.ts';

type Seat = { role: 'gm' | 'display' } | { role: 'play'; id: string };
// Feed limits per table and per private author. The display shows only the latest public roll.
const publicLimit = 12;
const privateLimit = 6;

// Public rolls involving a figure are visible only to actual witnesses.
// Keep a bounded inbox per connection. A hidden roll cannot evict the
// oldest visible roll, reveal itself by sending a frame or appear later
// when a door opens. A reconnect has no proof it saw past figures.
export class PlayerRolls {
  private witnessed?: Roll[];

  project(view: View, history: Roll[] | undefined, incoming?: Roll) {
    if (view.paused || !view.self) {
      this.witnessed = [];
      return;
    }
    const names = new Map(view.tokens.map(t => [t.id, t.name]));
    const visible = (r: Roll) => (!r.authorId || names.has(r.authorId)) && (!r.targetId || names.has(r.targetId));
    // The saved log and live commands are already newest first. Keep that
    // order across equal timestamps, without exposing a global counter.
    // A public roll may have left the saved log through unseen activity, so
    // never recompute the order of earlier witnesses from current log indices.
    const own = history?.filter(r => r.visibility === 'gm' && r.authorId === view.self) ?? [];
    const privateIds = new Set(own.map(r => r.id));
    // The author has always seen his own dice, a new connection included.
    this.witnessed ??= history?.filter(r => r.authorId === view.self
      || (r.visibility === 'public' && !r.authorId && !r.targetId)) ?? [];
    const inbox = this.witnessed.filter(r => r.visibility === 'public' ? visible(r) : privateIds.has(r.id));
    const seen = new Set(inbox.map(r => r.id));
    inbox.unshift(...own.filter(r => !seen.has(r.id)));
    if (incoming?.visibility === 'public' && visible(incoming) && !seen.has(incoming.id)) inbox.unshift(incoming);
    let count = 0;
    this.witnessed = inbox.filter(r => r.visibility === 'gm' || ++count <= publicLimit);
    const rolls = this.witnessed.filter(visible);
    if (rolls.length) view.rolls = rolls.map(r => r.authorId ? { ...r, author: names.get(r.authorId)! } : r);
  }
}

export function addRoll(campaign: Campaign, seat: Seat, { roll, visibility, targetId }: RollCommand): 'access' | 'paused' | 'sceneChanged' | 'invalid' | BadRoll | undefined {
  if (seat.role === 'display') return 'access';
  if (campaign.presentation || (campaign.curtain && (seat.role === 'play' || visibility === 'public'))) return 'paused';
  if (seat.role === 'gm' && visibility === 'public' && campaign.activeId !== campaign.selectedId) return 'sceneChanged';
  const scene = currentScene(campaign);
  if (targetId && !scene.tokens.some(t => t.id === targetId && !t.hidden &&
      visibleToken(scene.fog, scene.grid ?? defaultGrid, t) && canSee(campaign, scene, seat, t))) return 'access';
  const hero = seat.role === 'play' ? scene.tokens.find(t => t.kind === 'hero' && t.id === seat.id) : undefined;
  if (seat.role === 'play' && !hero) return 'access';
  if (roll.kind === 'physical' && seat.role === 'play') {
    const bounds = roll.formula === undefined || !roll.mode ? undefined : formulaBounds(roll.formula, roll.mode);
    if (!bounds) return 'invalid';
    if (roll.total < bounds.min || roll.total > bounds.max) return { reason: 'roll', bad: bounds };
  }
  // PHB 2014 pp. 6–7. Faces run from 1 through the die size, inclusive.
  const result = roll.kind === 'physical' ? roll : rollDice(roll, sides => randomInt(1, sides + 1));
  if (!result) return 'invalid';
  const entry: Roll = {
    ...result, id: randomUUID(), at: Date.now(), visibility, author: hero?.name ?? 'ГМ', authorId: hero?.id, targetId,
  };
  // A secret must never evict a public entry (or someone else's secret).
  // Even an otherwise empty update would give away that a roll happened.
  const limit = visibility === 'public' ? publicLimit : privateLimit;
  let count = 0;
  campaign.rolls = [entry, ...campaign.rolls ?? []].filter(previous => {
    if (previous.visibility === 'gm' && previous.authorId && !scene.tokens.some(t => t.id === previous.authorId)) return false;
    if (previous.visibility !== visibility || (visibility === 'gm' && previous.authorId !== hero?.id)) return true;
    return ++count <= limit;
  });
}
