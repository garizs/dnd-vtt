import type { CombatEvent } from '../../../shared/src/table/combat-result.ts';
import type { View } from '../../../shared/src/table/protocol.ts';
import { schedule } from './DisplaySequence.ts';

type Feed = {
  session: object;
  events: readonly CombatEvent[];
  received: ReadonlyMap<string, number>;
  queue: ReturnType<typeof schedule>;
};
const feeds = new WeakMap<View, Feed>();
const empty = (): Feed => ({ session: {}, events: [], received: new Map(), queue: [] });
const limit = 24;

/** One inbox per socket and projection. React may batch two views even
 * though a combat event is sent in only one of them. Keep it off the wire,
 * out of saved characters and isolated from the GM's other projections. */
function inbox(role: 'gm' | 'play' | 'display') {
  let scene: string | undefined;
  let feed = empty();
  return (view?: View) => {
    const closed = !view || (role !== 'gm' && (view.paused || view.curtain || view.presentation || view.fogged));
    const active = role === 'gm' ? view?.activeId ?? view?.locationId : view?.locationId;
    if (closed || scene !== active) feed = empty();
    scene = active;
    if (closed) {
      if (view) feeds.set(view, feed);
      return;
    }
    if (!feed.events.length && !view.outcome) {
      feeds.set(view, feed);
      return;
    }

    // Prune the queue on *every* received frame, including frames React
    // never renders. Reopening a door cannot resurrect an earlier effect.
    const visible = new Set(view.tokens.filter(t => !t.hidden).map(t => t.id));
    function allowed(event: CombatEvent): CombatEvent[] {
      if (role === 'gm') return [event];
      if ((role === 'display' && event.private) || !visible.has(event.actor)) return [];
      const results = event.results.filter(target => visible.has(target.id));
      if (results.length === event.results.length) return [event];
      return results.length ? [{ ...event, results }] : [];
    }
    const incoming = view.outcome;
    let events = feed.events.flatMap(allowed);
    let added: CombatEvent | undefined;
    if (incoming) {
      const prior = events.find(item => item.id === incoming.id);
      if (!prior || incoming.undone && !prior.undone) {
        [added] = allowed(incoming);
        events = events.filter(item => item.id !== incoming.id);
        if (added) events.push(added);
        if (events.length > limit) {
          // Trim history only. A burst may still be playing its first event.
          const now = Date.now();
          const playing = new Set(feed.queue.filter(frame => frame.until > now).map(frame => frame.event.id));
          events = events.filter((event, i) => i >= events.length - limit || playing.has(event.id));
        }
      }
    }
    if (events.length !== feed.events.length || events.some((event, i) => event !== feed.events[i])) {
      const now = Date.now();
      const received = new Map(events.map(event =>
        [event.id, event === added ? now : feed.received.get(event.id) ?? now]));
      const queue = role === 'display' ? schedule(feed.queue, events, added, now) : [];
      feed = { session: feed.session, events, received, queue };
    }
    feeds.set(view, feed);
  };
}

export function createCombatFeeds(role: 'gm' | 'play' | 'display') {
  const primary = inbox(role);
  const preview = inbox('display');
  return (view: View) => {
    primary(view);
    if (role === 'gm') preview(view.curtain || view.presentation ? undefined : view.live ?? view.preview);
  };
}

export function combatFeed(view: View): Feed {
  // Projections rendered directly, outside the websocket hook.
  if (!feeds.has(view)) createCombatFeeds(view.activeId ? 'gm' : view.self ? 'play' : 'display')(view);
  return feeds.get(view) ?? empty();
}
