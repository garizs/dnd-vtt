import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { combatFeed } from './DisplayFeed.ts';

type Target = CombatEvent['results'][number];
type Frame = {
  kind: 'attack' | 'save' | 'damage' | 'healing' | 'undone';
  verdict?: 'miss' | 'hit' | 'critical' | 'saved' | 'failed';
  roll?: CombatRoll;
  targets: Target[];
  duration: number;
};

/** No inference from a die face, damage amount, AC or save DC. The server
 * alone decides whether an attack hit, how much landed and who can see it. */
export function sequence(event: CombatEvent) {
  const frames: Frame[] = [];
  if (event.private) return frames;
  const { results, shared } = event;
  if (event.undone) {
    frames.push({ kind: 'undone', targets: results, duration: 2800 });
    return frames;
  }
  for (const target of results) {
    const { attack, hit, critical, save, saved, damage, healing, applied } = target;
    const targets = [target];
    if (attack || hit !== undefined) frames.push({
      kind: 'attack', targets, roll: attack, duration: hit === false ? 3000 : 2300,
      verdict: hit === undefined ? undefined : !hit ? 'miss' : critical ? 'critical' : 'hit',
    });
    if (hit === false) continue;
    if (save || saved !== undefined) frames.push({
      kind: 'save', targets, roll: save, duration: results.length > 2 ? 1600 : 2200,
      verdict: saved === undefined ? undefined : saved ? 'saved' : 'failed',
    });
    if (!shared && (damage || healing || applied !== undefined)) {
      frames.push({ kind: healing ? 'healing' : 'damage', targets, roll: healing ?? damage, duration: 3400 });
    }
  }
  if (shared) frames.push({ kind: 'damage', targets: results, roll: shared, duration: 3900 });
  return frames;
}

/** Anchor each event to its arrival, so unrelated snapshots, browser timer
 * throttling and remounting a GM preview never restart an old animation. */
export function playback(feed: ReturnType<typeof combatFeed>, now: number) {
  let until = 0;
  for (const event of feed.events) {
    until = Math.max(until, feed.received.get(event.id)!);
    for (const frame of sequence(event)) {
      until += frame.duration;
      if (until > now) return { ...frame, event, until };
    }
  }
}
