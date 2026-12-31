import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import type { Token } from '@vtt/shared/table/protocol.ts';
import type { Campaign, Scene } from './locations.ts';
import { followActors } from './battle-party.ts';
import { byStanding } from './places.ts';

/* A fight is played on a copy of its draft, where every creature has a new number. Begun on the map where
 * the heroes already stand, it is the same place, so what hangs on a hero follows its creature into the copy
 * and back: whom the hero fears, what the creature concentrates on, the place it lies in. The scene of the
 * fight remembers the pairs in twins. The journal writes the effects of a hero under the numbers of the
 * draft: an entry from before the fight is undone in the fight, and one from the fight after it is cancelled. */

type Effects = Token['effects'];
type Now = (number: string) => string;

/** What a standing place does is counted anew after every command, see places.ts. */
export function renumber(e: ActiveEffect, now: Now): ActiveEffect {
  const { from, concentration, zone, since } = e;
  if (byStanding(e) || [from, concentration, zone, since.turn].every(n => n === undefined || now(n) === n)) return e;
  return { ...e, since: { ...since, turn: now(since.turn) }, ...(from !== undefined && { from: now(from) }),
    ...(concentration !== undefined && { concentration: now(concentration) }), ...(zone !== undefined && { zone: now(zone) }) };
}

const toDraft = (scenes: readonly Scene[]): Now => {
  const pairs = new Map(scenes.flatMap(s => Object.entries(s.twins ?? {})));
  return n => pairs.get(n) ?? n;
};
const toFight = (scenes: readonly Scene[]): Now => {
  const pairs = new Map(scenes.flatMap(s => Object.entries(s.twins ?? {}).map(([fight, draft]) => [draft, fight] as const)));
  return n => pairs.get(n) ?? n;
};

/** The effects of the heroes go over to other numbers, in all these scenes alike. */
function follow(scenes: readonly Scene[], now: Now) {
  for (const scene of scenes) followActors(scene, now);
  for (const { tokens } of scenes) for (const token of tokens) {
    if (token.kind === 'hero' && token.effects) token.effects = token.effects.map(e => renumber(e, now));
  }
}
/** Into the fight that has just appeared on the screen. */
export const followIn = (campaign: Campaign, fight: Scene) => follow(campaign.scenes, toFight([fight]));
/** Back to the draft of a fight that is no more. */
export const followBack = (campaign: Campaign, fights: readonly Scene[]) => follow(campaign.scenes, toDraft(fights));

/** A creature as the journal describes it, the same way before the step and after it. */
export function forJournal(before: Campaign, after: Campaign): (token: Token) => Token {
  const scenes = [...before.scenes, ...after.scenes];
  if (!scenes.some(s => s.twins)) return token => token;
  const now = toDraft(scenes);
  return token => token.kind === 'hero' && token.effects ? { ...token, effects: token.effects.map(e => renumber(e, now)) } : token;
}
/** Undoes a part of the journal in the list of a hero. What it doesn't touch stays as it is, and what comes back is
 * bound to the creature of the fight, unless the group has returned to the draft itself. */
export function asInJournal({ scenes, activeId }: Campaign, list: Effects, run: (written: Effects) => Effects): Effects {
  if (!scenes.some(s => s.twins)) return run(list);
  const draft = toDraft(scenes), fight = toFight(scenes.filter(s => s.template !== activeId));
  const written = list?.map(e => renumber(e, draft));
  return run(written)?.map(e => {
    const at = written?.indexOf(e) ?? -1;
    return at < 0 ? renumber(e, fight) : list![at]!;
  });
}
