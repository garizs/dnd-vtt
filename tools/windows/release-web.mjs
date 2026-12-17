// Extract only the static web root of the local, trusted Windows build for
// Playwright. The web tests then run against the bytes the group will receive.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, cpSync, existsSync, lstatSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { scratch } from './scratch.mjs';

assert(process.argv.length === 4, 'Укажите проверенный EXE и новую папку для его веб-клиентов.');
const exe = resolve(process.argv[2]);
const target = resolve(process.argv[3]);
assert(lstatSync(exe).isFile() && !existsSync(target));
const workspace = scratch(resolve(import.meta.dirname, '../../../work/windows'), 'clients-');
execFileSync(exe, ['--self-test'], {
  env: { ...process.env, LOCALAPPDATA: workspace, USERPROFILE: workspace, APPDATA: workspace,
    TEMP: workspace, TMP: workspace, PATH: join(process.env.SystemRoot, 'System32') },
  cwd: workspace, windowsHide: true, timeout: 60_000, stdio: 'inherit',
});
const root = join(workspace, 'DndVtt', 'runtime');
const versions = readdirSync(root).filter(name => /^[a-f0-9]{24}$/.test(name));
assert.equal(versions.length, 1);
const web = join(root, versions[0], 'www');
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const files = readdirSync(web, { recursive: true }).filter(name => lstatSync(join(web, name)).isFile()).sort();
assert(files.includes('table.html') && existsSync(join(web, 'sheet', 'index.html')));
cpSync(web, target, { recursive: true, force: false, errorOnExist: true });
for (const name of files) assert.equal(digest(join(web, name)), digest(join(target, name)));
console.log(JSON.stringify({ exe: digest(exe), runtime: versions[0], files: files.length,
  table: digest(join(target, 'table.html')), sheet: digest(join(target, 'sheet', 'index.html')) }));
