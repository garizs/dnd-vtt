import { useEffect, useState } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { RestKind } from '@vtt/shared/table/rest.ts';
import { msg } from './i18n.ts';

type Rest = NonNullable<View['rest']>;

/* A rest as the GM and the television tell about it. */

export const restNames: Record<RestKind, string> = { short: msg('Короткий отдых'), long: msg('Долгий отдых') };
/** While the group agrees or chooses. Before it there is nothing to show, after it nothing to wait for. */
export const restOpen = (rest?: Rest): rest is Rest & { phase: 'gather' | 'rest' } => rest?.phase === 'gather' || rest?.phase === 'rest';

/** Whoever stays without a rest is not awaited and not counted. */
export function restCount({ phase, heroes }: Rest): { ready: number; all: number } {
  const taking = heroes.filter(hero => hero.state !== 'out');
  return { ready: taking.filter(({ state }) => state === 'done' || (phase === 'gather' && state === 'ready')).length, all: taking.length };
}

/** The end of a rest that this screen has seen coming. A screen opened later has nothing to tell.
 * held: something more important is over it, and its time has not begun. */
export function useRestEnd(rest: Rest | undefined, lasts: number, held = false): boolean {
  const end = rest && !restOpen(rest) ? rest.id : undefined, [told, tell] = useState(end);
  const fresh = end !== undefined && end !== told;
  useEffect(() => {
    if (!fresh || held) return;
    const timer = window.setTimeout(() => tell(end), lasts);
    return () => window.clearTimeout(timer);
  }, [fresh, end, held, lasts]);
  return fresh;
}
