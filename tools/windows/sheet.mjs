// The table and the Windows app consume the same immutable SRD artifact.
// Unpack only manifest entries and check every file before touching dist.
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';

const web = resolve(import.meta.dirname, '../../packages/web');
const manifest = createRequire(import.meta.url).resolve('@garizs/dnd-sheet-srd/package.json');
const info = JSON.parse(readFileSync(manifest, 'utf8'));
const sha = /^[0-9a-f]{40}$/;
const read = name => readFileSync(join(dirname(manifest), name));
const core = JSON.parse(readFileSync(join(web, '../shared/package.json'))).dependencies['@garizs/dnd-core'];
const serverCore = JSON.parse(readFileSync(join(web, '../server/package.json'))).dependencies['@garizs/dnd-core'];
if (info.name !== '@garizs/dnd-sheet-srd' || ![info.source, info.client, info.core].every(id => sha.test(id))
    || core !== serverCore || core !== 'https://codeload.github.com/garizs/dnd-core/tar.gz/' + info.core) {
  throw Error('Проверьте версии листа, клиента и Core.');
}

export function sheetFiles() {
  if (!Number.isInteger(info.chunks) || info.chunks < 1 || info.chunks > 128) throw Error('Invalid SRD archive');
  const chunks = Array.from({ length: info.chunks }, (_, i) => read(i + '.gz'));
  const data = gunzipSync(Buffer.concat(chunks), { maxOutputLength: 32 * 1024 * 1024 });
  const files = new Map();
  let start = 0;
  for (const { path, size, sha256 } of info.assets) {
    if (!/^(?:assets\/)?[\w.-]+\.(?:js|css|html|webmanifest|woff2?|png|svg|md|txt)$/.test(path)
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

if (import.meta.main) {
  if (process.argv[2] === '--source') console.log(info.source);
  else {
    const files = sheetFiles();
    const out = join(web, 'dist/sheet');
    rmSync(out, { recursive: true, force: true });
    mkdirSync(join(out, 'assets'), { recursive: true });
    for (const [name, data] of files) writeFileSync(join(out, name), data);
    console.log('SRD', info.source, 'client', info.client, 'Core', info.core, files.size, 'files');
  }
}
