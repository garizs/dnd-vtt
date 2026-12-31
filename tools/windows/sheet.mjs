// The table and the Windows app consume the same immutable SRD artifact.
// Unpack only manifest entries and check every file before touching dist.
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { linkedVersion, sameAsSheet, tableCore } from '../pins.mjs';

const web = resolve(import.meta.dirname, '../../packages/web');
const sha = /^[0-9a-f]{40}$/;
const pinned = id => sha.test(id) || linkedVersion.test(id);

// December 2026: 50 MiB unpacked and 46 parts of 1 MiB, nearly all of it drawings.
// tools/build-srd.mjs in dnd-sheet stops at the same limits.
const MiB = 1024 * 1024;
export const limits = { parts: 128, unpacked: 128 * MiB };

/** A released sheet names its commit. A linked one is packed before the commit and names only its contents. */
export function checkVersions(info, core) {
  const known = info.source === undefined ? linkedVersion.test(info.version) : sha.test(info.source);
  if (info.name !== '@garizs/dnd-sheet-srd' || !known || !pinned(info.client) || !pinned(info.core)) {
    throw Error('Проверьте версии листа, клиента и Core.');
  }
  if (info.core !== core) {
    throw Error(`Разный Core: у стола ${core}, у листа внутри стола ${info.core}. Запустите node tools/link.mjs.`);
  }
}

export function unpackSheet(info, read) {
  if (!Number.isInteger(info.chunks) || info.chunks < 1 || info.chunks > limits.parts) throw Error('Invalid SRD archive');
  const chunks = Array.from({ length: info.chunks }, (_, i) => read(i + '.gz'));
  const data = gunzipSync(Buffer.concat(chunks), { maxOutputLength: limits.unpacked });
  const files = new Map();
  let start = 0;
  for (const { path, size, sha256 } of info.assets) {
    if (!/^(?:assets\/)?[\w.-]+\.(?:js|css|html|webmanifest|woff2?|png|webp|svg|md|txt)$/.test(path)
        || files.has(path) || !Number.isSafeInteger(size) || size < 1) throw Error('Invalid SRD entry: ' + path);
    const bytes = data.subarray(start, start + size);
    if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== sha256) throw Error('SRD hash: ' + path);
    files.set(path, bytes);
    start += size;
  }
  if (start !== data.length || !files.get('index.html')?.toString().includes('/sheet/assets/')
      || !files.get('NOTICE.txt')?.toString().includes('creativecommons.org/licenses/by/4.0')
      || !files.has('NOTICE.md') || !files.has('sw.js')) throw Error('Incomplete SRD package');
  // Fail closed if a publisher accidentally bundles the personal catalogue.
  const catalog = [...files].filter(([path]) => /^assets\/catalog-[\w-]+\.js$/.test(path));
  const sources = new Set(catalog.flatMap(([, bytes]) => Array.from(
    bytes.toString().matchAll(/"source":"([^"]+)"/g), match => match[1])));
  if (sources.size !== 1 || !sources.has('srd')) throw Error('Требуется отдельный каталог SRD.');
  return files;
}

const manifest = () => createRequire(import.meta.url).resolve('@garizs/dnd-sheet-srd/package.json');

export function sheetFiles() {
  const path = manifest(), info = JSON.parse(readFileSync(path, 'utf8')), core = tableCore();
  checkVersions(info, core);
  sameAsSheet(core);
  return { info, files: unpackSheet(info, name => readFileSync(join(dirname(path), name))) };
}

if (import.meta.main) {
  const { info, files } = sheetFiles();
  if (process.argv[2] === '--source') {
    if (!info.source) throw Error('Лист собран из рабочей ветки, коммита у него нет.');
    console.log(info.source);
  } else {
    const out = join(web, 'dist/sheet');
    rmSync(out, { recursive: true, force: true });
    mkdirSync(join(out, 'assets'), { recursive: true });
    for (const [name, data] of files) writeFileSync(join(out, name), data);
    console.log('SRD', info.source ?? info.version, 'client', info.client, 'Core', info.core, files.size, 'files');
  }
}
