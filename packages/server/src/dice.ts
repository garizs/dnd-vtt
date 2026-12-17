import { randomInt, randomUUID } from 'node:crypto';
import { rollDice, type Roll, type RollCommand } from '@vtt/shared/table/dice.ts';
import { currentScene, type Campaign } from './locations.ts';
import { defaultGrid, type View } from '@vtt/shared/table/protocol.ts';
import { visibleToken } from '@vtt/shared/table/fog.ts';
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
    this.witnessed ??= history?.filter(r => r.visibility === 'public' && !r.authorId && !r.targetId) ?? [];
    const inbox = this.witnessed.filter(visible);
    if (incoming?.visibility === 'public' && visible(incoming) && inbox[0]?.id !== incoming.id) inbox.unshift(incoming);
    this.witnessed = inbox.slice(0, publicLimit);
    const privateRolls = history?.filter(r => r.visibility === 'gm' && r.authorId === view.self && visible(r)) ?? [];
    const rolls = [...this.witnessed, ...privateRolls].sort((a, b) => b.at - a.at);
    if (rolls.length) view.rolls = rolls.map(r => r.authorId ? { ...r, author: names.get(r.authorId)! } : r);
  }
}

export function addRoll(campaign: Campaign, seat: Seat, { roll, visibility, targetId }: RollCommand) {
  if (seat.role === 'display') return 'access';
  if (campaign.presentation || (campaign.curtain && (seat.role === 'play' || visibility === 'public'))) return 'paused';
  if (seat.role === 'gm' && visibility === 'public' && campaign.activeId !== campaign.selectedId) return 'sceneChanged';
  const scene = currentScene(campaign);
  if (targetId && !scene.tokens.some(t => t.id === targetId && !t.hidden &&
      visibleToken(scene.fog, scene.grid ?? defaultGrid, t) && canSee(campaign, scene, seat, t))) return 'access';
  const hero = seat.role === 'play' ? scene.tokens.find(t => t.kind === 'hero' && t.id === seat.id) : undefined;
  if (seat.role === 'play' && !hero) return 'access';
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
