import { useEffect, useState } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';

/** Opens the window for the television and tells when it has not appeared. noopener always returns null: a display that has
 * joined the table, not a reference to the window, confirms it. */
export function useDisplayWindow({ displays = 0, displayKey }: Pick<View, 'displays' | 'displayKey'>) {
  const [opening, setOpening] = useState<{ previous: number }>(), [blocked, setBlocked] = useState(false), link = '/display#' + displayKey;
  useEffect(() => {
    if (!opening) return;
    if (displays > opening.previous) {
      setOpening(undefined);
      setBlocked(false);
      return;
    }
    const timer = window.setTimeout(() => setBlocked(true), 4000);
    return () => window.clearTimeout(timer);
  }, [opening, displays]);
  return {
    link, blocked,
    open() {
      setOpening({ previous: displays });
      setBlocked(false);
      window.open(link, '_blank', 'popup,noopener,noreferrer,width=1280,height=720');
    },
    /** The link of the message opens a tab by itself. */
    tab() { setBlocked(false); setOpening({ previous: displays }); },
    dismiss() { setBlocked(false); setOpening(undefined); },
  };
}
