import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SaveKind } from '@vtt/shared/table/saves.ts';
import { maxEntries, type Draft, type GameLog } from './game-log.ts';
import { applyTexts } from './hero-store.ts';
import type { Campaign } from './locations.ts';
import { aboutOf, type Moment } from './moments.ts';
import type { createPlayClock } from './play-clock.ts';
import { transaction } from './schema.ts';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
type Receipt = { key: string; digest: string };

/** handle() is synchronous. The caller clears the pending receipt in finally,
 * including for denied commands and transient messages which never call save. */
export class Requests {
  current?: Receipt;

  replay(db: DatabaseSync, actor: string, id: unknown, command: object) {
    if (id === undefined) return;
    if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return 'invalid';
    const key = hash(actor + ':' + id.toLowerCase());
    const digest = hash(JSON.stringify(command));
    // Guest credentials are never stored here or returned on replay. Each
    // campaign has its own database and each authorized seat its own namespace.
    // Saves of the first version have no answer. Such a request still never runs
    // twice, its repeat is acknowledged without an identifier.
    const saved = db.prepare('SELECT digest, result FROM receipts WHERE key=?').get(key);
    if (saved) return saved.digest === digest ? { id: saved.result == null ? undefined : String(saved.result) } : 'invalid';
    this.current = { key, digest };
  }
}

/** The tests look at every saved state here. A thrown error refuses the save. */
export const inspection: { saving?: (snapshot: string) => void } = {};

/** Puts a row of the journal, the last one if none is named, into the queue of saves, see points.ts. One statement: all of it or nothing. */
export function mark(db: DatabaseSync, kind: SaveKind, name?: string, row?: number, at = Date.now()) {
  return Number(db.prepare('INSERT INTO marks (row, kind, name, at) VALUES (coalesce(?, (SELECT max(id) FROM journal)), ?, ?, ?)')
    .run(row ?? null, kind, name ?? null, at).lastInsertRowid);
}

export function journal(db: DatabaseSync, log: GameLog, requests: Requests | undefined,
  clock: ReturnType<typeof createPlayClock>, changed?: () => void) {
  const insert = db.prepare('INSERT INTO journal (action, snapshot, at) VALUES (?, ?, ?)');
  const record = db.prepare('INSERT INTO log (event, changes) VALUES (?, ?)');
  const bring = db.prepare('INSERT INTO log (id, event, changes) VALUES (?, ?, ?)');
  const describe = db.prepare('INSERT INTO steps (id, action, at, about, log, played) VALUES (?, ?, ?, ?, ?, ?)');
  const lastRow = db.prepare('SELECT max(id) AS id FROM journal');
  return {
    /** Одно действие может дать несколько строк: шаг, удар вслед, опасная клетка. Состояние у них одно.
     * result is the identifier the acknowledgement carries, such as a new figure.
     * Returns the number of the new row. moment marks the row before it, or itself. */
    run(action: string, state: Campaign, entry?: Draft | Draft[], result?: string, moment?: Moment) {
      const snapshot = JSON.stringify(state);
      inspection.saving?.(snapshot);
      const about = JSON.stringify(aboutOf(state)), at = Date.now();
      const entries = Array.isArray(entry) ? entry : entry ? [entry] : [], places: number[] = [];
      // RAISE(FAIL) can leave rows of a refused save, so any failure rolls back all of it.
      const version = transaction(db, () => {
        const previous = moment && !moment.self ? lastRow.get()!.id : undefined;
        const row = Number(insert.run(action, snapshot, at).lastInsertRowid);
        for (const { changes } of entries) for (const change of changes) if (change.of === 'texts') applyTexts(db, change, at);
        for (const { older = [], head, changes } of entries) {
          for (const row of older) bring.run(row.id, row.event, row.changes);
          places.push(Number(record.run(JSON.stringify(head), JSON.stringify(changes)).lastInsertRowid));
        }
        describe.run(row, action, at, about, places.at(-1) ?? log.last, clock.now());
        const receipt = requests?.current;
        if (receipt) {
          db.prepare('INSERT INTO receipts (key, digest, result) VALUES (?, ?, ?)').run(receipt.key, receipt.digest, result ?? null);
        }
        const marked = moment?.self ? row : previous;
        if (moment && marked != null) mark(db, moment.kind, undefined, Number(marked), at);
        return row;
      });
      entries.forEach((one, i) => log.saved(one, places[i]!));
      changed?.();
      return version;
    },
    /** A save the GM will return to: of the row, or of the last one. Returns its number in marks. */
    mark(kind: SaveKind, name?: string, row?: number) {
      const id = mark(db, kind, name, row);
      changed?.();
      return id;
    },
    /** The play since the last action belongs to it, not to whatever the GM does next, maybe another day. */
    tail() {
      db.prepare('UPDATE steps SET played=? WHERE id=(SELECT max(id) FROM steps)').run(clock.now());
    },
  };
}

/** Every command keeps a full snapshot, so a long campaign would grow without
 * end. The last ones stay and the marked ones. Call only after a copy of the present state has been written and
 * read back: see points.ts. */
export const recentSaves = 200;
export function thin(db: DatabaseSync, limit = 500) {
  const { changes } = db.prepare(`DELETE FROM journal WHERE id IN (
    SELECT id FROM journal WHERE id <= (SELECT max(id) FROM journal) - ?
      AND id NOT IN (SELECT row FROM marks)
    ORDER BY id LIMIT ?)`).run(recentSaves, limit);
  db.exec('DELETE FROM steps WHERE id NOT IN (SELECT id FROM journal)');
  // Whole chunks of a copy leave at once, or its first chunk would be another one every time. Counted by rows: after a repair
  // the numbers go on from far ahead, and the entries a return has brought back are far behind.
  db.exec(`DELETE FROM log WHERE id <= (SELECT id / ${logChunk} * ${logChunk} FROM log ORDER BY id DESC LIMIT 1 OFFSET ${maxEntries})`);
  return Number(changes);
}
const logChunk = 500;
