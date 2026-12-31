import type { FieldFx } from '@garizs/dnd-ui/play';
import type { PlayBattleProps } from '@garizs/dnd-ui/PlayBattle';
import { prefersReducedMotion } from '@garizs/dnd-ui/RolledDice';
import { useEffect, useReducer, useRef, useState } from 'react';
import type { CombatEvent } from '../../shared/src/table/combat-result.ts';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import { combatFeed } from '../src/table/DisplayFeed.ts';
import { useToldView, type Telling } from '../src/table/told.ts';
import { captionOf, flightOf, inTheAir, landedAt, platedAt, playEvent, saidOf, signsAt, turnOf, untoldAt, type Played } from './play-events.ts';
const fresh = 2000;

/** Plates whose dice have landed on this page. A screen opened again must not throw them once more. */
const landed = new Set<string>();
/** A busy phone lets the dice fly longer. After this time nobody draws them: the choice of a target has taken their place. */
const lost = 1000;

/** at: when the event came. from: the moment its signs are counted from, the landing of the dice if there were any. */
type Shown = { event: CombatEvent; played: Played; at: number; from: number; plate: string; moment: string };
export type News = {
  /** The view as far as the dice have told it. For drawing only. */
  told: View;
  fx: ReadonlyMap<string, readonly FieldFx[]>; roll?: PlayBattleProps['roll'];
  /** The dice of the plate are still in the air. */
  rolling: boolean;
  /** What the plate is about. */
  plated?: CombatEvent;
  /** An action of this very turn that waits for somebody's answer. */
  waiting?: CombatEvent;
  /** What has just come. plated: its roll is on the plate. */
  recent: { event: CombatEvent; plated: boolean }[];
};

/** What the battle screen shows of the events of the socket. After a new connection the inbox is empty,
 * so nothing old is played again. saving: the death save of the own hero is in the air. */
export function usePlayed(view: View, saving?: string): News {
  const { events, received } = combatFeed(view), still = prefersReducedMotion();
  const known = useRef(new WeakMap<CombatEvent, Shown>()), open = useRef(new Set<string>());
  const [, again] = useReducer((n: number) => n + 1, 0);
  const moment = turnOf(view);
  const now = Date.now();
  // The dice roll again for every new array of faces, so an event is laid out once.
  const all = events.map(event => {
    const before = known.current.get(event);
    if (before) return before;
    const more = !event.waiting && open.current.has(event.id), at = received.get(event.id) ?? now;
    if (event.waiting) open.current.add(event.id);
    const shown = { event, at, from: at, moment, played: playEvent(view, event, at, more), plate: event.id + (more ? '/after' : '') };
    known.current.set(event, shown);
    return shown;
  });

  const fx = new Map<string, FieldFx[]>(), tellings: Telling[] = [], live = all.filter(({ played }) => played.until > now);
  const top = platedAt(all, view, now), roll = top?.played.roll;
  const animate = !!top && !still && !!roll?.faces?.length && !roll.physical && !landed.has(top.plate);
  let next = Math.min(...live.map(({ played }) => played.until));
  for (const shown of live) {
    const { played, from, plate } = shown, flying = animate && shown === top;
    const signs = signsAt(flying ? inTheAir(played) : played, now - from);
    next = Math.min(next, from + signs.next);
    for (const [id, list] of signs.fx) fx.set(id, [...fx.get(id) ?? [], ...list]);
    // With reduced motion no dice fly, so the outcome has nothing to wait for.
    if (still) continue;
    const untold = untoldAt(played, now - from, flying);
    next = Math.min(next, from + untold.next);
    tellings.push({ key: plate, ids: untold.ids, study: flying && shown.event.results.some(row => row.opened) });
  }
  if (saving && view.self) tellings.push({ key: saving, ids: [view.self] });
  const told = useToldView(view, tellings);
  // A roll that has made way for another one does not fall again when that one is gone.
  useEffect(() => { for (const shown of live) if (shown !== top && shown.played.roll) landed.add(shown.plate); });
  useEffect(() => {
    if (next === Infinity) return;
    const timer = window.setTimeout(again, Math.max(0, next - Date.now()) + 10);
    return () => window.clearTimeout(timer);
  }, [next]);

  function land() {
    if (!top) return;
    if (animate && !landed.has(top.plate)) {
      const now = Date.now();
      top.played = landedAt(top.played, top.from, now);
      top.from = now;
    }
    landed.add(top.plate);
    again();
  }
  useEffect(() => {
    if (!animate) return;
    const timer = window.setTimeout(land, flightOf(top.played) + lost);
    return () => window.clearTimeout(timer);
  }, [animate, top?.plate]);

  return {
    told, fx, rolling: animate,
    ...(top && roll && { plated: top.event, roll: { roll, animate, landed: !animate, chosen: { label: (!animate && saidOf(top.event)) || captionOf(view, top.event), ...(top.event.art && { art: top.event.art }) }, land } }),
    // The action taken back is still marked as waiting, and nobody is waited for.
    waiting: all.findLast(({ event, moment: then }) => event.waiting && !event.undone && then === moment)?.event,
    recent: all.filter(({ at }) => now - at < fresh).map(({ event, played }) => ({ event, plated: !!played.roll })),
  };
}

/** «Мира · Усыпление»: another hero has done what the GM settles by hand, so no sign over a figure tells of it. */
export function useNamed(view: View, me: Token, { recent }: News, say: (text: string) => void) {
  const heard = useRef(new WeakSet<CombatEvent>());
  useEffect(() => {
    for (const { event } of recent) if (event.named && !event.undone && event.actor !== me.id && !heard.current.has(event)) {
      heard.current.add(event);
      say(captionOf(view, event));
    }
  });
}

/** The answers of the GM about intentions this page has told of already, by hero and creature. It outlives the map: whoever has gone
 * to the sheet hears the answer on the way back. A page opened anew begins with what it finds, so nothing old is told again. */
const answered = new Map<string, number>();
/** Longer than other toasts: a name and the GM's own words are to be read, and then tapped. */
const answerLife = 5000;

/** «Ветеран · Атакует: Лев» for whoever has asked about the intention and has closed the study since. A tap opens it again.
 * looked: the study that is open, there the words appear by themselves. covered: a window lies over the toasts, and the answer waits. */
export function useMoods(view: View, looked: string | undefined, covered: boolean, look: (id: string) => void): { text: string; onTap(): void } | undefined {
  const [said, say] = useState<string>();
  useEffect(() => {
    if (covered) return;
    for (const id of Object.keys(view.studies ?? {})) {
      const key = view.self + ':' + id, before = answered.get(key), at = view.moods?.[id] ?? 0;
      // An answer that has been taken back does not come for the second time.
      answered.set(key, Math.max(at, before ?? 0));
      if (before !== undefined && at > before) say(id === looked ? undefined : id);
    }
  }, [view, covered]);
  useEffect(() => { if (looked && said === looked) say(undefined); }, [looked]);
  const at = said && view.moods?.[said];
  useEffect(() => {
    if (!at) return;
    const timer = window.setTimeout(() => say(undefined), answerLife);
    return () => window.clearTimeout(timer);
  }, [said, at]);
  const name = view.tokens.find(token => token.id === said)?.name, mood = said && view.studies?.[said]?.mood;
  if (at && name && mood) return { text: name + ' · ' + mood, onTap: () => look(said) };
}
