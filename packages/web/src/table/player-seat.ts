import { msg } from './i18n.ts';

/* A device keeps the keys of every campaign it has sat in: up to eight in one string, the newest first.
 * A record from the time of the only key reads as a list of one. */
const valid = /^[a-f0-9]{48}( [a-f0-9]{48}){0,7}$/;
export const seatKeys = (saved: string): string[] => valid.test(saved) ? saved.split(' ') : [];
export const withoutKey = (saved: string, key: string): string => seatKeys(saved).filter(k => k !== key).join(' ');
/** The key comes first. Not a key at all: the list stays as it is. */
export const withKey = (saved: string, key: string): string =>
  [...seatKeys(key), ...seatKeys(withoutKey(saved, key))].slice(0, 8).join(' ');
/** The phone makes the key up itself: when the answer to its entry is lost, it knows its place already.
 * Unlike randomUUID this works over plain http. */
export const newSeatKey = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('');

// Keep the original keys for migration. IndexedDB already separates local
// tables by origin. An installed sheet can visit multiple hosts on one origin.
export function playerSeatKey(character?: string, origin?: string) {
  if (character === undefined) return 'rehearsal.play';
  return origin ? 'sheet.remote.v1.' + encodeURIComponent(origin) + '.' + character : 'sheet.seat.v1.' + character;
}

/** The other way round. undefined: the key is of another table or of a page without the sheet. */
export function placeOfSeat(name: string, origin?: string): string | undefined {
  const start = playerSeatKey('', origin);
  return name.startsWith(start) && name.length > start.length ? name.slice(start.length) : undefined;
}

const database = 'dnd-vtt-player';
const store = 'seats';
const writes = new Map<string, Promise<void>>();
const checked = (value: unknown) => typeof value === 'string' && valid.test(value) ? value : '';

// An empty result means the seat is absent. Failure is distinct: a write may
// have failed after put() succeeded, so wait for the transaction to commit.
function access(name: string, value?: string) {
  return new Promise<string>((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    let finished = false;
    let transaction: IDBTransaction | undefined;
    const finish = (result?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      transaction?.db.close();
      if (result === undefined) reject(new Error(msg('Недоступно хранилище игрока.')));
      else resolve(result);
    };
    // Private browsing and blocked database upgrades must not stall joining.
    const timeout = setTimeout(() => {
      try { transaction?.abort(); } catch { /* Already finished. */ }
      finish();
    }, 1500);
    request.onblocked = request.onerror = () => finish();
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => {
      const db = request.result;
      if (finished) return db.close();
      try {
        transaction = db.transaction(store, value === undefined ? 'readonly' : 'readwrite');
        transaction.onabort = () => finish();
        const seats = transaction.objectStore(store);
        if (value === undefined) {
          const entry = seats.get(name);
          transaction.oncomplete = () => finish(checked(entry.result));
        } else {
          if (value) seats.put(value, name);
          else seats.delete(name);
          transaction.oncomplete = () => finish('');
        }
      } catch {
        db.close();
        finish();
      }
    };
  });
}

async function protectStorage() {
  // Refusing persistence only disables protection from eviction, not IndexedDB.
  try { await navigator.storage?.persist?.(); } catch { /* Unsupported or denied. */ }
}

function inTurn(name: string, work: () => Promise<void>) {
  const save = (writes.get(name) ?? Promise.resolve()).then(work);
  writes.set(name, save);
  void save.then(() => { if (writes.get(name) === save) writes.delete(name); });
  return save;
}

function shadow(name: string, keys: string) {
  if (keys) void protectStorage();
  // Survive an immediate reload after acknowledgement. An empty string also
  // shadows a revoked token if deleting it from IndexedDB temporarily fails.
  try { localStorage.setItem(name, keys); } catch { /* IndexedDB may still work. */ }
}

async function settle(name: string, keys: string) {
  try {
    await access(name, keys);
    if (localStorage.getItem(name) === keys) localStorage.removeItem(name);
  } catch { /* Keep the fallback, or just the active socket if both stores are blocked. */ }
}

/** Replaces the whole list. */
export function savePlayerSeat(name: string, keys: string) {
  shadow(name, keys);
  return inTurn(name, () => settle(name, keys));
}

/** Whoever loads the seat meanwhile waits for the change. */
const changePlayerSeat = (name: string, change: (saved: string) => string) => inTurn(name, async () => {
  let saved: string | null = null;
  try { saved = localStorage.getItem(name); } catch { /* Try IndexedDB separately. */ }
  if (saved === null) saved = await access(name).catch(() => '');
  const keys = change(saved);
  shadow(name, keys);
  await settle(name, keys);
});

/** One more key for a seat this page has not opened. */
export const addPlayerSeat = (name: string, key: string) => changePlayerSeat(name, saved => withKey(saved, key));
/** The key is of another hero from now on, the rest of the seat stays. */
export const dropPlayerSeat = (name: string, key: string) => changePlayerSeat(name, saved => withoutKey(saved, key));

export async function loadPlayerSeat(name: string) {
  await writes.get(name);
  try {
    const previous = localStorage.getItem(name);
    if (previous !== null) {
      const key = checked(previous);
      void savePlayerSeat(name, key);
      return key;
    }
  } catch { /* Try IndexedDB separately. */ }
  try { return await access(name); }
  catch { return ''; }
}
