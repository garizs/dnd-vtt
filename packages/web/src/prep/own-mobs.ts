import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { freeName, LibraryError, type LibrarySummary, type MobStart, type OwnMobItem, type StuckMob } from '@vtt/shared/table/library.ts';
import { openPrep, type PrepAddress } from './address.ts';
import { msg } from '../table/i18n.ts';
import { explain, notAbove, steps } from './book-list.ts';
import { readMobs, sameMob, saveMobs, type FiledMob } from './mob-file.ts';
import { mobLibrary, mobSaves } from './mob-saves.ts';

/* The GM's own mobs for the pages of the preparation: the list, a new one, the one that is being edited. */

export type OwnRow = Extract<LibrarySummary, { kind: 'mob' }>;
export const useMobSaves = () => { useSyncExternalStore(mobSaves.listen, mobSaves.version, mobSaves.version); return mobSaves; };

const plain = (text: string) => text.toLowerCase().replaceAll(/* i18n-data */ 'ё', /* i18n-data */ 'е');
/** By name, a copy beside the one it was made from: «Волк», «Волк (2)», «Волк (10)». */
export const ownOf = (rows: readonly OwnRow[], { query, kind, top = steps.length - 1 }: { query: string; kind: string | null; /** Place in steps. */ top?: number },
  /** Whom the book finds by these words: it knows the English names, and a mob is made from one of them. */ book?: ReadonlySet<string>): OwnRow[] =>
  rows.filter(row => (!kind || row.family === kind) && (top === steps.length - 1 || row.cr !== undefined && notAbove(row.cr, top))
    && (plain(row.name + ' ' + (row.from ?? '')).includes(plain(query.trim())) || !!row.from && !!book?.has(row.from)))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));

/** The last list draws the page at once, and the answer of the library corrects it. */
let kept: OwnRow[] | undefined;
export function useOwnMobs() {
  const [rows, setRows] = useState(kept), [error, setError] = useState(''), [attempt, again] = useState(0);
  const saved = useSyncExternalStore(mobSaves.listen, mobSaves.saved, mobSaves.saved);
  useEffect(() => {
    let live = true;
    mobLibrary.list({ kind: 'mob' }).then(found => {
      kept = found.filter((row): row is OwnRow => row.kind === 'mob');
      if (!live) return;
      setRows(kept);
      setError('');
    }, problem => { if (live) setError(explain(problem)); });
    return () => { live = false; };
  }, [saved, attempt]);
  useEffect(() => {
    // Another computer or browser may have changed the library meanwhile.
    const back = () => again(n => n + 1);
    addEventListener('focus', back);
    return () => removeEventListener('focus', back);
  }, []);
  return { rows, error, again: () => again(n => n + 1) };
}

/** «Волк» and «Волк (2)» are of one family: the file and the library may have counted them differently. */
const stem = (name: string) => name.replace(/ \(\d+\)$/, '');
/** Which mobs of a file are on the shelf to the last number, and their numbers there. The own name goes first, then a copy beside it.
 * Two equal mobs of a file are two on the shelf too. */
async function alreadyHere(mobs: readonly FiledMob[], shelf: readonly LibrarySummary[]) {
  const found = new Map<FiledMob, string>(), used = new Set<string>(), read = new Map<string, OwnMobItem | undefined>(), names = new Set(shelf.map(({ name }) => name));
  const open = async (id: string) => {
    if (read.has(id)) return read.get(id);
    // The last edit counts too.
    await mobSaves.flush(id);
    const mob = await mobLibrary.mob(id).catch(problem => { if (problem instanceof LibraryError && problem.status === 404) return undefined; throw problem; });
    read.set(id, mob);
    return mob;
  };
  for (const near of [(a: string, b: string) => a === b, (a: string, b: string) => stem(a) === stem(b)]) for (const mob of mobs) {
    // A free name is a mob that is not here.
    if (found.has(mob) || !names.has(mob.name)) continue;
    for (const { id, name } of shelf) if (!used.has(id) && near(name, mob.name)) {
      const own = await open(id);
      if (!own || !sameMob(mob, own)) continue;
      found.set(mob, id);
      used.add(id);
      break;
    }
  }
  return found;
}
/** Takes the mobs of a file, or puts mobs into one. A mob that is on the shelf already, to the last number, is not made twice.
 * Another one with a name that is taken gets a number, nothing of the library is written over.
 * A mob that is not in the library is the same one again, and the scenes that were made with it follow it. */
export function useMobFile() {
  const [busy, setBusy] = useState<'in' | 'out'>(), [error, setError] = useState(''), [done, setDone] = useState(''), going = useRef(false);
  async function go(way: 'in' | 'out', work: () => Promise<string>) {
    if (going.current) return;
    going.current = true;
    setBusy(way);
    setError('');
    setDone('');
    try { setDone(await work()); }
    catch (problem) { setError(explain(problem)); }
    finally {
      going.current = false;
      setBusy(undefined);
    }
  }
  const take = (file: File, onTaken: (id: string) => void) => go('in', async () => {
    const mobs = await readMobs(file), shelf = await mobLibrary.list({ kind: 'mob' }), names = new Set(shelf.map(({ name }) => name)), same = await alreadyHere(mobs, shelf);
    const stuck: StuckMob[] = [];
    let taken = 0;
    try {
      for (const mob of mobs) {
        if (same.has(mob)) continue;
        const { id: was, ...input } = mob, name = names.has(mob.name) ? freeName(mob.name, names) : mob.name, { id, stuck: left = [] } = await mobLibrary.create({ ...input, name }, was);
        names.add(name);
        stuck.push(...left);
        if (!taken++) onTaken(id);
      }
    } catch (problem) { throw Error(taken ? msg`Загружено ${taken} из ${mobs.length}. ${explain(problem)}` : explain(problem)); }
    finally { if (taken) mobSaves.brought(stuck); }
    if (!taken) {
      onTaken(same.get(mobs[0]!)!);
      return msg('Все мобы из файла уже на полке.');
    }
    return taken < mobs.length ? msg`Загружено из файла: ${taken}, уже на полке: ${mobs.length - taken}` : msg`Загружено из файла: ${taken}`;
  });
  const save = (ids: readonly string[]) => go('out', async () => {
    const mobs: OwnMobItem[] = [];
    for (const id of ids) {
      // The last edit is in the file too.
      await mobSaves.flush(id);
      if (mobSaves.unsaved(id)) throw Error(msg('Сначала нужно сохранить последнюю правку.'));
      mobs.push(await mobLibrary.mob(id));
    }
    saveMobs(mobs);
    return '';
  });
  return { busy, error, done, take, save, calm: () => { setError(''); setDone(''); } };
}

/** The one that has just been made: its name is ready to be typed over. */
let fresh: string | undefined;
export const isFresh = (id: string) => fresh === id;
export const known = () => { fresh = undefined; };

/** Makes a new mob and opens it. Pressed twice in a row, it still makes one. */
export function useMake() {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), going = useRef(false), here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  async function run(make: () => Promise<OwnMobItem>, back?: Pick<PrepAddress, 'scene'>) {
    if (going.current) return;
    going.current = true;
    setBusy(true);
    setError('');
    try {
      const mob = await make();
      mobSaves.take(mob);
      mobSaves.touch(mob.id);
      // The GM who has gone to another page meanwhile is not dragged back: the new one waits among the others.
      if (!here.current) return;
      fresh = mob.id;
      openPrep({ page: 'mobs', mob: mob.id, ...back });
    } catch (problem) { if (here.current) setError(explain(problem)); }
    finally {
      going.current = false;
      if (here.current) setBusy(false);
    }
  }
  return { busy, error, make: (start: MobStart, back?: Pick<PrepAddress, 'scene'>) => run(() => mobLibrary.make(start), back), run, calm: () => setError('') };
}
