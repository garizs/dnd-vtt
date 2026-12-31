import type { FieldFx } from '@garizs/dnd-ui/play';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { combatFeed } from '../table/DisplayFeed.ts';
import { sequence } from '../table/DisplaySequence.ts';
import { facesOf } from '../table/roll-faces.ts';
import { uiLabels } from '../table/ui-labels.ts';
import { fieldFx } from '../tv/tv-event.ts';
import { armorOf } from './journal.ts';

/* What a blow, a breath or a save has done, over the figures on the map of the GM. The steps are those of the shared
 * screen, but no figure waits for another, and a roll stands beside its threshold: only the GM may see that. */

/** Milliseconds. The numbers come after the roll and leave together with it. On the same figure one roll gives way
 * to the next after a turn. */
const lead = 700, life = 2600, turn = 1600;

/** One roll over one figure and what it has cost. */
export type Play = { event: string; token: string; from: number; signs: readonly FieldFx[] };

/** The word of the shared screen with the numbers of the GM. */
function compared(sign: FieldFx, roll: CombatRoll | undefined, need: number | undefined): FieldFx {
  if (sign.kind !== 'stamp' || !sign.outcome || !roll) return sign;
  const { id, outcome, good } = sign, { total } = roll, face = facesOf(roll).find(one => one.d === 20 && !one.dropped)?.v;
  // Many save at once and side by side, so a save takes less room.
  if (face !== undefined && (outcome === 'ok' || outcome === 'fail')) return { id, kind: 'save', ok: good, face, total, ...(need !== undefined && { need }) };
  // The number against the armor of the target says nothing of an image.
  if (sign.text && outcome === 'miss') return { ...sign, text: sign.text + ' ' + total };
  // A natural 20 or 1 does not ask the armor, and an armor that has changed since is not known.
  const word = sign.text ?? uiLabels.outcome[outcome], fair = need !== undefined && total >= need === good;
  return { ...sign, text: fair ? `${outcome === 'crit' ? word + ' ' : ''}${total} ${good ? '≥' : '<'} ${need}` : word + ' ' + total };
}

/** Every roll begins anew, the numbers belong to the roll before them. */
function playsOf(view: View, event: CombatEvent): Pick<Play, 'token' | 'signs'>[] {
  return event.results.flatMap((row, i) => {
    // Two rays may strike the same figure. A roll hidden from the players is not hidden from the GM.
    const nth = event.results.slice(0, i).filter(one => one.id === row.id).length;
    const alone: CombatEvent = { ...event, id: [event.id, 'gm', nth].join('/'), private: undefined, results: [row] };
    const steps = sequence(alone), plays: FieldFx[][] = [];
    for (const step of [...steps.filter(one => !one.after), ...steps.filter(one => one.after)]) {
      const { save, dc } = step.after ? row.after! : row;
      for (const sign of fieldFx({ ...step, event: alone, until: 0 }).get(row.id) ?? []) {
        const last = plays.at(-1);
        if (sign.kind === 'number' && last) last.push(sign);
        else plays.push([step.kind === 'attack' ? compared(sign, row.attack, armorOf(view, row)) : compared(sign, step.kind === 'check' ? row.check : save, dc)]);
      }
    }
    return plays.map(signs => ({ token: row.id, signs }));
  });
}

/** The plays after one more event. at: when it came. An action that waited for an answer comes again, complete:
 * what has been shown stays as it was. What is taken back goes off at once. */
export function told(plays: readonly Play[], view: View, event: CombatEvent, at: number): Play[] {
  if (event.undone) return plays.filter(play => play.event !== event.id);
  const next = [...plays], known = new Set(plays.flatMap(play => play.signs.map(sign => sign.id)));
  for (const { token, signs } of playsOf(view, event)) {
    const fresh = signs.filter(sign => !known.has(sign.id)), last = next.findLast(play => play.token === token);
    if (fresh.length) next.push({ event: event.id, token, signs: fresh, from: Math.max(at, last ? last.from + turn : at) });
  }
  return next;
}

/** What stands over the figures at a moment, and when that changes. */
export function overAt(plays: readonly Play[], now: number): { over: Map<string, readonly FieldFx[]>; next: number } {
  const over = new Map<string, readonly FieldFx[]>(), latest = new Map(plays.filter(play => play.from <= now).map(play => [play.token, play]));
  for (const [token, { from, signs }] of latest) {
    if (now < from + life) over.set(token, now < from + lead && signs[0]!.kind !== 'number' ? signs.slice(0, 1) : signs);
  }
  return { over, next: Math.min(...plays.flatMap(({ from }) => [from, from + lead, from + life]).filter(time => time > now)) };
}

const none: ReadonlyMap<string, readonly FieldFx[]> = new Map();

/** Signs by figure. live: the GM looks at the scene where it all happens. */
export function useOutcomes(view: View, live: boolean): ReadonlyMap<string, readonly FieldFx[]> {
  const { events, received } = combatFeed(view);
  // Taken after the feed: whatever is in it already has happened before the screen was opened.
  const [opened] = useState(() => Date.now()), [, again] = useReducer((n: number) => n + 1, 0);
  const kept = useRef<{ events: readonly CombatEvent[]; plays: readonly Play[] }>({ events: [], plays: [] });
  if (kept.current.events !== events) {
    const before = kept.current.events;
    let plays = kept.current.plays.filter(play => events.some(event => event.id === play.event));
    for (const event of events) if (!before.includes(event)) {
      const at = received.get(event.id)!;
      // An old one is only remembered.
      plays = told(plays, view, event, at > opened ? at : 0);
    }
    kept.current = { events, plays };
  }
  const { over, next } = overAt(kept.current.plays, Date.now()), signs = JSON.stringify([...over]);
  useEffect(() => {
    if (next === Infinity) return;
    const timer = window.setTimeout(again, Math.max(0, next - Date.now()) + 10);
    return () => window.clearTimeout(timer);
  }, [next]);
  // The figures are drawn again only when the signs change.
  return useMemo(() => live && signs !== '[]' ? new Map(JSON.parse(signs)) : none, [signs, live]);
}
