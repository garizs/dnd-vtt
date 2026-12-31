import { crOf } from '@garizs/dnd-core/mob';
import { readAct } from '@garizs/dnd-core/mob-acts';
import type { DragEvent } from 'react';
import { z } from 'zod';
import { libraryInput, type LibraryInput, type OwnMobItem } from '@vtt/shared/table/library.ts';
import { msg } from '../table/i18n.ts';
import { download } from '../table/session-result.ts';
import { ownCard } from './book-card.ts';
import { bodyOf } from './MobBody.tsx';
import { equal } from './mob-saves.ts';

/* The GM's own mobs in a file: one or all of them, to another computer or to another GM. A mob is its recipe, its words and its
 * picture, and the number it has in the library: the scenes of a campaign that travels in a file of its own know the mob by it.
 * What the table counts by itself is counted again where the file is opened. */

const format = 'dnd-mobs', version = 1;
/** A hundred mobs with a picture each fit in. A bigger file is not of this table. */
export const fileLimit = 40 * 1024 * 1024;
type Mob = Extract<LibraryInput, { kind: 'mob' }>;
/** A file of an earlier build has no numbers: such a mob gets a new one. */
export type FiledMob = Mob & { id?: string };
const number = z.uuid().optional().catch(undefined);

/** A file thrown past its place would be opened by the browser instead of the table. */
export const keepPage = (event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); };

export const mobsFile = (mobs: readonly OwnMobItem[]) => ({ format, version, mobs: mobs.map(({ id, name, note, color, image, art, from, recipe }) =>
  ({ id, name, note, color, image, ...(art && { art }), ...(from && { from }), recipe })) });

/** For a file system: no slashes, no dots at the ends. */
const fileName = (name: string) => (name.replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '') || msg('Моб')) + '.json';
export const saveMobs = (mobs: readonly OwnMobItem[]) => download(mobsFile(mobs), fileName(mobs.length === 1 ? mobs[0]!.name : msg('Мои мобы')));

const isDict = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
/** Whether every page of the workshop can show the mob. A mob that throws there could be neither opened nor deleted. */
function shows(mob: Mob): boolean {
  if (!mob.recipe) return false;
  const own: OwnMobItem = { ...mob, recipe: mob.recipe, id: 'file', updatedAt: 0, usedAt: null };
  try { crOf(own.recipe); ownCard(own); bodyOf(own); for (const act of own.recipe.acts) readAct(own.recipe, act); return true; } catch { return false; }
}
/** The mobs of a file, ready for the library. Throws words for the GM: all of the file is good, or nothing of it is taken. */
export function mobsOf(text: string): FiledMob[] {
  let file: unknown;
  // Some programs put a mark at the beginning of a text.
  try { file = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw Error(msg('Файл повреждён или это не файл с мобами.')); }
  if (!isDict(file) || file.format !== format || !Array.isArray(file.mobs)) throw Error(msg('В этом файле нет мобов этого стола.'));
  if (typeof file.version !== 'number' || file.version > version) throw Error(msg('Файл сохранён более новой версией стола. Обновите программу.'));
  if (!file.mobs.length) throw Error(msg('В файле нет ни одного моба.'));
  return file.mobs.map((mob: unknown, i) => {
    const { id, name, note, color, image, art, from, recipe } = isDict(mob) ? mob : {};
    // The library asks for the plain numbers of every mob and counts them from the recipe.
    const read = libraryInput.safeParse({ kind: 'mob', name, note, color, image, ...(art !== undefined && { art }), ...(from !== undefined && { from }), recipe, speed: 0, reach: 0, hp: null, ac: null });
    if (!read.success || read.data.kind !== 'mob' || !shows(read.data)) throw Error(typeof name === 'string' && name.trim() ? msg`Моб «${name.trim().slice(0, 32)}» в файле повреждён. Ничего не загружено.`
      : msg`Моб номер ${i + 1} в файле повреждён. Ничего не загружено.`);
    return { ...read.data, id: number.parse(id) };
  });
}
const contentOf = ({ id: _number, name: _name, ...mob }: FiledMob) => mob;
/** Whether the mob of the library is the one of the file to the last number, whatever its own name and number are. */
export function sameMob(filed: FiledMob, own: OwnMobItem): boolean {
  // The library may keep the same thing in another shape: both are compared as a file tells them.
  try { return equal(contentOf(filed), contentOf(mobsOf(JSON.stringify(mobsFile([own])))[0]!)); } catch { return false; }
}
export async function readMobs(file: File): Promise<FiledMob[]> {
  if (file.size > fileLimit) throw Error(msg('Файл слишком большой: в нём не мобы.'));
  return mobsOf(await file.text().catch(() => { throw Error(msg('Не удалось прочитать файл. Выберите его ещё раз.')); }));
}
