import { msg } from './i18n.ts';
// Keep the original keys for migration. IndexedDB already separates local
// tables by origin. An installed sheet can visit multiple hosts on one origin.
export function playerSeatKey(character?: string, origin?: string) {
  if (character === undefined) return 'rehearsal.play';
  return origin ? 'sheet.remote.v1.' + encodeURIComponent(origin) + '.' + character : 'sheet.seat.v1.' + character;
}

const database = 'dnd-vtt-player';
const store = 'seats';
const writes = new Map<string, Promise<void>>();
const valid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{48}$/.test(value) ? value : '';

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
          transaction.oncomplete = () => finish(valid(entry.result));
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

export function savePlayerSeat(name: string, key: string) {
  if (key) void protectStorage();
  // Survive an immediate reload after acknowledgement. An empty string also
  // shadows a revoked token if deleting it from IndexedDB temporarily fails.
  try { localStorage.setItem(name, key); } catch { /* IndexedDB may still work. */ }
  const save = (writes.get(name) ?? Promise.resolve()).then(async () => {
    try {
      await access(name, key);
      if (localStorage.getItem(name) === key) localStorage.removeItem(name);
    } catch { /* Keep the fallback, or just the active socket if both stores are blocked. */ }
  });
  writes.set(name, save);
  void save.then(() => { if (writes.get(name) === save) writes.delete(name); });
  return save;
}

export async function loadPlayerSeat(name: string) {
  await writes.get(name);
  try {
    const previous = localStorage.getItem(name);
    if (previous !== null) {
      const key = valid(previous);
      void savePlayerSeat(name, key);
      return key;
    }
  } catch { /* Try IndexedDB separately. */ }
  try { return await access(name); }
  catch { return ''; }
}
