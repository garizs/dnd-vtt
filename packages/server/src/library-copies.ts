import { dirname, join } from 'node:path';
import type { Desk } from './desk.ts';
import { backgroundPoint } from './point-store.ts';
import { passSecond } from './save-second.ts';

/* The creatures and reliefs of the GM and the list of campaigns, copied apart from the campaigns: a return to a save leaves them as they are. */

const delay = 60_000;
/** changed: there may be something without a copy, as after every launch. */
type State = { changed: boolean; timer?: NodeJS.Timeout; task?: Promise<void> };
const states = new WeakMap<Desk, State>();
function of(desk: Desk) {
  let state = states.get(desk);
  if (!state) states.set(desk, state = { changed: true });
  return state;
}

/** Now, if anything has changed since the last copy. */
export function copyLibrary(desk: Desk): Promise<void> {
  const state = of(desk);
  return state.task ??= (async () => {
    while (state.changed) {
      state.changed = false;
      clearTimeout(state.timer);
      state.timer = undefined;
      const { warning, damaged } = await backgroundPoint({ kind: 'library', file: desk.file, folder: join(dirname(desk.file), 'autosaves', 'library'), game: 'library' });
      if (!warning) continue;
      // The next change, the next pass or the next launch tries again.
      console.error(warning, 'library');
      if (damaged) desk.broken({ errcode: 11 });
      state.changed = true;
      return;
    }
  })().finally(() => { state.task = undefined; });
}

/** A creature, a relief or the list of campaigns is another one now. The minute is counted from the first change. */
export function libraryChanged(desk: Desk): void {
  if (desk.file === ':memory:') return;
  const state = of(desk);
  state.changed = true;
  state.timer ??= setTimeout(() => {
    state.timer = undefined;
    // Closed meanwhile: the last copy has been made by then.
    if (desk.home().db.isOpen) void copyLibrary(desk).then(() => passSecond(desk));
  }, delay).unref();
}
