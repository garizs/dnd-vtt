import { applyTableRests, booksReason, campaignHero, cloneHero, joinText, lostNotes, projectResources, textsOf, withTexts, type Character, type TableFile, type TableTexts, type Texts } from '@garizs/sheet-host';
import type { Command, Token, View } from '../../shared/src/table/protocol.ts';
import type { Send } from '../src/table/connection.ts';
import { msg } from '../src/table/i18n.ts';
import { ru } from '../src/table/ru.ts';
import { inFight } from './closed-word.ts';
import { begun, fileCommand, showable, type Step, stepOf, wholeCommand, wordless } from './hero-command.ts';
import { createRecords, type Records, type Rows, type Shelf } from './hero-records.ts';

/* The hero lives at the table. This page keeps in its memory the one the table has sent last, shows him with the live
 * numbers of every view, and sends the edits of the player: an edit is a function of the hero, so when somebody else
 * has changed him meanwhile it simply runs again on the fresh one.
 * No React here: Session.tsx tells what it sees, a test tells the same about a real table. */

type Place = { root: string; epoch: string; n: number };
/** The answer to GET /hero. */
type Came = Place & { from?: number; character: string; books?: { hash: string; data: string } | 'same'; portrait?: string; texts: Rows };
/** hero: without texts. books: the number of his books at the table. from: which file he has come from. */
type Copy = Place & { from?: number; hero: Character; books?: string };

export interface Seen {
  /** The last view the table has sent about this hero. fight: where the turn is taken from, see useFightView. */
  view?: View; fight?: View;
  /** Which connection it has come over. It may be another phone that has written in between. */
  line?: object;
  /** Why nothing can be changed now. undefined: the table answers. */
  closed?: string;
}
export interface SeatedDeps {
  send: Send;
  /** See heroFetch. */
  fetch(view: View, path: string, init?: RequestInit): Promise<Response>;
  /** The hero on the screen, and how to change him there. */
  shown(): Character | undefined;
  show(hero: Character): void;
  /** The hero this device has of its own: the one the player has come in with, or left by an earlier version of the sheet.
   * all: his records are joined with those of the table. Otherwise only what the table has never had is sent,
   * and of the notes to the things only those to the things he has there. */
  brought(): { hero: Character; all: boolean } | undefined;
  /** The unsent texts on this phone, for the next page of it. */
  shelf: Shelf;
  /** A picture the table takes. */
  fit(portrait: string): Promise<string>;
  /** Something the screen shows has changed. */
  changed(): void;
  /** Returns how to call it off. */
  wait(ms: number, run: () => void): () => void;
}

type Refusal = NonNullable<Awaited<ReturnType<TableFile['take']>>>;
const placeOf = (view?: View): Place | undefined => {
  const { root, epoch, n } = view?.sheet ?? {};
  return root && epoch && n !== undefined ? { root, epoch, n } : undefined;
};
const sameTable = (a: Place, b: Place) => a.root === b.root && a.epoch === b.epoch;
const samePlace = (a: Place | undefined, b: Place) => !!a && sameTable(a, b) && a.n === b.n;
/** The table leaves out an empty list of effects: the last one that has ended must leave the sheet too. */
const effectsOf = (token: Token): Token => ({ ...token, effects: token.effects ?? [] });
const liveOf = (view: View, fight = view) => ({
  ...view.sheet!, self: view.self!, token: effectsOf(view.tokens.find(t => t.id === view.self)!), turn: fight.turn, inCombat: !!fight.initiative,
  clock: view.clock, names: Object.fromEntries(view.tokens.map(t => [t.id, t.name])),
});
/** Only the errors with words for the player go through: those of a check or of the program have names of their own. */
const wordsOf = (error: unknown, or: string) => error instanceof Error && error.name === 'Error' && error.message || or;
const looks = ({ supplement: _books, updatedAt: _at, ...hero }: Character) => JSON.stringify(hero);

const pauses = [1000, 3000, 10_000, 30_000];
/** How long an edit waits for the answer to another command and for a fresh hero, and how often it runs anew. */
const patience = 20_000, runs = 6;
const unread = msg('Не удалось открыть героя. Сверьте версию листа с мастером.');
const silent = msg('Стол не ответил. Проверьте число и повторите.');
const refusals: Partial<Record<string, string>> = {
  range: msg('Запас уже потрачен или полон.'), stale: msg('Стол меняет героя прямо сейчас. Повторите.'),
  invalid: msg('Стол не примет такую правку. Проверьте характеристики и ресурсы.'), lost: silent, save: ru.saveError,
};

export function createSeatedHero(deps: SeatedDeps) {
  let seen: Seen = {}, copy: Copy | undefined, line: object | undefined, records: Records | undefined, closed = false, problem = '';
  let request: object | undefined, pause: (() => void) | undefined, failures = 0;
  /** The view that is behind the copy, or that the table has turned a request away at: the next one is waited for. */
  let behind: View | undefined;
  /** The hero of the table this sheet cannot open. */
  let shut: Place | undefined;
  /** An own command is on its way. The view with its result comes before the answer. */
  let sending = false, drawn = '';
  let waiters: (() => void)[] = [];
  /** Notes to new things: the edit is taken before the thing is on the screen. */
  let owed: Texts = {};
  /** Records of other campaigns that have not been sent: they wait for their table. */
  const parked = new Map<string, Records>(), drafts = new Map<string, Texts>();

  const wake = () => { for (const go of waiters.splice(0)) go(); };
  const tell = (words: string) => {
    if (problem === words) return;
    problem = words;
    deps.changed();
  };
  const words = () => { const hero = deps.shown(); return hero ? textsOf(hero) : {}; };
  const ready = () => {
    const here = placeOf(seen.view);
    return !!here && samePlace(copy, here) && line === seen.line && !problem;
  };

  function recordsOf({ root, from }: Copy): Records {
    const known = parked.get(root);
    if (known) return known;
    const made = createRecords({
      mine: () => copy?.root === root ? words() : drafts.get(root) ?? {},
      show(texts) {
        const hero = deps.shown();
        if (copy?.root === root && hero) deps.show(dressed(hero, texts));
      },
      save: set => deps.fetch(seen.view!, '/texts', { method: 'PUT', body: JSON.stringify({ set }), keepalive: JSON.stringify(set).length < 30_000 }),
      kept: () => deps.shelf.get(root, from), keep: rows => deps.shelf.set(root, from, rows),
      live: () => copy?.root === root && line === seen.line && !seen.closed,
      changed: deps.changed, wait: deps.wait,
    });
    parked.set(root, made);
    return made;
  }
  /** He comes back as if for the first time. What the table had then, next to a page with no texts, would look erased by the player. */
  function forget(root: string) {
    parked.get(root)?.close();
    parked.delete(root);
  }
  const dressed = (hero: Character, texts: Texts) => withTexts(wordless(hero), texts);

  /** The copy with the numbers of the view. */
  function draw() {
    const { view, fight } = seen;
    if (!copy || !view) return;
    try {
      const bare = projectResources(applyTableRests(copy.hero, view.sheet!.rests), liveOf(view, fight));
      const old = deps.shown();
      const come = bare.inventory.map(({ uid }) => 'item:' + uid).filter(key => owed[key] !== undefined);
      let hero = dressed(bare, { ...words(), ...Object.fromEntries(come.map(key => [key, owed[key]!])) });
      for (const key of come) delete owed[key];
      if (old && old.id === hero.id) hero = lostNotes(old, hero);
      const now = looks(hero);
      tell('');
      if (now !== drawn || old?.supplement !== hero.supplement) {
        drawn = now;
        deps.show(hero);
      }
    } catch (error) { tell(wordsOf(error, unread)); }
  }

  function see(next: Seen = seen) {
    if (closed) return;
    seen = next;
    const { view } = seen, here = placeOf(view);
    if (view && here && view !== behind) {
      if (samePlace(copy, here)) {
        behind = undefined;
        draw();
        if (line !== seen.line && !seen.closed) load();
      } else if (!sending && !seen.closed) {
        // Another hero than the one that has not opened, so there is nothing to wait for.
        if (shut && !samePlace(shut, here)) {
          pause?.();
          pause = shut = undefined;
        }
        load();
      }
    }
    records?.see();
    wake();
  }

  function later(text = problem) {
    pause?.();
    pause = deps.wait(pauses[Math.min(failures++, pauses.length - 1)]!, () => {
      pause = undefined;
      see();
    });
    tell(text);
  }

  async function load() {
    if (request || pause) return;
    const own = request = {}, { view, line: over } = seen, books = copy?.books;
    let came: Came | undefined, status = 0;
    try {
      const answer = await deps.fetch(view!, books ? '?books=' + books : '');
      status = answer.status;
      if (answer.ok) came = await answer.json() as Came;
    } catch { /* No connection, or something else has answered in the place of the table. */ }
    if (closed || request !== own) return;
    request = undefined;
    // The connection is another one by now, and the answer may be older than what it has brought.
    if (over !== seen.line) return see();
    // The hero is on another phone, or the GM has closed the place. The connection hears of it too, and a new view follows.
    if (status === 401 || status === 403 || status === 409) return void (behind = view);
    if (status === 404) return bring();
    if (!came || typeof came.character !== 'string' || !Number.isSafeInteger(came.n)) {
      return seen.closed ? undefined : later(copy ? problem : msg('Герой не загрузился со стола. Повторяем.'));
    }
    open(came);
  }

  /** The hero of the answer in the place of the former one. */
  function open(came: Came) {
    const view = seen.view!, here = placeOf(view)!, { root, epoch, n, from, texts } = came;
    const kept = came.books === 'same' ? copy?.hero.supplement : undefined;
    let hero: Character;
    try {
      hero = campaignHero({ characterId: view.sheet!.characterId, character: came.character, portrait: came.portrait,
        ...(kept ? { books: JSON.stringify(kept) } : came.books && came.books !== 'same' && { books: came.books.data }) }, liveOf(view, seen.fight));
    } catch (error) {
      // The numbers may be those of another version of the sheet, on its way here.
      if (!samePlace(came, here)) return later();
      shut = here;
      later(wordsOf(error, unread));
      return;
    }
    take({ root, epoch, n, from, books: came.books === 'same' ? copy?.books : came.books?.hash,
      // The catalogue is kept by the very object of the books, so the one that is here already stays.
      hero: { ...hero, created: true, ...(kept && { supplement: kept }) } }, texts);
  }

  function take(next: Copy, texts: Rows) {
    // The hero of another file has taken the place of this one, with texts of his own.
    const replaced = copy?.root === next.root && copy.from !== undefined && next.from !== undefined && copy.from !== next.from;
    const same = copy?.root === next.root && !replaced, last = same ? copy!.hero : undefined;
    if (copy && !same) {
      owed = {};
      if (records?.waiting && !replaced) drafts.set(copy.root, words());
      else forget(copy.root);
    }
    const first = !same && !replaced && !drafts.has(next.root), came = first ? deps.brought() : undefined;
    const things = new Set((seen.view!.sheet!.inventory ?? next.hero.inventory).map(item => item.uid)), shown = deps.shown();
    // A thing that is gone leaves its note in the diary under its name.
    const mine = same && shown ? textsOf(lostNotes(shown, { ...shown, inventory: shown.inventory.filter(item => things.has(item.uid)) })) : drafts.get(next.root) ?? (came ? textsOf(came.hero) : {});
    drafts.delete(next.root);
    // A home hero gives only what the table has never had. A note to a thing the hero of the table does not have stays at home with the thing.
    if (came && !came.all) for (const key of Object.keys(mine)) {
      if (Object.hasOwn(texts, key) || key.startsWith('item:') && !things.has(key.slice(5))) delete mine[key];
    }
    records = recordsOf(next);
    copy = { ...next, hero: { ...wordless(next.hero), ...(last && Object.fromEntries(begun.flatMap(key => last[key] ? [[key, last[key]]] : []))) } };
    line = seen.line;
    failures = 0;
    drawn = '';
    const now = records.met(texts, mine, things);
    // With the things of the table: a note to one that has just come would have nowhere to lie, and look erased by the player.
    deps.show(dressed(shown && same ? { ...shown, inventory: copy.hero.inventory } : copy.hero, now));
    if (!samePlace(copy, placeOf(seen.view)!)) behind = seen.view;
    else draw();
    deps.changed();
    records.see();
    wake();
  }

  /** The table keeps the seat of the hero and no sheet: he has come by an earlier version. The one of this device goes there whole. */
  function bring() {
    const view = seen.view!, here = placeOf(view)!, own = deps.brought()?.hero ?? (copy && sameTable(copy, here) ? deps.shown() : undefined);
    if (!own) {
      behind = view;
      return tell(msg('У стола нет листа этого героя. Отключитесь и войдите с файлом героя.'));
    }
    take({ ...here, hero: { ...cloneHero(own), created: true } }, {});
    void commit(() => {}, undefined, true).then(refusal => { if (refusal) tell(refusal); });
  }

  const nextView = (ms: number) => new Promise<void>(resolve => {
    const stop = deps.wait(ms, done);
    function done() {
      stop();
      waiters = waiters.filter(go => go !== done);
      resolve();
    }
    waiters.push(done);
  });
  const deliver = (command: Command) => new Promise<{ id?: string; reason?: string }>(resolve =>
    deps.send(command, id => resolve({ id }), reason => resolve({ reason })));

  /** The number of the books at the table. undefined: the same ones as in the copy. */
  async function booksOf({ supplement }: Character): Promise<string | null | undefined> {
    if (supplement === copy!.hero.supplement && (copy!.books || !supplement)) return;
    if (!supplement) return null;
    const data = JSON.stringify(supplement);
    if (copy!.books && data === JSON.stringify(copy!.hero.supplement)) return;
    return putBooks(data);
  }
  async function putBooks(data: string): Promise<string> {
    const answer = await deps.fetch(seen.view!, '/books', { method: 'PUT', body: JSON.stringify({ data }) });
    const body = await answer.json() as { hash?: string; message?: string };
    if (!answer.ok || !body.hash) throw Error(body.message || silent);
    return body.hash;
  }

  /** Puts on the screen the texts the edit itself has changed. The player types while the command is on its way, and his
   * words stay. A note to a thing the edit has thrown away goes to the diary with the view, see draw. */
  function rewrite(before: Character, after: Character) {
    const hero = deps.shown(), was = textsOf(before), next = textsOf(after), now = words(), texts: Texts = {};
    // The player has got up from the table meanwhile.
    if (!hero) return;
    const gone = new Set(before.inventory.map(item => 'item:' + item.uid));
    for (const { uid } of after.inventory) gone.delete('item:' + uid);
    for (const key of Object.keys({ ...was, ...next })) {
      const old = was[key] ?? '', text = next[key] ?? '', here = now[key] ?? '';
      if (text !== old && key.startsWith('item:') && !hero.inventory.some(({ uid }) => key === 'item:' + uid) && !gone.has(key)) owed[key] = text;
      else if (text !== old && !gone.has(key)) texts[key] = here === old ? text : joinText(key, text, here, msg('С телефона'), Date.now());
    }
    if (Object.keys(texts).length) deps.show(withTexts(hero, texts));
  }

  async function run(mutate: (c: Character) => void, label?: string, everything?: true): Promise<string | undefined> {
    const until = Date.now() + patience;
    for (let left = runs; left > 0;) {
      if (seen.closed) return seen.closed;
      if (closed || Date.now() > until) return silent;
      if (problem) return problem;
      if (!ready()) {
        await nextView(500);
        continue;
      }
      const view = seen.view!, before = deps.shown()!, after = cloneHero(before);
      mutate(after);
      const step: Step | undefined = everything ? { whole: after } : stepOf(before, after, view, label);
      if (step && 'refused' in step) return step.refused;
      let command: Command | undefined, books: string | null | undefined;
      if (step && 'whole' in step) {
        books = await booksOf(step.whole);
        if (seen.view !== view) continue;
        command = wholeCommand(everything ? undefined : before, step.whole, view, books, step);
      } else if (step && 'command' in step) command = step.command;
      if (command) {
        sending = true;
        const { id, reason } = await deliver(command);
        sending = false;
        if (reason) {
          see();
          // Another command is on its way, or somebody has changed the hero: the same edit runs again on what comes.
          if (reason === 'busy' || reason === 'stale') {
            if (reason === 'stale') left--;
            if (seen.view === view) await nextView(reason === 'busy' ? 120 : 1000);
            continue;
          }
          return refusals[reason] ?? ru[reason as 'answer'] ?? silent;
        }
        const n = id === undefined ? NaN : Number(id), { type } = command;
        if (type === 'hero') copy = { ...copy!, n, hero: { ...wordless((step as { whole: Character }).whole) }, books: books === null ? undefined : books ?? copy!.books };
        // The things live in the view, and the copy only learns its new number.
        else if (type === 'inventory' && Number.isSafeInteger(n)) copy = { ...copy!, n };
        if (!samePlace(copy, placeOf(seen.view)!)) behind = seen.view === view ? view : undefined;
      } else if (step && 'here' in step) copy = { ...copy!, hero: { ...copy!.hero, ...step.here } };
      rewrite(before, after);
      see();
      // The number on the screen comes from the table alone, so the edit is over when it is there.
      if (command && seen.view === view) await nextView(1500);
      return;
    }
    return refusals['stale'];
  }

  /** The hero of a file in the place of the present one, or beside him. */
  async function exchange(way: 'replace' | 'copy', hero: Character, saved: number, nights?: string[]): Promise<Refusal | undefined> {
    const until = Date.now() + patience, why = (words: string) => ({ why: words }), lacks = booksReason(hero);
    // The table would take him, and then no phone could open him.
    if (lacks) return why(lacks);
    // A picture nobody can open is no reason to leave the hero out.
    const portrait = !hero.portrait || showable(hero.portrait) ? hero.portrait ?? null : await deps.fit(hero.portrait).catch(() => null);
    // The last words belong to the hero who is here now.
    for (records?.flush(); records?.waiting; await nextView(200)) {
      if (seen.closed) return why(seen.closed);
      if (records.state === 'full') return why(ru.texts);
      if (closed || Date.now() > until) return why(msg('Последние записи прежнего героя ещё не дошли до стола. Повторите чуть позже.'));
    }
    let books: string | null = null;
    if (hero.supplement) books = await putBooks(JSON.stringify(hero.supplement));
    while (Date.now() < until) {
      if (seen.closed) return why(seen.closed);
      const view = seen.view!;
      sending = true;
      const { reason } = await deliver(fileCommand(way, hero, saved, view, { books, portrait, nights }));
      sending = false;
      if (reason === 'busy') {
        await nextView(120);
        continue;
      }
      if (reason === 'duplicateHero') return { why: ru.duplicateHero, taken: true };
      if (reason) {
        see();
        // A question of the table holds a hero just like a fight.
        if (reason === 'fight' && !inFight(view)) return why(msg('Стол ждёт ответа на вопрос. Взять героя из файла можно сразу после него.'));
        return why(reason === 'lost' ? msg('Стол не ответил. Повторите: второго героя от этого не будет.') : refusals[reason] ?? ru[reason as 'answer'] ?? silent);
      }
      // The view with him may be here already, or it comes next.
      if (seen.view === view && way === 'replace') behind = view;
      see();
      if (way === 'replace' && !ready()) await nextView(3000);
      return;
    }
    return why(silent);
  }

  let queue: Promise<unknown> = Promise.resolve();
  /** The only door. One edit at a time: the next one is counted from the hero the former has made. */
  function commit(mutate: (c: Character) => void, label?: string, everything?: true): Promise<string | undefined> {
    if (seen.closed) return Promise.resolve(seen.closed);
    const done = queue.then(() => run(mutate, label, everything)).catch(error => {
      sending = false;
      return wordsOf(error, silent);
    });
    queue = done;
    return done;
  }

  return {
    see, commit,
    /** undefined: done. After a copy the table names another hero, and Session.tsx goes after him. */
    file(way: 'replace' | 'copy', hero: Character, saved: number, nights?: string[]): Promise<Refusal | undefined> {
      if (seen.closed) return Promise.resolve({ why: seen.closed });
      const done = queue.then(() => exchange(way, hero, saved, nights)).catch(error => {
        sending = false;
        return { why: wordsOf(error, silent) };
      });
      queue = done;
      return done;
    },
    /** Whose copy is here. undefined: none has come yet. */
    get root() { return copy?.root; },
    get problem() { return problem; },
    /** The table has everything the player has written. */
    get kept() { return !!records && !records.waiting && ready(); },
    get records(): TableTexts['state'] { return records?.state ?? 'saved'; },
    async past(key: string) {
      const answer = await deps.fetch(seen.view!, '/texts/past?key=' + encodeURIComponent(key));
      return (await answer.json() as { days: { day: string; at: number; text: string }[] }).days;
    },
    /** «Повторить». */
    again() {
      pause?.();
      pause = behind = undefined;
      problem = '';
      deps.changed();
      see();
    },
    flush: () => records?.flush(),
    /** The player gets up from the table: nothing of the hero stays on the page. */
    leave() {
      records?.flush();
      if (copy) forget(copy.root);
      owed = {};
      pause?.();
      copy = records = line = request = pause = behind = undefined;
      seen = {};
      problem = drawn = '';
      failures = 0;
      wake();
    },
    close() {
      records?.flush();
      closed = true;
      pause?.();
      for (const row of parked.values()) row.close();
      wake();
    },
  };
}
export type SeatedHero = ReturnType<typeof createSeatedHero>;
