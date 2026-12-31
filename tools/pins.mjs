// Which Core this table is pinned to. A release takes the archive of a commit
// (40 hex), a working branch takes the file packed by tools/link.mjs, whose
// version ends with a hash of the contents. The sheet repeats this check.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const linkedVersion = /^\d+\.\d+\.\d+-rework\.[0-9a-f]{12}$/;

/** "https://…/tar.gz/<sha>" → sha, "file:…/garizs-dnd-core-<version>.tgz" → version. */
export function pinId(spec) {
  return /^https:\/\/codeload\.github\.com\/garizs\/[\w-]+\/tar\.gz\/([0-9a-f]{40})$/.exec(spec)?.[1]
    ?? /^file:(?:[^/]+\/)*garizs-[a-z-]+-(\d+\.\d+\.\d+-rework\.[0-9a-f]{12})\.tgz$/.exec(spec)?.[1];
}

/** The server decides, the player's screen explains. Both must use one Core. */
export function tableCore(root = resolve(import.meta.dirname, '..')) {
  const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const ids = ['shared', 'server'].map(name => {
    const id = pinId(read(`packages/${name}/package.json`).dependencies['@garizs/dnd-core'] ?? '');
    if (!id) throw Error(`Нужна точная версия @garizs/dnd-core в packages/${name}/package.json.`);
    // An old node_modules would run other rules than package.json says.
    const installed = `packages/${name}/node_modules/@garizs/dnd-core/package.json`;
    if (linkedVersion.test(id) && (!existsSync(join(root, installed)) || read(installed).version !== id)) {
      throw Error(`В packages/${name} установлен не тот Core. Нужен ${id}. Выполните pnpm install --frozen-lockfile.`);
    }
    return id;
  });
  if (ids[0] !== ids[1]) throw Error(`Разный Core внутри стола: shared ${ids[0]}, server ${ids[1]}. Запустите node tools/link.mjs.`);
  return ids[0];
}

/** The packed sheet may agree with the table while the folder next door has moved to other rules.
 *  Only a working branch looks there: released versions are pinned one after another. */
export function sameAsSheet(core, sheet = process.env.DND_SHEET_DIR ?? resolve(import.meta.dirname, '../../dnd-sheet')) {
  const file = join(sheet, 'package.json');
  if (!linkedVersion.test(core) || !existsSync(file)) return;
  const spec = JSON.parse(readFileSync(file, 'utf8')).dependencies?.['@garizs/dnd-core'] ?? 'не указан', id = pinId(spec) ?? spec;
  if (id !== core) throw Error(`Разный Core: у стола ${core}, у листа ${id} в папке ${sheet}. Запустите node tools/link.mjs.`);
}