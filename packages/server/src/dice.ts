import { randomInt, randomUUID } from 'node:crypto';
import { rollDice, type Roll, type RollCommand } from '@vtt/shared/table/dice.ts';
import { currentScene, type Campaign } from './locations.ts';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import { visibleToken } from '@vtt/shared/table/fog.ts';
import { canSee } from './vision.ts';

type Seat = { role: 'gm' | 'display' } | { role: 'play'; id: string };
// Feed limits per table and per private author. The display shows only the latest public roll.
const publicLimit = 12;
const privateLimit = 6;

export function visibleRolls(rolls: Roll[] | undefined, seat: Seat) {
  if (!rolls?.length) return;
  if (seat.role === 'gm') return rolls;
  const visible = rolls.filter(r => r.visibility === 'public'
    || (seat.role === 'play' && r.visibility === 'gm' && r.authorId === seat.id));
  if (!visible.length) return;
  return seat.role === 'display' ? visible.slice(0, 1) : visible;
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
