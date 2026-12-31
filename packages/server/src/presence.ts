import type { WebSocket } from 'ws';

/* Who is on the line. It lives in the memory of the process and never enters a campaign. The rest, the
 * notices and the pause of a fight ask here, and this file knows nothing about any of them. */

/** What a part of the table may ask. */
export type Phones = {
  /** At least one phone holds this hero, or the last one has been lost for less than the delay. */
  here(id: string): boolean;
  /** At least one phone holds this hero right now. */
  linked(id: string): boolean;
  /** A phone has come since the program was started, and has not been lost for longer than the delay. */
  seen(id: string): boolean;
};
type Line = {
  linked: boolean; here: boolean;
  /** A phone has come in this run. Without it a line is only waited for. */
  met?: true;
  timer?: NodeJS.Timeout;
};

/** changed is called only for good: whoever comes back within the delay has never been away. A hero who has a
 * seat but no phone yet counts as one just lost, so a restart is a break for everybody and not an absence.
 * A seat taken away by the GM is not a loss either: such a hero is forgotten without a word. */
export function createPresence(changed: (id: string, here: boolean) => void, delay = 10_000) {
  const lines = new Map<string, Line>();
  let closed = false;
  function forget(id: string) {
    clearTimeout(lines.get(id)?.timer);
    lines.delete(id);
  }
  /** Another campaign has other heroes. */
  function reset() { for (const id of lines.keys()) forget(id); }
  /** seats: heroes a phone has the key of. phones: the hero of each connected phone. Call after any change of either.
   * gone: who has been known as lost before the start. They get no new delay, and nobody is told about them again. */
  function sync(seats: Iterable<string>, phones: Iterable<string>, gone?: Iterable<string>) {
    // The sockets may close later than the table does.
    if (closed) return;
    const known = new Set(seats), linked = new Set(phones), lost = new Set(gone), came: string[] = [];
    for (const id of lines.keys()) if (!known.has(id)) forget(id);
    for (const id of known) {
      const line = lines.get(id);
      if (linked.has(id)) {
        if (line?.linked) continue;
        clearTimeout(line?.timer);
        lines.set(id, { linked: true, here: true, met: true });
        if (!line?.here) came.push(id);
      } else if (!line && lost.has(id)) lines.set(id, { linked: false, here: false });
      else if (!line || line.linked) {
        const breaking: Line = { linked: false, here: true, met: line?.met };
        breaking.timer = setTimeout(() => {
          breaking.here = false;
          changed(id, false);
        }, delay).unref();
        lines.set(id, breaking);
      }
    }
    for (const id of came) changed(id, true);
  }
  const seen = ({ here, met }: Line) => here && !!met;
  return {
    sync, reset,
    /** How many heroes are really there. Right after a start nobody is, though here() still says yes. */
    online: () => [...lines.values()].filter(seen).length,
    seen(id: string) {
      const line = lines.get(id);
      return !!line && seen(line);
    },
    /** The table stops, nobody has left: a line that ends after this must not write a lost phone into the campaign. */
    close() {
      closed = true;
      for (const { timer } of lines.values()) clearTimeout(timer);
    },
    here: (id: string) => !!lines.get(id)?.here,
    linked: (id: string) => !!lines.get(id)?.linked,
  };
}

/** A phone that has left the network closes nothing, and the system keeps such a line open for many minutes.
 * The browser answers a ping by itself, so a silent round means nobody is there. Returns how to stop. */
export function watchLines(phones: () => Iterable<Pick<WebSocket, 'readyState' | 'ping' | 'once' | 'terminate'>>, every = 5000) {
  const asked = new WeakSet<object>();
  const timer = setInterval(() => {
    for (const phone of phones()) {
      // One that has said goodbye would otherwise hang for half a minute waiting for the network to end it.
      if (phone.readyState !== 1 || asked.has(phone)) phone.terminate();
      else {
        asked.add(phone);
        phone.once('pong', () => asked.delete(phone));
        phone.ping();
      }
    }
  }, every).unref();
  return () => clearInterval(timer);
}
