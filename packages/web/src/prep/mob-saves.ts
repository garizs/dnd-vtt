import { libraryClient, LibraryError, libraryInput, type LibraryInput, type OwnMobItem, type StuckMob } from '@vtt/shared/table/library.ts';
import { libraryFetch } from '../table/connection.ts';

/* The edits of the GM's own mobs on their way to the library. An edit is on screen at once and is saved by itself; what is typed while
 * the answer is on its way goes with the next save. A lost connection loses nothing: the save is repeated until it is taken. Another
 * window may edit the same mob: both edits stay, and of one and the same number the last one does. */

export type MobClient = Pick<ReturnType<typeof libraryClient>, 'mob' | 'save'>;
/** link: no answer, tried again by itself. refused: the table has said why. gone: the mob has been deleted. */
export type Trouble = { kind: 'link' | 'gone' } | { kind: 'refused'; why: string };
type Step = { mob: OwnMobItem; key?: string; at: number };
export type MobLine = {
  /** What the GM sees. */ readonly mob: OwnMobItem;
  /** What the library has. */ readonly base: OwnMobItem;
  readonly past: readonly Step[]; readonly sending: boolean; readonly trouble?: Trouble;
  /** Sent, but the answer has been lost: any of these may be in the library already. */ readonly sent?: readonly LibraryInput[];
  /** Both windows have changed the same: this one was the last. */ readonly clash?: true;
};

// ── Two edits of one mob ──
const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
/** A field with undefined is a field that is not there. */
export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  return plain(a) && plain(b) && [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => equal(a[key], b[key]));
}
/** Where one field can be changed apart from its neighbours. Everything else is one value. */
type Parts = { readonly [key: string]: Parts | 'list' | undefined };
const parts: Parts = { recipe: { scores: {}, saves: {}, skills: {}, speeds: {}, senses: {}, acts: 'list' } };
const idOf = (x: unknown): string | undefined => plain(x) && plain(x.act) && typeof x.act.id === 'string' ? x.act.id : undefined;

const find = (list: unknown[], id: string | undefined) => id === undefined ? undefined : list.find(x => idOf(x) === id);

/** What this window and the library have in common after an answer has been lost: whatever is there just as it was sent is no one else's
 * edit. Part by part, because another window may have written over it already, and the library counts some fields by itself. */
function common(base: unknown, sent: unknown, theirs: unknown, inner: Parts | 'list' | undefined): unknown {
  if (equal(sent, theirs)) return theirs;
  if (inner === 'list' && Array.isArray(base) && Array.isArray(sent) && Array.isArray(theirs)) {
    const ids = [...new Set([...base, ...sent, ...theirs].map(idOf))];
    return ids.map(id => common(find(base, id), find(sent, id), find(theirs, id), undefined)).filter(x => x !== undefined);
  }
  if (inner && inner !== 'list' && plain(base) && plain(sent) && plain(theirs))
    return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(sent)])].map(key => [key, common(base[key], sent[key], theirs[key], inner[key])]));
  return base;
}
/** A mob the way the library writes it down: a name, for one, without the spaces around it. */
function written({ id, updatedAt, usedAt, ...input }: OwnMobItem): LibraryInput {
  const { data = input } = libraryInput.safeParse(input);
  return data;
}

function join(base: unknown, mine: unknown, theirs: unknown, inner: Parts | 'list' | undefined, clash: () => void): unknown {
  if (equal(mine, theirs) || equal(theirs, base)) return mine;
  if (equal(mine, base)) return theirs;
  if (inner === 'list' && Array.isArray(base) && Array.isArray(mine) && Array.isArray(theirs)) {
    const kept = mine.flatMap(x => {
      const was = find(base, idOf(x)), now = find(theirs, idOf(x));
      return was && !now && equal(x, was) ? [] : [now ? join(was, x, now, undefined, clash) : x];
    });
    // What the other window has added. What this one has thrown away stays away, unless it was changed there.
    return [...kept, ...theirs.filter(x => !find(mine, idOf(x)) && !(find(base, idOf(x)) && equal(find(base, idOf(x)), x)))];
  }
  if (inner && inner !== 'list' && plain(base) && plain(mine) && plain(theirs)) {
    const keys = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])];
    return Object.fromEntries(keys.flatMap(key => {
      const value = join(base[key], mine[key], theirs[key], inner[key], clash);
      return value === undefined ? [] : [[key, value]];
    }));
  }
  clash();
  return mine;
}
export function joined(base: OwnMobItem, mine: OwnMobItem, theirs: OwnMobItem): { mob: OwnMobItem; clash: boolean } {
  let clash = false;
  const stamp = { updatedAt: theirs.updatedAt, usedAt: theirs.usedAt };
  const mob = join({ ...base, ...stamp }, { ...mine, ...stamp }, theirs, parts, () => { clash = true; }) as OwnMobItem;
  return { mob, clash };
}

/** The library surely has what is on screen. */
const settled = ({ mob, base, sent }: MobLine) => !sent && equal(mob, base);
/** The last steps that Ctrl+Z takes back, and the pause after which typing begins a new one. */
const mostSteps = 100, pause = 900;
const retryAfter = 3000, saveAfter = 350, tries = 5;

export class MobSaves {
  #client: MobClient;
  #tell: (id: string) => void;
  #lines = new Map<string, MobLine>();
  #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #going = new Map<string, Promise<void>>();
  #listeners = new Set<() => void>();
  #version = 0;
  #saved = 0;
  #stuck: readonly StuckMob[] = [];

  /** tell: the other windows hear that a mob has been saved. */
  constructor(client: MobClient, tell: (id: string) => void = () => {}) {
    this.#client = client;
    this.#tell = tell;
  }
  listen = (changed: () => void) => {
    this.#listeners.add(changed);
    return () => { this.#listeners.delete(changed); };
  };
  /** Grows with every change: what React watches. */
  version = () => this.#version;
  /** Grows when the library itself has changed, so the list is read again. */
  saved = () => this.#saved;
  line = (id: string): MobLine | undefined => this.#lines.get(id);
  /** Figures on the maps that have stayed the former ones after the last save. */
  stuck = () => this.#stuck;
  /** The GM has read it. */
  dismiss() {
    this.#stuck = [];
    for (const [id, line] of this.#lines) if (line.clash) this.#lines.set(id, { ...line, clash: undefined });
    this.#said();
  }
  clashed = (): MobLine[] => [...this.#lines.values()].filter(({ clash }) => clash);
  /** Something is not in the library yet. */
  unsaved = (id?: string): boolean => (id === undefined ? [...this.#lines.values()] : [this.#lines.get(id)]).some(line => line && (line.sending || !settled(line)));
  /** Troubles of every mob, for the line over the pages: the editor may be closed already. */
  troubled = (): MobLine[] => [...this.#lines.values()].filter(({ trouble }) => trouble);

  #set(id: string, change: Partial<MobLine>) {
    const line = this.#lines.get(id);
    if (line) this.#lines.set(id, { ...line, ...change });
    this.#said();
  }
  #said() {
    this.#version++;
    this.#listeners.forEach(changed => changed());
  }
  #later(id: string, wait: number) {
    clearTimeout(this.#timers.get(id));
    this.#timers.set(id, setTimeout(() => void this.flush(id), wait));
  }

  /** The mob as the library has it now, with whatever has not been saved here yet. */
  async open(id: string): Promise<void> {
    try { this.#meet(await this.#client.mob(id)); } catch (error) {
      if (!(error instanceof LibraryError) || error.status !== 404) throw error;
      // Nothing of this window is lost with it.
      if (!this.unsaved(id)) {
        this.forget(id);
        throw error;
      }
      this.#set(id, { trouble: { kind: 'gone' } });
    }
  }
  /** A new one that has just come from the library. */
  take(mob: OwnMobItem) { this.#meet(mob); }
  /** own: the answer that the save itself has asked for. */
  #meet(theirs: OwnMobItem, own = false) {
    const { id } = theirs, line = this.#lines.get(id);
    if (!line) {
      this.#lines.set(id, { mob: theirs, base: theirs, past: [], sending: false });
      return this.#said();
    }
    // An answer that was asked for before the last save tells of the past.
    if (line.sending && !own || theirs.updatedAt < line.base.updatedAt) return;
    const base = (line.sent ?? []).reduce<unknown>((known, sent) => common(known, sent, theirs, parts), line.base) as OwnMobItem;
    const { mob, clash } = joined(base, line.mob, theirs);
    // Ctrl+Z takes back what was done in this window and leaves the other one alone.
    const past = line.past.map(step => ({ ...step, mob: joined(base, step.mob, theirs).mob }));
    // Whatever was sent for the former version has either been taken by now or never will be.
    const known = !!line.sent && theirs.updatedAt > line.base.updatedAt;
    this.#set(id, { mob, base: theirs, past, ...(clash && { clash: true }), ...(known && { sent: undefined }),
      // Deleted, and then brought back from a file.
      ...(line.trouble?.kind === 'gone' && { trouble: undefined }) });
    if (!own && !equal(mob, theirs)) this.#later(id, saveAfter);
    // The list and the other windows have not heard of that save either.
    if (known) this.touch(id);
  }

  /** key: edits of one field in a row, such as the letters of a name, are one step back. */
  edit(id: string, change: (mob: OwnMobItem) => OwnMobItem, key?: string) {
    const line = this.#lines.get(id), mob = line && change(line.mob);
    if (!line || !mob || equal(mob, line.mob)) return;
    const at = Date.now(), last = line.past.at(-1), same = !!key && last?.key === key && at - last.at < pause;
    const past = same ? [...line.past.slice(0, -1), { ...last, at }] : [...line.past, { mob: line.mob, key, at }].slice(-mostSteps);
    this.#set(id, { mob, past, clash: undefined, ...(line.trouble?.kind === 'refused' && { trouble: undefined }) });
    if (line.trouble?.kind !== 'gone') this.#later(id, saveAfter);
  }
  undo(id: string) {
    const line = this.#lines.get(id), step = line?.past.at(-1);
    if (!line || !step) return;
    const { updatedAt, usedAt } = line.base;
    this.#set(id, { mob: { ...step.mob, updatedAt, usedAt }, past: line.past.slice(0, -1), clash: undefined, ...(line.trouble?.kind === 'refused' && { trouble: undefined }) });
    if (line.trouble?.kind !== 'gone') this.#later(id, saveAfter);
  }

  /** Saves at once: the editor is being closed, or the GM presses «Повторить». */
  flush(id: string): Promise<void> {
    // A save on its way takes along whatever has been typed meanwhile.
    const going = this.#going.get(id) ?? this.#flush(id).finally(() => this.#going.delete(id));
    this.#going.set(id, going);
    return going;
  }
  async #flush(id: string): Promise<void> {
    clearTimeout(this.#timers.get(id));
    const line = this.#lines.get(id);
    if (!line || line.trouble?.kind === 'gone') return;
    if (settled(line)) { if (line.trouble) this.#set(id, { trouble: undefined }); return; }
    this.#set(id, { sending: true });
    const trouble = await this.#send(id);
    if (!this.#lines.has(id)) return;
    this.#set(id, { sending: false, trouble });
    if (trouble?.kind === 'link') this.#later(id, retryAfter);
    else if (!trouble && this.unsaved(id)) await this.#flush(id);
  }
  async #send(id: string): Promise<Trouble | undefined> {
    for (let i = 0; i < tries; i++) {
      const { mob, base } = this.#lines.get(id)!;
      try {
        const { updatedAt, usedAt, stuck = [] } = await this.#client.save({ ...mob, updatedAt: base.updatedAt });
        if (!this.#lines.has(id)) return;
        this.#set(id, { base: { ...mob, updatedAt, usedAt }, mob: { ...this.#lines.get(id)!.mob, updatedAt, usedAt }, sent: undefined });
        this.#stuck = stuck;
        this.touch(id);
        return;
      } catch (error) {
        if (!(error instanceof LibraryError) || error.status >= 500) {
          const sent = this.#lines.get(id)?.sent ?? [], last = written(mob);
          if (!sent.some(x => equal(x, last))) this.#set(id, { sent: [...sent, last] });
          return { kind: 'link' };
        }
        if (error.status === 404) return { kind: 'gone' };
        if (error.status !== 409) return { kind: 'refused', why: error.message };
      }
      // Another window was first, or the answer to the last save has been lost on its way: the same edit goes on top of what is there.
      try {
        const theirs = await this.#client.mob(id);
        if (!this.#lines.has(id)) return;
        this.#meet(theirs, true);
        if (settled(this.#lines.get(id)!)) return;
      } catch (error) { return { kind: error instanceof LibraryError && error.status === 404 ? 'gone' : 'link' }; }
    }
    return { kind: 'link' };
  }

  /** What has not been saved goes away with its line. */
  forget(id: string) {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
    this.#lines.delete(id);
    this.#said();
  }
  /** Mobs have come from a file. stuck: the figures that could not follow them. */
  brought(stuck: readonly StuckMob[]) {
    if (stuck.length) this.#stuck = stuck;
    this.touch();
  }
  /** Something has changed in the list itself: a new mob, a deleted one, another window. */
  touch(id?: string) {
    if (id !== undefined) this.#tell(id);
    this.#saved++;
    this.#said();
  }
}

// ── The one of this window ──
/** Without an answer for this long the connection is lost. */
const patience = 15_000;
export const mobLibrary = libraryClient((path, init) => libraryFetch(path, { ...init, signal: AbortSignal.timeout(patience) }));
const channel = typeof window === 'undefined' || typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('vtt-own-mobs');
export const mobSaves = new MobSaves(mobLibrary, id => channel?.postMessage(id));
channel?.addEventListener('message', ({ data }) => {
  if (typeof data !== 'string') return;
  if (mobSaves.line(data)) void mobSaves.open(data).catch(() => {});
  mobSaves.touch();
});
