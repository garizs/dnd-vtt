import { useSyncExternalStore } from 'react';

function media(query: string) {
  const list = () => globalThis.matchMedia?.(query), now = () => !!list()?.matches;
  function subscribe(tell: () => void) {
    const asked = list();
    asked?.addEventListener('change', tell);
    return () => asked?.removeEventListener('change', tell);
  }
  return () => useSyncExternalStore(subscribe, now, () => false);
}
export const useStill = media('(prefers-reduced-motion: reduce)'), useUpright = media('(orientation: portrait)'),
  /** A phone held upright: the panels of the battle screen lie along the bottom, see play-upright.css of the library. */
  useUprightPhone = media('(orientation: portrait) and (max-width: 567px)');
