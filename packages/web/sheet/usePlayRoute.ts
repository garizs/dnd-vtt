import { useEffect, useMemo, useState } from 'react';
import type { MovePlan } from '../../shared/src/table/movement.ts';
import { sameCell, type Cell, type Command, type Token, type View } from '../../shared/src/table/protocol.ts';
import type { Send } from '../src/table/connection.ts';
import { planOf, routeTo } from '../src/table/hero-walk.ts';
import { useRouteCheck } from '../src/table/route-check.ts';
import { reliefWords, type ReliefWay } from '../src/table/ReliefInk.tsx';
import { ru } from '../src/table/ru.ts';

export type PlayRoute = {
  /** The hero's own movement: what is left and where it reaches. */
  plan: MovePlan;
  /** danger: no way there but through a place that strikes. */
  cells: { move: Cell[]; risk: Cell[]; danger: Cell[] };
  /** The way drawn on the map: a risky one, a burning one and one that is too long wait for a word, one already sent waits for the GM and has no command. */
  going?: { plan: MovePlan; risk: boolean; /** The feet that are missing. */ over?: number; /** The edge that makes it so long. */ edge?: string; command?: Command };
  /** The cell the player has pointed at, refused or waiting for a word: the relief is drawn for it. */
  way?: ReliefWay;
  walk(at: Cell): void; clear(): void;
};

/** Somebody or something strikes on this way or the feet are too few, so the player is asked first. */
const waits = ({ command, risk, over, plan }: ReturnType<typeof routeTo>) => !!command && (risk || over > 0 || plan.hazards.length > 0);

/** The way of the hero on a phone, with a sheet or without. free: the map is there for walking now. */
export function usePlayRoute({ view, me, free, send, disabled, say }: {
  view: View; me: Token; free: boolean; send: Send; disabled: boolean; say(text: string): void;
}): PlayRoute {
  const [route, setRoute] = useState<Cell>(), [denied, deny] = useState<Cell>();
  const clear = () => { setRoute(undefined); deny(undefined); };
  // The chosen way belongs to the former moment and to the former place.
  useEffect(clear, [view.turn, view.initiative?.round, view.muster?.call, me.x, me.y]);
  const pending = view.pendingMove?.id === me.id ? view.pendingMove : undefined;
  const plan = useMemo(() => planOf(view), [view]);
  const far = useMemo(() => {
    const next = free && route ? routeTo(view, route) : undefined;
    return next?.over ? next : undefined;
  }, [view, free, route]);
  // The cells that are risky have been named only as far as the feet reach.
  const { command: long } = far ?? {};
  const check = useRouteCheck(long && { type: 'checkRoute', id: me.id, at: long.at, waypoints: [], revision: long.revision!, initiativeRevision: long.initiativeRevision!,
    preview: { path: long.preview!.path, cost: long.preview!.cost } }, view, send, disabled);
  const going = useMemo((): PlayRoute['going'] => {
    if (!free || !route) return pending && { plan: planOf(view, pending.at, pending.waypoints), risk: true };
    // While the question is open the lava may go, or the way may be closed: then there is nothing to ask about.
    if (far) return { ...far, edge: reliefWords(view, me, route, far.plan.path?.cells), risk: check.risk, command: check.waiting ? undefined : { ...far.command!, preview: { ...far.command!.preview!, risk: check.risk } } };
    const next = routeTo(view, route);
    return waits(next) ? next : undefined;
  }, [view, me, free, route, pending, far, check.risk, check.waiting]);
  useEffect(() => { if (free && !going) setRoute(undefined); }, [free, going]);
  const end = going?.plan.path?.cells.at(-1) ?? (free ? denied : undefined);
  const way = useMemo(() => end && { actor: me, at: { x: end.x, y: end.y } }, [me, end?.x, end?.y]);
  const cells = useMemo(() => {
    const cells: PlayRoute['cells'] = { move: [], risk: [], danger: [] };
    // Outside a fight nobody counts feet, so there is no edge to show.
    if (!free || !view.initiative) return cells;
    const risky = new Set(view.riskyCells), dangerous = plan.dangerous();
    for (const [key, { at }] of plan.reachable) if (!sameCell(at, me)) cells[dangerous.has(key) ? 'danger' : risky.has(key) ? 'risk' : 'move'].push(at);
    return cells;
  }, [view.riskyCells, view.initiative, plan, free, me]);
  function walk(at: Cell) {
    if (check.retry && route && sameCell(at, route)) return check.retry();
    clear();
    if (disabled || sameCell(at, me)) return;
    const next = routeTo(view, at);
    if (waits(next)) setRoute(at);
    else if (next.command) send(next.command);
    else {
      deny(at);
      say(next.reason ?? ru.blocked);
    }
  }
  return { plan, cells, going, way, walk, clear };
}
