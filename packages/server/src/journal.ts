import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export const journalSchema = `
  CREATE TABLE IF NOT EXISTS journal (id INTEGER PRIMARY KEY, action TEXT, snapshot TEXT);
  CREATE TABLE IF NOT EXISTS images (hash TEXT PRIMARY KEY, data TEXT);
  PRAGMA user_version=1;`;
export const receiptSchema = 'CREATE TABLE IF NOT EXISTS receipts (key TEXT PRIMARY KEY, digest TEXT NOT NULL)';
export const catalogueSchema = 'CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL)';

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
    db.exec(receiptSchema);
    const saved = db.prepare('SELECT digest FROM receipts WHERE key=?').get(key);
    if (saved) return saved.digest === digest ? 'duplicate' : 'invalid';
    this.current = { key, digest };
  }
}

export function journal(db: DatabaseSync, requests?: Requests, changed?: (action: string, version: number) => void) {
  const insert = db.prepare('INSERT INTO journal (action, snapshot) VALUES (?, ?)');
  return {
    run(action: string, snapshot: string) {
      // RAISE(FAIL) can leave rows in a transaction. Explicitly roll back
      // both the command and its receipt if either write or COMMIT fails.
      db.exec('BEGIN IMMEDIATE');
      let version: number;
      try {
        version = Number(insert.run(action, snapshot).lastInsertRowid);
        const receipt = requests?.current;
        if (receipt) db.prepare('INSERT INTO receipts (key, digest) VALUES (?, ?)').run(receipt.key, receipt.digest);
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
      changed?.(action, version);
    },
  };
}
