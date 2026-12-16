import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

// A freshly repaired copy of the same payload is still the same release.
const tag = basename(import.meta.dirname).replace(/^([a-f0-9]{24})-[A-Za-z0-9]{6}$/, '$1');
const marker = 'current-build.txt';
const primary = 'rehearsal.sqlite';

export function verifyFile(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw Error('Повреждён файл партии.');
    const row = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
    if (!row || !JSON.parse(row.snapshot)) throw Error('Не удалось прочитать партию из резервной копии.');
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='games'").get()) return [];
    return db.prepare("SELECT id FROM games WHERE id!='home'").all().map(({ id }) => {
      if (!/^[a-f\d-]{36}$/.test(id)) throw Error('Повреждён список кампаний.');
      return primary + '.' + id + '.sqlite';
    });
  } finally { db.close(); }
}

/** Runs under the per-user launcher lock, before any migrations. A completed
 * directory has all databases, even if a previous run ended with an open WAL. */
export async function beforeUpdate(home) {
  const file = join(home, primary);
  const stamp = join(home, marker);
  if (!existsSync(file)) return;
  if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === tag) return;
  const out = join(home, 'backups');
  mkdirSync(out, { recursive: true });
  const stage = mkdtempSync(join(out, 'partial-'));
  const names = [primary];
  for (const name of names) {
    const db = new DatabaseSync(join(home, name), { readOnly: true });
    try { await backup(db, join(stage, name)); }
    finally { db.close(); }
    const others = verifyFile(join(stage, name));
    if (name === primary) names.push(...others);
  }
  const date = new Date().toISOString().replaceAll(':', '-');
  const dest = join(out, date + '-' + stage.slice(-6));
  renameSync(stage, dest);
  return dest;
}

export function markStarted(home) {
  const file = join(home, marker);
  writeFileSync(file + '.next', tag);
  renameSync(file + '.next', file);
}
