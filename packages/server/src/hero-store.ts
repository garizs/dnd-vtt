import { createHash } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { maxItemText, maxText, maxTexts } from '@vtt/shared/table/hero.ts';
import { dayOf } from '@vtt/shared/table/saves.ts';
import { transaction } from './schema.ts';

/* What the table keeps for a hero beside the campaign: the texts of the player, what they were on earlier days, the
 * books. No command touches it and a return to a save leaves it as it is.
 * hero is everywhere the characterId and not the number of a figure: a hero taken away and brought back finds
 * the texts in place. */

export type TextRow = { text: string; n: number };
export type HeroStore = ReturnType<typeof heroStore>;

export const maxBooks = 2 * 1024 * 1024;
export const maxPastDays = 120;
export const textLimit = (key: string) => key.startsWith('item:') ? maxItemText : maxText;

const mark = 'books:';
/** The books lie in the table of the images, and the mark tells them from a picture. */
export const packBooks = (json: string): string => mark + deflateRawSync(json).toString('base64');
/** undefined: not books, damaged or too long. The hero plays without them. */
export function readBooks(data: string): string | undefined {
  if (!data.startsWith(mark)) return;
  try {
    return inflateRawSync(Buffer.from(data.slice(mark.length), 'base64'), { maxOutputLength: maxBooks }).toString('utf8');
  } catch { return; }
}

export function isBooks(json: string): boolean {
  try {
    const value: unknown = JSON.parse(json);
    return !!value && typeof value === 'object' && !Array.isArray(value);
  } catch { return false; }
}

/** SQLite keeps half of a surrogate pair as another character. Compared as sent, such a text would never be the saved one. */
const asKept = (text: string) => Buffer.from(text).toString();

function rowsOf(db: DatabaseSync, hero: string) {
  return new Map(db.prepare('SELECT key, text, n, at FROM texts WHERE hero=? ORDER BY key').all(hero)
    .map(({ key, text, n, at }) => [String(key), { text: String(text), n: Number(n), at: Number(at) }]));
}
/** The longest text of a day stays: a diary wiped in the evening is still there in the morning. */
function remember(db: DatabaseSync, hero: string, key: string, { text, at }: { text: string; at: number }) {
  if (!text) return;
  const day = dayOf(at), kept = db.prepare('SELECT text FROM texts_past WHERE hero=? AND key=? AND day=?').get(hero, key, day);
  if (kept && String(kept.text).length > text.length) return;
  db.prepare('INSERT OR REPLACE INTO texts_past (hero, key, day, at, text) VALUES (?, ?, ?, ?, ?)').run(hero, key, day, at, text);
  db.prepare(`DELETE FROM texts_past WHERE hero=? AND key=? AND day NOT IN
    (SELECT day FROM texts_past WHERE hero=? AND key=? ORDER BY day DESC LIMIT ?)`).run(hero, key, hero, key, maxPastDays);
}

const shelf = 'texts:', maxShelf = 8 * maxTexts;
/** All texts of a player at one moment, put away in the table of the images beside the books. The journal names them by
 * the hash: whoever reads an entry learns nothing of what is written there. */
export type TextsChange = { of: 'texts'; id: string; hero: string; from: string; to: string };
type Texts = Record<string, string>;
const present = (db: DatabaseSync, hero: string): Texts => Object.fromEntries(
  db.prepare("SELECT key, text FROM texts WHERE hero=? AND text<>'' ORDER BY key").all(hero).map(({ key, text }) => [String(key), String(text)]));
const fits = (texts: Texts) => Object.entries(texts).every(([key, text]) => text.length <= textLimit(key))
  && Object.values(texts).reduce((sum, text) => sum + text.length, 0) <= maxTexts;
function putAway(db: DatabaseSync, texts: Texts): string {
  const data = shelf + deflateRawSync(JSON.stringify(texts)).toString('base64'), hash = createHash('sha256').update(data).digest('hex');
  db.prepare('INSERT OR IGNORE INTO images VALUES (?, ?)').run(hash, data);
  return hash;
}
function takeOut(db: DatabaseSync, hash: string): Texts | undefined {
  const data = db.prepare('SELECT data FROM images WHERE hash=?').get(hash)?.data;
  if (typeof data !== 'string' || !data.startsWith(shelf)) return;
  try {
    return JSON.parse(inflateRawSync(Buffer.from(data.slice(shelf.length), 'base64'), { maxOutputLength: maxShelf }).toString('utf8')) as Texts;
  } catch { return; }
}

/** The hero of a file brings all the texts along. Nothing changes until the step is saved, see applyTexts.
 * 'full': they do not fit. undefined: they are the same. */
export function planTexts(db: DatabaseSync, id: string, hero: string, sent: Texts): TextsChange | 'full' | undefined {
  const next = Object.fromEntries(Object.entries(sent).flatMap(([key, text]) => text ? [[key, asKept(text)]] : []).sort(([a], [b]) => a! < b! ? -1 : 1));
  if (!fits(next)) return 'full';
  const from = putAway(db, present(db, hero)), to = putAway(db, next);
  return from === to ? undefined : { of: 'texts', id, hero, from, to };
}

/** The way back. What the player has written since stays, and so does an addition to the diary. kept: something has. */
export function returnTexts(db: DatabaseSync, { id, hero, from, to }: TextsChange): { change?: TextsChange; kept?: true } {
  const old = takeOut(db, from), made = takeOut(db, to), now = present(db, hero);
  if (!old || !made) return { kept: true };
  const next = { ...now };
  let kept: true | undefined;
  for (const key of new Set([...Object.keys(old), ...Object.keys(made)])) {
    const was = old[key] ?? '', given = made[key] ?? '', text = now[key] ?? '';
    if (was === given) continue;
    if (text === given) next[key] = was;
    else if (key === 'notes' && text.startsWith(given)) {
      const added = text.slice(given.length);
      next[key] = was + (was && added && !was.endsWith('\n') && !added.startsWith('\n') ? '\n' : '') + added;
    }
    else kept = true;
  }
  const change = planTexts(db, id, hero, next);
  return change === 'full' ? { kept: true } : { change, kept };
}

/** Part of the transaction of the step itself. Every text that is not in `to` is wiped, its number goes on. */
export function applyTexts(db: DatabaseSync, { hero, to }: TextsChange, at = Date.now()): void {
  const next = takeOut(db, to), rows = rowsOf(db, hero);
  if (!next) throw Error('Записи героя не нашлись.');
  for (const key of new Set([...rows.keys(), ...Object.keys(next)])) {
    const old = rows.get(key), text = next[key] ?? '';
    if ((old?.text ?? '') === text) continue;
    if (old) remember(db, hero, key, old);
    db.prepare('INSERT OR REPLACE INTO texts (hero, key, text, n, at) VALUES (?, ?, ?, ?, ?)').run(hero, key, text, (old?.n ?? 0) + 1, at);
  }
}

/** The campaign changes together with its database, so nothing here outlives a call. changed: a copy of the campaign is due. */
export function heroStore(db: () => DatabaseSync, changed: () => void) {
  const all = (sql: string, ...values: SQLInputValue[]) => db().prepare(sql).all(...values);
  const run = (sql: string, ...values: SQLInputValue[]) => Number(db().prepare(sql).run(...values).changes);
  return {
    /** Also the wiped ones: '' and «the table has never seen it» are different things. */
    texts(hero: string): Record<string, TextRow> {
      return Object.fromEntries([...rowsOf(db(), hero)].map(([key, { text, n }]) => [key, { text, n }]));
    },
    /** n is the last number the phone has seen. stale: another phone has written meanwhile, the other keys are saved. */
    write(hero: string, set: Record<string, TextRow>, now = Date.now()):
    { texts: Record<string, number>; stale: Record<string, TextRow> } | 'full' {
      const texts: Record<string, number> = {}, stale: Record<string, TextRow> = {};
      const full = transaction(db(), () => {
        const rows = rowsOf(db(), hero), next: { key: string; text: string; n: number; old?: { text: string; at: number } }[] = [];
        let size = 0;
        for (const { text } of rows.values()) size += text.length;
        for (const [key, sent] of Object.entries(set)) {
          const text = asKept(sent.text), old = rows.get(key);
          if (text.length > textLimit(key)) return true;
          // The answer has been lost and the phone asks again. That is no dispute, whatever number it holds.
          if (old?.text === text) texts[key] = old.n;
          else if (old && old.n !== sent.n) stale[key] = { text: old.text, n: old.n };
          else {
            size += text.length - (old?.text.length ?? 0);
            next.push({ key, text, n: (old?.n ?? 0) + 1, old });
          }
        }
        if (next.length && size > maxTexts) return true;
        for (const { key, text, n, old } of next) {
          if (old) remember(db(), hero, key, old);
          run('INSERT OR REPLACE INTO texts (hero, key, text, n, at) VALUES (?, ?, ?, ?, ?)', hero, key, text, n, now);
          texts[key] = n;
        }
        return next.length ? false : undefined;
      });
      if (full) return 'full';
      if (full === false) changed();
      return { texts, stale };
    },
    /** What the text was on earlier days, the last day first. */
    past(hero: string, key: string): { day: string; at: number; text: string }[] {
      return all('SELECT day, at, text FROM texts_past WHERE hero=? AND key=? ORDER BY day DESC', hero, key)
        .map(({ day, at, text }) => ({ day: String(day), at: Number(at), text: String(text) }));
    },
    /** Returns the hash the command hero names them by. Until then nobody needs the row, so no copy is due either. */
    addBooks(json: string): string {
      const data = packBooks(json), hash = createHash('sha256').update(data).digest('hex');
      run('INSERT OR IGNORE INTO images VALUES (?, ?)', hash, data);
      return hash;
    },
    books(hash: string): string | undefined {
      const [row] = all('SELECT data FROM images WHERE hash=?', hash);
      return typeof row?.data === 'string' ? readBooks(row.data) : undefined;
    },
  };
}
