import { useSyncExternalStore } from 'react';

/* Where the GM is in the preparation, in the address of the window: /gm?prep=bestiary&mob=wolf. «Назад» of the browser and
 * a reload lead to the same place. The fight goes on meanwhile: the preparation only covers it in this one window. */

const pages = ['scenes', 'mobs', 'bestiary', 'scene', 'lobby'] as const;
export type PrepPage = typeof pages[number];
export type PrepAddress = { page: PrepPage; /** The open scene or creature. A mob with a scene: the editor of the mob leads back to that scene. */ scene?: string; mob?: string; /** A figure of the open scene, with its panel. */ figure?: string };
const known = (value: string | null): value is PrepPage => pages.some(page => page === value);

export function readPrep(search: string): PrepAddress | undefined {
  const query = new URLSearchParams(search), page = query.get('prep'), scene = query.get('scene'), mob = query.get('mob'), figure = query.get('figure');
  return known(page) ? { page, ...(scene && { scene }), ...(mob && { mob }), ...(figure && { figure }) } : undefined;
}
/** The same address with another place in it. Everything else there stays. */
export function prepUrl(href: string, at?: PrepAddress): string {
  const url = new URL(href);
  for (const name of ['prep', 'scene', 'mob', 'figure']) url.searchParams.delete(name);
  if (at) {
    url.searchParams.set('prep', at.page);
    if (at.scene) url.searchParams.set('scene', at.scene);
    if (at.mob) url.searchParams.set('mob', at.mob);
    if (at.figure) url.searchParams.set('figure', at.figure);
  }
  return url.pathname + url.search + url.hash;
}

const listeners = new Set<() => void>();
function listen(changed: () => void) {
  listeners.add(changed);
  addEventListener('popstate', changed);
  return () => {
    listeners.delete(changed);
    removeEventListener('popstate', changed);
  };
}
/** replace: a step inside one page, which «Назад» passes over. */
function go(at?: PrepAddress, replace = false) {
  const url = prepUrl(location.href, at);
  if (url === location.pathname + location.search + location.hash) return;
  history[replace ? 'replaceState' : 'pushState'](history.state, '', url);
  listeners.forEach(changed => changed());
}
/** The page the GM has left last: the door leads there again. The lobby and a figure of the table have doors of their own. */
let last: PrepAddress = { page: 'scenes' };
export function openPrep(at: PrepAddress = last, replace = false) {
  if (at.page !== 'lobby' && !at.figure) last = at;
  go(at, replace);
}
export const closePrep = () => go();
/** From a window over the page. The window has a step of «Назад» of its own and takes it back when it closes: a page opened
 * or left before that would be taken back instead of it. */
export function afterWindow(act: () => void) {
  const next = () => {
    removeEventListener('popstate', next);
    clearTimeout(late);
    act();
  };
  // Without the history of the browser no step comes.
  const late = setTimeout(next, 400);
  addEventListener('popstate', next);
}
export const openPrepAfter = (at: PrepAddress) => afterWindow(() => openPrep(at));

export function usePrep(): PrepAddress | undefined {
  return readPrep(useSyncExternalStore(listen, () => location.search, () => ''));
}
