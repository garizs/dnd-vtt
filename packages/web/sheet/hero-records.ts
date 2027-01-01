import { joinText, type Texts } from '@garizs/sheet-host';
import { msg } from '../src/table/i18n.ts';

/* The diary, the notes to the things, the story and the appearance. The table keeps them, the page writes there as the
 * player types: behind the curtain, in the turn of another, and later when there is no connection. What the table has
 * not taken yet lies on the phone, and nothing else of the hero does, see createShelf. No React here. */

export type Rows = Record<string, { text: string; n: number }>;
/** What the table has not taken yet. n: the number the text has been written over. sent: its former words that have gone
 * there without an answer. The table may have any of them. */
export type Unsent = Record<string, { text: string; n: number; sent?: string[] }>;
/** The unsent texts of every table this phone has played at. from: which file the hero has come from. Another one has
 * taken his place since: the words belong to the former hero and are not needed. */
export interface Shelf {
  get(root: string, from: number | undefined): Unsent | undefined;
  set(root: string, from: number | undefined, rows: Unsent): void;
}
const shelfKey = 'sheet.unsent.v1';
export function createShelf(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): Shelf {
  type Kept = Record<string, { from?: number; rows: Unsent }>;
  const read = (): Kept => {
    try {
      const kept: unknown = JSON.parse(storage.getItem(shelfKey) ?? '{}');
      return kept && typeof kept === 'object' ? kept as Kept : {};
    } catch { return {}; }
  };
  return {
    get(root, from) {
      const kept = read()[root];
      return kept && kept.from === from ? kept.rows : undefined;
    },
    set(root, from, rows) {
      const { [root]: was, ...rest } = read(), some = Object.keys(rows).length > 0;
      if (!was && !some) return;
      const kept: Kept = some ? { ...rest, [root]: { from, rows } } : rest;
      try {
        if (Object.keys(kept).length) storage.setItem(shelfKey, JSON.stringify(kept));
        else storage.removeItem(shelfKey);
      } catch { /* A full or blocked store: the page still has them. */ }
    },
  };
}
export type RecordsState = 'saved' | 'saving' | 'offline' | 'full';
export interface RecordsDeps {
  /** What the hero on the screen says now, and how to put there what the table has said. */
  mine(): Texts;
  show(texts: Texts): void;
  /** PUT /texts. */
  save(set: Rows): Promise<Response>;
  /** What the phone keeps of this table till the table has it. */
  kept(): Unsent | undefined;
  keep(rows: Unsent): void;
  live(): boolean;
  changed(): void;
  wait(ms: number, run: () => void): () => void;
}
const pause = 800, again = 5000;

export function createRecords(deps: RecordsDeps) {
  let known: Rows | undefined, state: RecordsState = 'saved', timer: (() => void) | undefined, running = false, closed = false;
  /** Sent and not answered yet, in that order: the table may have any of them. n: the number each has gone with. */
  const sent = new Map<string, Rows[string][]>();
  const pending = (key: string, rows: Rows[string][]) => { if (rows.length) sent.set(key, rows); else sent.delete(key); };
  /** Refused for their size: the same ones are not sent again. */
  let tooLong = '';
  /** What the pause has been started for: every other word starts it anew. */
  let planned = '';
  const tell = (next: RecordsState) => {
    if (state === next) return;
    state = next;
    deps.changed();
  };
  /** What the table does not have yet, or may have otherwise: the player has put the former words back. */
  function unsent(): Rows {
    if (!known) return {};
    const mine = deps.mine();
    return Object.fromEntries([...new Set([...Object.keys(known), ...Object.keys(mine), ...sent.keys()])].flatMap(key => {
      const text = mine[key] ?? '', row = known![key];
      return text === (row?.text ?? '') && !sent.has(key) ? [] : [[key, { text, n: row?.n ?? 0 }]];
    }));
  }
  const store = () => deps.keep(Object.fromEntries(Object.entries(unsent()).map(([key, row]) => {
    const asked = [...new Set((sent.get(key) ?? []).map(({ text }) => text))].filter(text => text !== row.text);
    return [key, { ...row, ...(asked.length && { sent: asked }) }];
  })));
  /** Both have been written in meanwhile: nothing is asked and nothing is lost. kept: left on the phone by a former page. */
  function meet(rows: Rows, mine: Texts, kept: Unsent = {}): Texts {
    const was = known, texts: Texts = { ...mine };
    for (const [key, { text: there, n }] of Object.entries(rows)) {
      const here = mine[key] ?? '', last = was?.[key]?.text, asked = sent.get(key) ?? [], own = kept[key];
      // Nobody has written there since but this phone.
      if (own && (own.n === n || own.sent?.includes(there))) continue;
      // With a former number they come too late to be written.
      pending(key, asked.filter(row => row.n >= n));
      // Saved from here, only the answer has been lost. The words on the screen are newer.
      if (asked.some(row => row.text === there)) continue;
      if (here === there || last === there || (!there && !was)) continue;
      texts[key] = !here && !was || here === last ? there : joinText(key, here, there, msg('С телефона'), Date.now());
    }
    known = { ...was, ...rows };
    return texts;
  }
  function plan(ms = pause) {
    timer?.();
    timer = closed ? undefined : deps.wait(ms, () => { timer = undefined; void send(); });
  }
  async function send(keepalive?: true): Promise<void> {
    const set = unsent(), keys = Object.keys(set);
    if (!keys.length) return tell('saved');
    if (running && !keepalive || tooLong && tooLong === JSON.stringify(set)) return;
    if (!deps.live()) return tell('offline');
    running = true;
    for (const key of keys) sent.set(key, [...sent.get(key) ?? [], set[key]!]);
    store();
    tell('saving');
    let status = 0, body: { texts?: Record<string, unknown>; saved?: Record<string, number> } = {};
    try {
      const answer = await deps.save(set);
      status = answer.status;
      body = await answer.json();
    } catch { /* Sent again below. */ }
    running = false;
    if (closed) {
      // The player has got up meanwhile. What the table has taken is not kept for his return.
      const taken = status === 200 ? body.texts : status === 409 ? body.saved : undefined, left = { ...deps.kept() };
      for (const key of Object.keys(taken ?? {})) if (left[key]?.text === set[key]?.text) delete left[key];
      return deps.keep(left);
    }
    if (!known) return;
    if (status === 413) {
      for (const key of keys) pending(key, (sent.get(key) ?? []).filter(row => row !== set[key]));
      tooLong = JSON.stringify(set);
      return tell('full');
    }
    if (status !== 200 && !(status === 409 && body.saved)) {
      tell('offline');
      return plan(again);
    }
    const saved = (status === 409 ? body.saved : body.texts) as Record<string, number>;
    for (const [key, n] of Object.entries(saved)) if (set[key]) {
      known[key] = { text: set[key].text, n };
      const rows = sent.get(key) ?? [];
      pending(key, rows.slice(rows.indexOf(set[key]) + 1));
    }
    // Another phone has written there since. The next try goes with its text and its number.
    if (status === 409) deps.show(meet(body.texts as Rows, deps.mine()));
    store();
    if (Object.keys(unsent()).length) plan(status === 409 ? 0 : pause);
    else tell('saved');
  }
  return {
    get state() { return state; },
    get waiting() { return !known || Object.keys(unsent()).length > 0; },
    /** The table has answered with its records. mine: those of this page. things: what the hero has.
     * The texts for the screen: a note to a thing that is gone goes to the diary. */
    met(rows: Rows, mine: Texts, things: ReadonlySet<string>): Texts {
      const kept = known ? undefined : deps.kept();
      const texts = meet(rows, { ...mine, ...(kept && Object.fromEntries(Object.entries(kept).map(([key, { text }]) => [key, text]))) }, kept);
      for (const key of Object.keys(texts)) if (key.startsWith('item:') && !things.has(key.slice(5))) {
        const line = msg('Вещь, которой больше нет') + ' — ' + texts[key];
        if (texts[key] && !texts['notes']?.includes(texts[key])) texts['notes'] = texts['notes'] ? texts['notes'] + '\n' + line : line;
        delete texts[key];
      }
      return texts;
    },
    /** After every change of the hero on the screen and every return of the connection. */
    see() {
      if (!known || closed) return;
      const set = unsent();
      store();
      if (!Object.keys(set).length) return void (running || tell('saved'));
      if (!deps.live()) return tell('offline');
      if (state === 'full' && tooLong === JSON.stringify(set)) return;
      if (!running) tell('saving');
      const now = JSON.stringify(set);
      if (timer && planned === now) return;
      planned = now;
      plan();
    },
    /** The page is being closed. */
    flush() { if (known && Object.keys(unsent()).length) void send(true); },
    close() {
      closed = true;
      timer?.();
    },
  };
}
export type Records = ReturnType<typeof createRecords>;
