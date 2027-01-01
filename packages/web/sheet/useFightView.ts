import { useEffect, useState } from 'react';
import type { View } from '../../shared/src/table/protocol.ts';

/** What the sheet goes by about the fight. A frame without the map does not tell whether one is on, so the last frame
 * with the map holds good until the map is back. Only a rest in progress says that there is none: a fight would have
 * broken it, see settleRest. view: the last one the table has sent to this very hero, without it all is forgotten. */
export function useFightView(view?: View): View | undefined {
  const [known, keep] = useState<View>();
  const phase = view?.rest?.phase, resting = phase === 'gather' || phase === 'rest';
  const fight = view?.paused && !resting ? known ?? view : view;
  useEffect(() => keep(fight), [fight]);
  return fight;
}
