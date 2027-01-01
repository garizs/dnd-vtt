import type { CombatEvent, CombatRoll } from '../../../shared/src/table/combat-result.ts';

type Target = CombatEvent['results'][number];
type Frame = {
  kind: 'attack' | 'save' | 'check' | 'damage' | 'healing' | 'named' | 'cast' | 'undone';
  verdict?: 'miss' | 'hit' | 'critical' | 'saved' | 'failed' | 'freed' | 'held' | 'won' | 'lost' | 'dispelled' | 'kept' | 'revived';
  roll?: CombatRoll;
  targets: Target[];
  duration: number;
  /** What followed the hit: its own save and its own damage. */
  after?: true;
  /** The roll and what has come of it in one step: the table is far ahead. */
  whole?: true;
};

/** On the new screens each die turns over its own figure and stays there: the next one does not wait until it stops. */
const rippleMs = 500;

/** No inference from a die face, damage amount, AC or save DC. The server
 * alone decides whether an attack hit, how much landed and who can see it. */
export function sequence(event: CombatEvent, together = false) {
  const frames: Frame[] = [];
  if (event.private) return frames;
  const { results, shared } = event;
  if (event.undone) {
    frames.push({ kind: 'undone', targets: results, duration: results.length > 1 ? 4000 : 2800 });
    return frames;
  }
  // The GM settles it by hand: who has done what is all there is to show.
  if (event.named) frames.push({ kind: 'named', targets: [], duration: 3700 });
  // A cloud or a weapon of a spell has been put on the field. What it does comes by events of its own.
  else if (event.art && !results.length && !event.waiting) frames.push({ kind: 'cast', targets: [], duration: 2400 });
  for (const target of results) {
    const { attack, hit, critical, save, saved, damage, healing, amount, check, freed, won, dispelled, revived } = target;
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
    if (freed !== undefined) frames.push({ kind: 'check', targets, roll: check, duration: check ? 3300 : 2400, verdict: freed ? 'freed' : 'held' });
    if (won !== undefined) frames.push({ kind: 'check', targets, duration: 2400, verdict: won ? 'won' : 'lost' });
    if (dispelled !== undefined) frames.push({ kind: 'check', targets, roll: check, duration: check ? 3300 : 2400, verdict: dispelled ? 'dispelled' : 'kept' });
    if (revived) frames.push({ kind: 'check', targets, duration: 2400, verdict: 'revived' });
    if (target.slain || target.full) frames.push({ kind: 'check', targets, duration: 2400 });
    // PHB RU, с. 226. A touch that takes no hit points by itself, like «Заражение», shows no zero.
    else if (!shared && (damage || healing || amount !== undefined && !(amount === 0 && hit && !target.types?.length))) {
      frames.push({ kind: healing ? 'healing' : 'damage', targets, roll: healing ?? damage, duration: 4100 });
    }
    const { after } = target;
    if (after?.saved !== undefined) frames.push({ kind: 'save', targets, roll: after.save, after: true,
      duration: after.save ? 3300 : 2400, verdict: after.saved ? 'saved' : 'failed' });
    if (after?.amount !== undefined) frames.push({ kind: 'damage', after: true, duration: 4100, roll: after.damage,
      targets: [{ id: target.id, amount: after.amount, types: after.types }] });
  }
  if (shared && together) for (const [i, { kind }] of frames.entries()) if (kind === 'save' && i < frames.length - 1) frames[i]!.duration = rippleMs;
  if (shared) frames.push({ kind: 'damage', targets: results, roll: shared,
    duration: results.length > 2 ? 6000 : 4800 });
  return frames;
}

/** full: how long the step lasts when nothing waits behind it. */
type Queued = Frame & { event: CombatEvent; until: number; full: number };

/** One action is on the screen and one waits: no hurry. More than that, and the screen catches up with the table. */
const calm = 2;
/** Long enough for the dice to stop and for the outcome to be read. */
const leastMs = 1300;

/** A roll whose damage comes next needs no step of its own: the panel of the damage shows both. Nothing is left out. */
function told(frame: Queued, later: readonly Queued[]) {
  const { kind, targets: [target], event, after } = frame;
  if (kind !== 'attack' && kind !== 'save' || !target) return;
  const follows = later.filter(one => one.event.id === event.id && one.after === after && one.targets.some(({ id }) => id === target.id));
  // Under the damage stands the last roll before it: an attack followed by a save keeps its step.
  const next = follows.find(one => one.kind !== 'save' || kind === 'attack');
  return next?.kind === 'damage' || next?.kind === 'healing' ? next : undefined;
}
/** The more actions wait, the shorter every step. The step that has begun ends sooner, the last one is read to its end. */
function hurry(queue: readonly Queued[], now: number): Queued[] {
  const actions = new Set(queue.map(({ event }) => event.id)).size;
  if (actions <= calm) return [...queue];
  const whole = new Set<Queued>();
  const kept = queue.filter((frame, i) => {
    const next = i ? told(frame, queue.slice(i + 1)) : undefined;
    if (next) whole.add(next);
    return !next;
  });
  let until = now;
  return kept.map((frame, i) => {
    const { full, duration } = frame, last = i === kept.length - 1;
    const short = Math.min(duration, last ? full : Math.max(leastMs, full * calm / actions));
    until += i ? short : Math.max(0, Math.min(duration, frame.until - now) - (duration - short));
    return { ...frame, duration: short, until, ...(whole.has(frame) && { whole: true as const }) };
  });
}

/** Prune only upcoming steps. Rebuilding the entire timeline from a
 * shortened target list would skip someone's save if a previous target hid.
 * An undo replaces the remaining steps, even an impact currently on screen. */
export function schedule(previous: readonly Queued[], events: readonly CombatEvent[], incoming: CombatEvent | undefined, now: number, more = false, together = false) {
  const allowed = new Map(events.map(event => [event.id, event]));
  const queue: Queued[] = [];
  let until = now;
  for (const frame of previous) {
    const event = allowed.get(frame.event.id);
    if (!event || frame.until <= now || event.id === incoming?.id && !more) continue;
    const targets = frame.targets.filter(t => event.results.some(r => r.id === t.id));
    if (frame.targets.length && !targets.length) continue;
    until += Math.min(frame.duration, frame.until - now);
    queue.push({ ...frame, targets, event, until });
  }
  if (incoming) for (const frame of sequence(incoming, together)) {
    if (more && !frame.after) continue;
    until += frame.duration;
    queue.push({ ...frame, event: incoming, until, full: frame.duration });
  }
  return hurry(queue, now);
}

export function playback(feed: { queue: readonly Queued[] }, now: number) {
  return feed.queue.find(frame => frame.until > now);
}
