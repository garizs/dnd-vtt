// Package only the release files. The surrounding work directory can also
// contain developer profiles, unpacked code and disposable test campaigns.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkPaths } from '../../packages/desktop/src/build-checks.ts';

const here = import.meta.dirname;
const { zipSync, unzipSync } = createRequire(resolve(here, '../../packages/server/package.json'))('fflate');
const output = resolve(here, '../../../work/windows');
const exe = 'DndVtt-win-x64.exe';
const sums = exe + '.sha256';
const guide = 'Запуск.txt';
const archive = 'DndVtt-win-x64.zip';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = name => {
  const file = join(output, name);
  assert(lstatSync(file).isFile(), 'Ожидался обычный файл ' + name);
  return readFileSync(file);
};

const files = { [exe]: read(exe), [sums]: read(sums), [guide]: read(guide) };
assert.equal(files[sums].toString().trim(), digest(files[exe]) + '  ' + exe, 'Контрольная сумма EXE не совпадает');
assert.equal(files[guide].toString().replace(/^\uFEFF/, '').replaceAll('\r\n', '\n'),
  readFileSync(join(here, guide), 'utf8').replaceAll('\r\n', '\n'), 'Памятка устарела');
const check = checkPaths([homedir(), here, output]);
for (const bytes of Object.values(files)) check(bytes);

// The ZIP local date has no time zone. Fix its fields for repeatable builds.
const bytes = zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
const unpacked = unzipSync(bytes);
assert.deepEqual(Object.keys(unpacked).sort(), Object.keys(files).sort());
for (const [name, original] of Object.entries(files)) {
  assert.equal(digest(unpacked[name]), digest(original), 'Ошибка упаковки ' + name);
}
writeFileSync(join(output, archive), bytes);
const hash = digest(bytes);
assert.equal(digest(read(archive)), hash, 'Ошибка записи архива');
writeFileSync(join(output, archive + '.sha256'), hash + '  ' + archive + '\n');
console.log(archive, bytes.length, hash);
