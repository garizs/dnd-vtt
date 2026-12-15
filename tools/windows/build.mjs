import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { publicSheet } from './sheet.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64' || !process.versions.node.startsWith('26.')) {
  throw Error('Для сборки требуется Node.js 26 x64 на Windows.');
}
const tools = import.meta.dirname;
const spikes = resolve(tools, '../../spikes');
const sheet = resolve(spikes, '../../dnd-sheet');
const output = resolve(tools, '../../../work/windows');
mkdirSync(output, { recursive: true });
const work = mkdtempSync(join(output, 'build-'));
const exe = join(output, 'DndVtt-win-x64.exe');
const files = new Map();
const notices = new Map();
const read = path => readFileSync(path, 'utf8');
const add = (name, path) => files.set(name.replaceAll('\\', '/'), readFileSync(path));

function walk(dir, take) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    if (entry.isDirectory() && !/^(node_modules|tests?|__tests__|__fixtures__|fixtures?|examples?|docs?|benchmark[s]?|bench|coverage)$/i.test(entry.name)) walk(full, take);
    if (entry.isFile()) take(full, entry.name);
  }
}

// Resolve pnpm's actual dependency graph. Copy real files and keep conflicting
// package versions nested. No pnpm links or dependencies on the builder's PATH.
function locate(name, parent) {
  for (let dir = parent; dir !== dirname(dir); dir = dirname(dir)) {
    const root = join(dir, 'node_modules', name);
    if (existsSync(join(root, 'package.json'))) return realpathSync(root);
  }
  throw Error('Отсутствует ' + name);
}

const installed = new Map();
function dependency(name, parent, sub = '', browser = false) {
  const path = locate(name, parent);
  const pkg = JSON.parse(read(join(path, 'package.json')));
  const id = pkg.name + '@' + pkg.version;
  let dest = join('node_modules', name);
  if (installed.has(dest) && installed.get(dest) !== id) dest = join(sub, dest);
  if (browser ? notices.has(id) : installed.get(dest) === id) return;
  if (!browser) installed.set(dest, id);
  const license = readdirSync(path).filter(f => /^(licen[cs]e|copying|notice)([.-].+)?$/i.test(f));
  if (!license.length || name === '@img/sharp-win32-x64') license.push('README.md');
  notices.set(id, [id + ' — ' + pkg.license, ...license.map(file => read(join(path, file)))].join('\n'));
  if (!browser) walk(path, (file, base) => {
    if (/\.(js|cjs|mjs|json|dll|node|wasm)$/i.test(base) || license.includes(base)) {
      add(join(dest, relative(path, file)), file);
    }
  });
  if (name === 'sharp') dependency('@img/sharp-win32-x64', path, dest);
  for (const dep of Object.keys(pkg.dependencies ?? {})) dependency(dep, path, dest, browser);
}

for (const pkg of ['fastify', '@fastify/static', '@fastify/websocket', 'zod', 'sharp', 'fflate']) dependency(pkg, spikes);
for (const pkg of ['react', 'react-dom', 'lucide-react', 'qrcode', 'jsqr']) dependency(pkg, spikes, '', true);
for (const pkg of ['@tabler/icons-react', 'zustand', 'workbox-window', 'workbox-precaching', 'workbox-routing']) {
  dependency(pkg, sheet, '', true);
}
const attr = read(join(sheet, 'README.md')).split('## Лицензия контента')[1]?.trim();
if (!attr?.includes('creativecommons.org/licenses/by/4.0')) throw Error('Проверьте атрибуцию SRD.');
files.set('www/NOTICE.txt', Buffer.from([
  attr, 'Материалы SRD переведены, сокращены и адаптированы для листа персонажа и бестиария. В статблоках нормализована типографика и выделены игровые характеристики.',
  read(join(sheet, 'sources/srd/LICENSE.md')), 'Node.js ' + process.version,
  read(join(dirname(process.execPath), 'LICENSE')), ...notices.values(),
].join('\n\n')));

// Only the server's transitive source imports, never main.ts, .data or a working copy.
function server(file) {
  const name = relative(spikes, file).split(sep).join('/');
  if (files.has(name)) return;
  if (!/^(server|src)\/[\w/-]+\.ts$/.test(name)) throw Error('Неожиданный импорт ' + name);
  add(name, file);
  for (const [, ref] of read(file).matchAll(/\bfrom\s*['"](\.[^'"]+\.ts)['"]/g)) {
    server(resolve(dirname(file), ref));
  }
}
for (const name of ['table', 'lan']) server(join(spikes, 'server', name + '.ts'));
server(join(spikes, 'src/table/address.ts'));
for (const file of ['server.mjs', 'verify.mjs', 'backups.mjs', 'https.mjs']) add(file, join(tools, file));
files.set('package.json', Buffer.from('{"type":"module","private":true}'));

const dist = join(spikes, 'dist-web');
const html = read(join(dist, 'table.html'));
add('www/table.html', join(dist, 'table.html'));
add('www/icon-192.png', join(dist, 'icon-192.png'));
for (const [, url] of html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:js|css))"/g)) add('www' + url, join(dist, url));
if (!html.includes('/assets/table-')) throw Error('Сначала соберите страницы стола.');
const built = await publicSheet(work);
walk(built, file => add(join('www/sheet', relative(built, file)), file));

const bundle = join(work, 'runtime.gz');
writeFileSync(bundle, gzipSync(JSON.stringify([...files].map(([file, bytes]) => [file, bytes.toString('base64')]))));
const config = join(work, 'sea.json');
writeFileSync(config, JSON.stringify({
  main: join(tools, 'launcher.cjs'), output: exe, disableExperimentalSEAWarning: true,
  assets: { runtime: bundle },
}));
execFileSync(process.execPath, ['--build-sea=' + config], { cwd: work, stdio: 'inherit', windowsHide: true });
const hash = createHash('sha256').update(readFileSync(exe)).digest('hex');
writeFileSync(exe + '.sha256', hash + '  DndVtt-win-x64.exe\n');
console.log(exe, hash);
