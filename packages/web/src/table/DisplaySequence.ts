import type { CombatEvent, CombatRoll } from '../../../shared/src/table/combat-result.ts';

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
    frames.push({ kind: 'undone', targets: results, duration: results.length > 1 ? 4000 : 2800 });
    return frames;
  }
  for (const target of results) {
    const { attack, hit, critical, save, saved, damage, healing, applied } = target;
    const targets = [target];
    if (attack || hit !== undefined) frames.push({
      kind: 'attack', targets, roll: attack, duration: 3700,
      verdict: hit === undefined ? undefined : !hit ? 'miss' : critical ? 'critical' : 'hit',
    });
    if (hit === false) continue;
    if (save || saved !== undefined) frames.push({
      kind: 'save', targets, roll: save, duration: save ? 3300 : 2400,
      verdict: saved === undefined ? undefined : saved ? 'saved' : 'failed',
    });
    if (!shared && (damage || healing || applied !== undefined)) {
      frames.push({ kind: healing ? 'healing' : 'damage', targets, roll: healing ?? damage, duration: 4100 });
    }
  }
  if (shared) frames.push({ kind: 'damage', targets: results, roll: shared,
    duration: results.length > 2 ? 6000 : 4800 });
  return frames;
}

type Queued = Frame & { event: CombatEvent; until: number };

/** Prune only upcoming steps. Rebuilding the entire timeline from a
 * shortened target list would skip someone's save if a previous target hid.
 * An undo replaces the remaining steps, even an impact currently on screen. */
export function schedule(previous: readonly Queued[], events: readonly CombatEvent[], incoming: CombatEvent | undefined, now: number) {
  const allowed = new Map(events.map(event => [event.id, event]));
  const queue: Queued[] = [];
  let until = now;
  for (const frame of previous) {
    const event = allowed.get(frame.event.id);
    if (!event || frame.until <= now || event.id === incoming?.id) continue;
    const targets = frame.targets.filter(t => event.results.includes(t));
    if (frame.targets.length && !targets.length) continue;
    until += Math.min(frame.duration, frame.until - now);
    queue.push({ ...frame, targets, event, until });
  }
  if (incoming) for (const frame of sequence(incoming)) {
    until += frame.duration;
    queue.push({ ...frame, event: incoming, until });
  }
  return queue;
}

export function playback(feed: { queue: readonly Queued[] }, now: number) {
  return feed.queue.find(frame => frame.until > now);
}
