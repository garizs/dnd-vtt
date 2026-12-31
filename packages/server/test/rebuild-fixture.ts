import type { Watch } from '../src/campaigns.ts';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, vi } from 'vitest';
import type { SaveRow } from '@vtt/shared/table/saves.ts';
import { savesOf, setup } from './table-fixture.ts';

// Every copy is read by a thread of its own, and other lanes may be busy meanwhile.
vi.setConfig({ testTimeout: 60_000 });

export type Table = Awaited<ReturnType<typeof setup>>;
export const act = (table: Table, payload: object) => table.app.inject({ method: 'POST', url: '/api/table/campaigns', payload,
  headers: { authorization: 'Bearer ' + table.key, 'if-match': String(table.gm.view.campaign!.version) } });
export const create = async (table: Table, name: string) => {
  expect((await act(table, { kind: 'create', name, rules: '' })).statusCode).toBe(204);
  return table.gm.view.campaign!.id;
};
export const select = (table: Table, id: string) => act(table, { kind: 'select', id });
export const save = async (table: Table, name: string): Promise<SaveRow> => {
  const answer = await savesOf(table)({ kind: 'save', name });
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json().info.rows.find((row: SaveRow) => row.name === name);
};
/** Нули со второй половины, как после сбоя диска. */
export function spoil(file: string) {
  const data = readFileSync(file);
  writeFileSync(file, data.fill(0, data.length / 2));
}
export function sql<T>(file: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file);
  try { return run(db); } finally { db.close(); }
}
/** Первая страница таблицы забита нулями, остальное читается. */
export function spoilTable(file: string, name: string) {
  const page = sql(file, db => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return Number(db.prepare('SELECT rootpage FROM sqlite_schema WHERE name=?').get(name)!.rootpage);
  });
  const data = readFileSync(file);
  writeFileSync(file, data.fill(0, (page - 1) * 4096, page * 4096));
  return data.length;
}
export const highest = (file: string) => sql(file, db => db.prepare('SELECT (SELECT max(id) FROM journal) AS journal, (SELECT max(id) FROM log) AS log').get()!);
export const aside = (file: string) => {
  const folder = join(dirname(file), 'damaged');
  return existsSync(folder) ? readdirSync(folder).flatMap(name => readdirSync(join(folder, name))) : [];
};
export const games = (file: string) => sql(file, db => db.prepare('SELECT id, name, active FROM games ORDER BY rowid').all());

export const watchman = () => ({ broken: vi.fn<Watch['broken']>(), fall: vi.fn<() => void>(), online: vi.fn<Watch['online']>(), long: vi.fn<Watch['long']>(() => () => {}) });
