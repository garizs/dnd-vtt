import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setImmediate as breathe } from 'node:timers/promises';
import type { SaveKind } from '@vtt/shared/table/saves.ts';
import { mark, thin } from './journal.ts';
import type { Settings } from './desk.ts';
import { loadCampaign } from './locations.ts';
import { backgroundPoint, defaultLimit, type Job, type JobResult, type SavedState, type Stored } from './point-store.ts';
import { fetchCopies, placeOf } from './second-disk.ts';

// Leave a minute for writing and checking the point on a busy table.
export const copyInterval = 4 * 60_000;
const failure = 'Не удалось записать копию. Проверьте место и доступ к папке с копиями.';
const leftOut = 'Для этого сохранения не нашлось места. Освободите место на диске с копиями.';
const shut = 'Кампания закрывается. Откройте стол снова и повторите.';
const hash = (value: unknown) => createHash('sha256').update(String(value)).digest('hex');

export function localBackupPath(path: string) {
  return isAbsolute(path) && !/^(?:\/|\\){2}|[\p{Cc}]/u.test(path)
    && (process.platform !== 'win32' || /^[a-z]:[\\/][^:]*$/i.test(path));
}

/** The first campaign beside a restored one that is not the first. */
export function emptyCampaign() {
  const campaign = { ...loadCampaign(), name: 'Пустая кампания', curtain: true, qr: false };
  campaign.scenes[0]!.tokens = [];
  return JSON.stringify(campaign);
}

type WithoutPlace<T> = T extends Job ? Omit<T, 'folder' | 'game' | 'limit'> : never;
export type JobWithoutPlace = WithoutPlace<Job>;
type Saved = { id?: string; warning?: string };
type Mark = { id: number; row: number; kind: SaveKind; name: string | null };
type Last = { id: number; action: string; hash: string };

/** Copies of one campaign, one job at a time. What has to be copied stands in the table `marks` and leaves it only with
 * the copy ready, so neither a busy table nor a full disk nor a fall loses a marked moment. */
export class GamePoints {
  readonly file: string;
  readonly game: string;
  readonly folder: string;
  readonly interval: number;
  /** When the last good copy of this launch was ready. */
  at?: number;
  busy = false;
  /** Copies are not being written. */
  warning?: string;
  /** Why, as far as the disk has told. */
  reason?: string;
  /** Written, but not everything. */
  note?: string;
  /** SQLite has found the working file itself broken. */
  damaged?: true;
  /** What all copies of this campaign together may take. The settings of the table, shared by all campaigns. */
  limits: Readonly<Pick<Settings, 'limit'> & Partial<Pick<Settings, 'table' | 'second'>>> = { limit: defaultLimit };
  /** What they take now. */
  bytes = 0;
  changedList?: () => void;
  /** The folder has been read after a launch: before that an empty list means nothing. */
  ready: Promise<void> = Promise.resolve();
  private db?: DatabaseSync;
  private stored: readonly Stored[] = [];
  private task?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private cleaning?: NodeJS.Timeout;
  private closing = false;
  /** The present state has no copy yet. */
  private dirty = false;
  /** An automatic copy is not to wait for the timer. */
  private due = false;
  /** There may be marks to look at. */
  private marked = false;
  /** Something was written since the launch. */
  private touched = false;
  /** The parts of the former copies are checked once after a launch. */
  private checked = false;
  /** The state the campaign was opened with, until it is known whether it has a copy. */
  private opened?: Last & { updated: boolean };
  /** Work of others: what the GM is waiting for, and the rest. */
  private readonly ahead: (() => Promise<void>)[] = [];
  private readonly behind: (() => Promise<void>)[] = [];
  private readonly waiting = new Map<number, (saved: Saved) => void>();
  private quiet: (() => void)[] = [];
  private told = '';

  constructor(file: string, game: string, interval = copyInterval) {
    this.file = file;
    this.game = game;
    this.interval = interval;
    this.folder = join(dirname(file), 'autosaves', game);
  }

  /** The campaign is open. updated: this is the first start of another build. */
  resume(db: DatabaseSync, updated = false) {
    const first = !this.db;
    this.db = db;
    const last = this.last();
    // A new campaign has no row yet: its first one waits for the timer like any other.
    if (last) this.opened = { ...last, updated: updated && first };
    this.marked = true;
    if (first && existsSync(this.folder)) this.ready = new Promise(resolve => {
      this.ahead.push(async () => {
        try { this.note ??= (await this.job({ kind: 'list' })).note; } finally { resolve(); }
      });
    });
    this.kick();
  }

  /** A new row of the journal, or a new text beside it. */
  changed() {
    this.touched = this.dirty = true;
    // close() looks at it again before it ends.
    if (this.closing) return;
    this.later();
    if (!this.pending()) return;
    this.marked = true;
    this.kick();
  }

  /** Whether something has not become a copy yet. */
  get unsaved() { return this.dirty || this.pending(); }

  /** Waits for the copy. After a refusal the mark stays, and the copy is made as soon as it can be. */
  mark(kind: SaveKind, name?: string, row?: number): Promise<Saved> {
    return this.closing ? Promise.resolve({ warning: shut }) : this.put(kind, name, row);
  }

  /** Newest first. Empty until ready. */
  list() { return this.stored; }

  async read(id: string): Promise<SavedState | { warning: string }> {
    const { state, warning } = await this.run({ kind: 'read', id });
    return state ?? { warning: warning ?? failure };
  }

  async delete(id: string) {
    return (await this.run({ kind: 'delete', id })).warning;
  }

  /** Other work with these copies takes its turn. */
  run(job: JobWithoutPlace): Promise<JobResult> {
    if (this.closing) return Promise.resolve({ warning: shut });
    return this.lacks(job) ? this.runFar(job) : this.queue(job);
  }

  private queue(job: JobWithoutPlace, before?: JobWithoutPlace): Promise<JobResult> {
    return new Promise(resolve => {
      (job.kind === 'read' ? this.ahead : this.behind).push(async () => {
        const failed = before && (await this.job(before)).warning;
        resolve(failed ? { warning: failed } : await this.job(job));
      });
      this.kick();
    });
  }
  /** The id of a copy which this folder has not got. */
  private lacks(job: JobWithoutPlace) {
    return 'id' in job && job.kind !== 'delete' && !this.stored.some(s => s.id === job.id) ? job.id : undefined;
  }
  /** The copy may lie in the second folder only. It is brought here first, aside from the queue: that disk can be slow. */
  private async runFar(job: JobWithoutPlace): Promise<JobResult> {
    await this.ready;
    const id = this.lacks(job), far = placeOf(this.limits, this.game);
    const { from, warning } = id && far ? await fetchCopies(far, this.folder, this.game, { id }) : {};
    if (warning || this.closing) return { warning: warning ?? shut };
    return this.queue(job, from ? { kind: 'take', from } : undefined);
  }

  /** Everything that has no copy gets one now. */
  async flush() {
    this.marked = this.due = true;
    this.kick();
    await this.task;
  }

  /** Resolves when nothing waits any more, also in the table: a copy that has failed keeps it waiting. */
  done(): Promise<void> {
    return new Promise(resolve => {
      this.quiet.push(resolve);
      this.kick();
    });
  }

  async close() {
    if (this.closing) return this.task;
    this.closing = true;
    clearTimeout(this.timer);
    clearTimeout(this.cleaning);
    this.marked = true;
    this.kick();
    await this.task;
    if (this.unfinished()) {
      const { warning } = await this.put('closed');
      // The working disk may be full, and the one with the copies not.
      if (warning) this.dirty = true;
    }
    await this.flush();
    if (this.unsaved && this.warning) console.error(this.warning, this.folder);
  }

  /** Whether the end of the game still needs a save of its own. Opened and closed without playing, it does not. */
  private unfinished() {
    if (!this.db?.isOpen || !this.touched && !this.dirty) return false;
    try {
      const last = this.last();
      return !!last && (this.dirty || !this.stored.some(s => s.kind !== 'auto' && s.row === last.id && s.hash === last.hash));
    } catch { return this.dirty; }
  }

  private last(): Last | undefined {
    const row = this.db!.prepare('SELECT id, action, snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
    return row && { id: Number(row.id), action: String(row.action), hash: hash(row.snapshot) };
  }

  /** Called right after a COMMIT, so it must not fail. */
  private pending() {
    try { return !!this.db?.isOpen && !!this.db.prepare('SELECT 1 FROM marks LIMIT 1').get(); }
    catch { return false; }
  }

  private put(kind: SaveKind, name?: string, row?: number): Promise<Saved> {
    try {
      const id = mark(this.db!, kind, name, row);
      this.marked = true;
      return new Promise(resolve => {
        this.waiting.set(id, resolve);
        this.kick();
      });
    } catch { return Promise.resolve({ warning: failure }); }
  }

  /** The time is counted from the first change: later ones do not move it. */
  private later() {
    if (this.closing) return;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, this.interval).unref();
  }

  private kick() { this.task ??= this.work(); }

  private async work() {
    // Whoever has caused it gets the answer first: starting a thread takes a few milliseconds.
    await breathe();
    for (;;) {
      try {
        const step = this.next();
        if (!step) break;
        await step();
      } catch (error) {
        console.error(error);
        this.failed(failure);
        for (const resolve of this.waiting.values()) resolve({ warning: failure });
        this.waiting.clear();
      }
    }
    this.task = undefined;
    this.busy = false;
    this.tell();
    if (this.dirty || this.pending()) return;
    for (const resolve of this.quiet.splice(0)) resolve();
  }

  private next(): (() => Promise<void>) | undefined {
    const ahead = this.ahead.shift();
    if (ahead) return ahead;
    if (this.marked) {
      this.marked = false;
      if (this.pending()) return () => this.copyMarks();
    }
    if (this.opened) this.look(this.opened);
    if (this.marked) return this.next();
    if (this.due) {
      this.due = false;
      if (this.dirty) return async () => { await this.copy([{ kind: 'auto' }], true); };
    }
    return this.behind.shift();
  }

  /** All of them at once: they share their parts. The state before a return goes alone, the GM is waiting for it. */
  private async copyMarks() {
    const all = this.db!.prepare('SELECT id, row, kind, name FROM marks ORDER BY id').all() as Mark[];
    const urgent = all.filter(m => m.kind === 'return'), marks = urgent.length ? urgent : all;
    const last = Number(this.db!.prepare('SELECT max(id) AS id FROM journal').get()!.id);
    const { made = [], warning, note } = await this.copy(marks.map(({ row, kind, name }) => ({ row, kind, ...name !== null && { name } })),
      marks.some(m => m.row === last));
    marks.forEach(({ id, row, kind }, i) => {
      // The rules may have kept another moment of the same state. An own one has a name, nothing else stands for it.
      const copy = made[i] ?? (warning || kind === 'own' ? undefined : this.stored.find(s => s.row === row && s.kind !== 'auto')?.id);
      this.waiting.get(id)?.(copy ? { id: copy } : { warning: warning ?? note ?? leftOut });
      this.waiting.delete(id);
    });
    const ready = marks.filter((_, i) => !warning || made[i]).map(m => m.id);
    if (ready.length) this.db!.prepare('DELETE FROM marks WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(ready));
    if (!warning && marks !== all) this.marked = true;
  }

  /** The former launch ended with this state. Its marks have been copied by now. */
  private look({ id, action, hash, updated }: Last & { updated: boolean }) {
    this.opened = undefined;
    if (this.stored.some(s => s.row === id && s.hash === hash) || this.db!.prepare('SELECT 1 FROM marks WHERE row=?').get(id)) return;
    // Otherwise the table has fallen before the timer.
    this.dirty = this.due = true;
    if (!updated) return;
    try {
      mark(this.db!, 'update', undefined, id);
      this.marked = true;
    } catch { /* The automatic copy keeps the same state. */ }
  }

  /** present: the last state is among them. What changes meanwhile starts the timer again. */
  private async copy(rows: Extract<Job, { kind: 'copy' }>['rows'], present: boolean) {
    if (present) {
      this.dirty = false;
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const result = await this.job({ kind: 'copy', file: this.file, rows, ...!this.checked && { full: true } });
    if (result.warning) {
      if (present) this.dirty = true;
      this.failed(result.warning, result.reason);
      return result;
    }
    this.checked = true;
    this.warning = this.reason = this.damaged = undefined;
    this.note = result.note;
    if (result.made?.some(id => id)) this.at = Date.now();
    this.clean();
    return result;
  }

  private failed(warning: string, reason?: string) {
    this.warning = warning;
    this.reason = reason;
    this.later();
  }

  private async job(job: JobWithoutPlace): Promise<JobResult> {
    this.busy = true;
    this.tell();
    const result = await backgroundPoint({ ...job, folder: this.folder, game: this.game, limit: this.limits.limit } as Job);
    if (result.stored) this.stored = result.stored;
    if (result.bytes !== undefined) this.bytes = result.bytes;
    if (result.damaged) this.damaged = true;
    return result;
  }

  private tell() {
    const now = JSON.stringify([this.stored.map(s => s.id), this.busy, this.warning, this.reason, this.note, this.damaged]);
    if (now === this.told) return;
    this.told = now;
    try { this.changedList?.(); } catch (error) { console.error(error); }
  }

  /** The copy has just been written and read back. Old snapshots leave in small
   * portions, a table in the middle of a fight must not notice. */
  private clean() {
    clearTimeout(this.cleaning);
    try {
      if (!this.closing && this.db?.isOpen && thin(this.db, 100)) this.cleaning = setTimeout(() => this.clean(), 1000).unref();
    } catch { /* The file is busy. The next copy tries again. */ }
  }
}
