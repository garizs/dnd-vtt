import { useState, useEffect, useRef } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';

const storage = 'dnd.gm.lead.v1';
type Lead = { hero: string | null; moment: string };
function kept(moment: string): string | null | undefined {
  try {
    const last = JSON.parse(sessionStorage.getItem(storage) ?? 'null') as Lead | null;
    return last?.moment === moment ? last.hero : undefined;
  } catch { /* This screen only. */ }
}
/** The hero the GM acts for until the end of this turn, also past a page opened anew.
 * null: the one the fight goes on without has been given back, on this screen only. */
export function useLead(view: View) {
  const moment = [view.locationId, view.turn, view.initiative?.round].join('/'), [taking, take] = useState(() => view.turn ? kept(moment) : undefined), begun = useRef(moment);
  useEffect(() => {
    if (begun.current !== moment) {
      begun.current = moment;
      take(undefined);
    }
  }, [moment]);
  useEffect(() => {
    try {
      if (taking === undefined) sessionStorage.removeItem(storage);
      else sessionStorage.setItem(storage, JSON.stringify({ hero: taking, moment } satisfies Lead));
    } catch { /* This screen only. */ }
  }, [taking, moment]);
  return [taking, take] as const;
}
