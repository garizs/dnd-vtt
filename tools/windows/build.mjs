import { scratch } from './scratch.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { archiveFiles, buildTime, checkPaths } from '../../packages/desktop/src/build-checks.ts';
import unpack from '../../packages/desktop/src/runtime.cjs';
import { publicSheet } from './sheet.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64' || !process.versions.node.startsWith('26.')) {
  throw Error('Для сборки требуется Node.js 26 x64 на Windows.');
}
const tools = import.meta.dirname;
const packages = resolve(tools, '../../packages');
const desktop = join(packages, 'desktop/src');
const sheet = resolve(packages, '../../dnd-sheet');
const output = resolve(tools, '../../../work/windows');
mkdirSync(output, { recursive: true });
const work = scratch(output, 'build-');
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

for (const pkg of ['@garizs/dnd-core', 'fastify', '@fastify/static', '@fastify/websocket', 'zod', 'sharp', 'fflate']) dependency(pkg, join(packages, 'server'));
for (const pkg of ['react', 'react-dom', 'lucide-react', 'qrcode', 'jsqr']) dependency(pkg, join(packages, 'web'), '', true);
for (const pkg of ['@tabler/icons-react', 'zustand', 'workbox-window', 'workbox-precaching', 'workbox-routing']) {
  dependency(pkg, sheet, '', true);
}
const attr = read(join(sheet, 'README.md')).split('## Лицензия контента')[1]?.trim();
if (!attr?.includes('creativecommons.org/licenses/by/4.0')) throw Error('Проверьте атрибуцию SRD.');
files.set('www/NOTICE.txt', Buffer.from([
  attr, 'Материалы SRD переведены, сокращены и адаптированы для листа персонажа и бестиария. В статблоках нормализована типографика и выделены игровые характеристики.',
  'Русский перевод SRD 5.1 © 2026 Petr Radilov (OmnisGM) https://rules.omnisgm.com — CC BY 4.0 https://creativecommons.org/licenses/by/4.0/. Для бестиария адаптированы формулировки и терминология, исправлены расхождения с исходником. Источник https://github.com/OmnisGM-App/OmnisGM-Rules/tree/269e35d671f9aff0f45aeaab74fbd9fd904bc62d/src/dnd/srd-5.1',
  'В описаниях доспехов, вместимости контейнеров, отдельных предметов и заклинаний использован перевод SRD 5.1 © 2026 Petr Radilov (OmnisGM), CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/. Текст сверен с оригиналом и адаптирован к терминологии листа. Источник — https://github.com/OmnisGM-App/OmnisGM-Rules/tree/269e35d671f9aff0f45aeaab74fbd9fd904bc62d/src/dnd/srd-5.1/ru',
  read(join(sheet, 'sources/srd/LICENSE.md')), 'Node.js ' + process.version,
  read(join(dirname(process.execPath), 'LICENSE')), ...notices.values(),
].join('\n\n').replaceAll('\r\n', '\n')));

// Ship the import graph, never the workspace, diagnostics or a developer's data.
// Plain .ts files must live outside node_modules for the embedded Node runtime.
function runtimeName(file) {
  const path = relative(packages, file).split(sep).join('/');
  const match = /^(desktop|server|shared)\/src\/([\w/-]+\.(?:ts|mjs))$/.exec(path);
  if (!match || match[2] === 'main.ts') throw Error('Неожиданный импорт ' + path);
  return match[1] === 'desktop' ? match[2] : match[1] + '/' + match[2];
}

const seen = new Set();
function collect(file) {
  const name = runtimeName(file);
  if (seen.has(name)) return name;
  seen.add(name);
  const source = read(file).replace(/(\bfrom\s*['"]|\bimport\(['"])(@vtt\/[\w/.-]+|\.[^'"\n]+\.(?:mjs|ts))(['"])/g,
    (_, start, ref, end) => {
      const target = ref.startsWith('@vtt/') ? workspaceFile(ref) : resolve(dirname(file), ref);
      const to = collect(target);
      const href = relative(dirname(name), to).split(sep).join('/');
      return start + (href.startsWith('.') ? href : './' + href) + end;
    });
  files.set(name, Buffer.from(source));
  return name;
}
function workspaceFile(ref) {
  const [, pkg, ...rest] = ref.split('/');
  if (pkg !== 'server' && pkg !== 'shared') throw Error('Неожиданный пакет ' + ref);
  return join(packages, pkg, 'src', rest.join('/') || (pkg === 'server' ? 'app.ts' : 'index.ts'));
}
collect(join(desktop, 'server.mjs'));
files.set('package.json', Buffer.from('{"type":"module","private":true}'));

// Leave the developer's running table and dist/sheet untouched. Only read
// files generated by this invocation, even with another build in progress.
const web = join(packages, 'web');
const { build } = createRequire(join(web, 'package.json'))('vite');
const dist = join(work, 'public-table');
await build({ root: web, envDir: false, build: { outDir: dist, emptyOutDir: false } });
const html = read(join(dist, 'table.html'));
for (const name of ['table.html', 'icon-192.png', 'icon-512.png']) add('www/' + name, join(dist, name));
// The grid detector is loaded by new Worker(), not by a script in table.html.
for (const file of readdirSync(join(dist, 'assets'))) {
  if (!/^[\w.-]+\.(?:js|css|woff2?)$/.test(file)) throw Error('Неожиданный ресурс ' + file);
  add('www/assets/' + file, join(dist, 'assets', file));
}
const entry = html.match(/src="(\/assets\/table-[\w-]+\.js)"/)?.[1];
const worker = entry && files.get('www' + entry)?.toString().match(/\/assets\/grid-worker-[\w-]+\.js/)?.[0];
if (!worker || !files.has('www' + worker)) throw Error('Нужна свежая сборка стола с анализатором сетки.');
const built = await publicSheet(work, buildTime(process.env.SOURCE_DATE_EPOCH));
walk(built, file => add(join('www/sheet', relative(built, file)), file));

const bundle = join(work, 'runtime.gz');
const check = checkPaths([homedir(), work, packages, sheet]);
for (const bytes of files.values()) check(bytes);
writeFileSync(bundle, archiveFiles(files));
const config = join(work, 'sea.json');
const main = join(work, 'launcher.cjs');
const launcher = read(join(desktop, 'launcher.cjs'));
writeFileSync(main, launcher.replace("require('./runtime.cjs')", () => unpack.toString()));
writeFileSync(config, JSON.stringify({
  main: 'launcher.cjs', output: 'table.exe', disableExperimentalSEAWarning: true,
  assets: { runtime: 'runtime.gz' },
}));
execFileSync(process.execPath, ['--build-sea=' + config], { cwd: work, stdio: 'inherit', windowsHide: true });
const bytes = readFileSync(join(work, 'table.exe'));
check(bytes);
const hash = createHash('sha256').update(bytes).digest('hex');
// A scratch volume can differ from the release volume. Publish the verified
// bytes beside the destination so the final switch remains atomic.
const next = exe + '.' + crypto.randomUUID() + '.tmp';
writeFileSync(next, bytes, { flag: 'wx' });
try { renameSync(next, exe); }
catch (error) { unlinkSync(next); throw error; }
writeFileSync(exe + '.sha256', hash + '  DndVtt-win-x64.exe\n');
writeFileSync(join(output, 'Запуск.txt'), '\uFEFF' + read(join(tools, 'Запуск.txt')).replace(/\r?\n/g, '\r\n'));
console.log(exe, hash);
