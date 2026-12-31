// Build the local packages of a working branch and pin them everywhere at once.
//
//   node tools/link.mjs            Core, client, sheet, table: the whole chain
//   node tools/link.mjs core       Core and the client only. Fast, the packed sheet stays behind
//   node tools/link.mjs --check    write nothing, fail if the sheet and the table disagree
//   node tools/link.mjs --install  prepare a fresh worktree: paths to the packages and node_modules
//
//   --core <folder> --sheet <folder>  other checkouts. By default the neighbours ../dnd-core and ../dnd-sheet
//   --fresh                           with --check: sources changed after packing are an error too
//
// A package is called 1.1.0-rework.<12 hex digits of its contents>, so the same sources always
// give the same file and a repeated run changes nothing. Files live in .work/packs outside Git.
// A lost or damaged file comes back: from node_modules if a copy is installed, otherwise from the sources.
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { linkedVersion, pinId, tableCore } from './pins.mjs';

const release = '1.1.0';
const [CORE, UI, CLIENT, SHEET] = ['core', 'ui', 'vtt-client', 'sheet-srd'].map(name => '@garizs/dnd-' + name);
const posix = path => path.replaceAll('\\', '/');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const digest = (algorithm, encoding, ...parts) => parts.reduce((hash, part) => hash.update(part), createHash(algorithm)).digest(encoding);
const fail = text => { throw Object.assign(Error(text), { expected: true }); };

// ---------------------------------------------------------------- package contents

const isText = path => /(?:^|\/)(?:[^/.]+|[^/]+\.(?:[cm]?[jt]sx?|css|json|md|html|txt|svg|map))$/.test(path);
const unix = bytes => Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'));

/** Files npm would publish: the readme, licences and everything in "files". */
export function published(root) {
  const { files = ['**'] } = json(join(root, 'package.json'));
  const all = [];
  const walk = dir => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir ? dir + '/' + entry.name : entry.name;
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) walk(path); else all.push(path);
    }
  };
  walk('');
  const wanted = files.map(pattern => {
    const clean = pattern.replace(/^\.?\//, '').replace(/\/$/, '');
    if (/[!?[\]{}]/.test(clean)) fail('Не умею читать "files": ' + pattern);
    const source = clean.split('/').map(part => part === '**' ? '.*' : part.replace(/[.+^$()|\\]/g, '\\$&').replaceAll('*', '[^/]*')).join('/');
    return RegExp('^' + source + '(?:/.*)?$');
  });
  return all.filter(path => path !== 'package.json'
    && (/^(?:readme|licen[cs]e|copying|notice)(?:\.[^/]*)?$/i.test(path) || wanted.some(rule => rule.test(path)))).sort();
}

/** The same bytes from a Windows and a Linux checkout. */
export function contents(root) {
  return new Map(published(root).map(path => {
    const bytes = readFileSync(join(root, path));
    return [path, isText(path) ? unix(bytes) : bytes];
  }));
}

/** Development fields never reach a consumer. The commit and its time describe the checkout, not
 *  the contents: written down, they would give one version different bytes after every commit. */
export function manifestOf({ scripts, devDependencies, source, builtAt, ...manifest }, extra = {}) {
  return { ...manifest, ...extra };
}

/** Packages made before 23 December 2026 still carry the commit inside, their versions never counted it. */
export function versionOf({ version, source, builtAt, ...manifest }, files) {
  const parts = [...files].sort(([a], [b]) => a < b ? -1 : 1).flatMap(([path, bytes]) => ['\0' + path + '\0' + bytes.length + '\0', bytes]);
  // npm refuses a number that begins with a zero, and twelve digits without a letter are a number.
  return release + '-rework.' + digest('sha256', 'hex', JSON.stringify(manifest), ...parts).slice(0, 12).replace(/^0(?=\d+$)/, 'a');
}

export const fileName = (name, version) => name.replace('@', '').replace('/', '-') + '-' + version + '.tgz';

export function untar(archive) {
  const data = gunzipSync(archive), files = new Map();
  for (let at = 0, long; at < data.length && data[at];) {
    const field = (from, size) => data.toString('utf8', at + from, at + from + size).replace(/\0[^]*$/, '');
    const size = parseInt(field(124, 12), 8), kind = field(156, 1) || '0', prefix = field(345, 155);
    const body = data.subarray(at + 512, at + 512 + size);
    if (kind === 'x') long = /\d+ path=(.*)\n/.exec(body.toString())?.[1];
    else {
      if (kind === '0') files.set((long ?? (prefix ? prefix + '/' : '') + field(0, 100)).replace(/^package\//, ''), body);
      long = undefined;
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const inspected = new Map();
/** The manifest and the checksum of a package file, or the reason it cannot be used. */
export function inspect(path, id) {
  const { size, mtimeMs } = statSync(path, { throwIfNoEntry: false }) ?? {};
  if (size === undefined) return { problem: 'Нет пакета ' + path };
  const key = [path, size, mtimeMs].join('|');
  if (inspected.has(key)) return inspected.get(key);
  let result;
  try {
    const bytes = readFileSync(path), files = untar(bytes);
    if (!files.has('package.json')) throw Error('внутри нет package.json');
    const manifest = JSON.parse(files.get('package.json'));
    files.delete('package.json');
    result = manifest.version === id && versionOf(manifest, files) === id
      ? { manifest, sum: 'sha512-' + digest('sha512', 'base64', bytes) }
      : { problem: 'Содержимое пакета не соответствует имени: ' + path };
  } catch (error) { result = { problem: `Пакет повреждён: ${path} (${error.message})` }; }
  inspected.set(key, result);
  return result;
}

// ---------------------------------------------------------------- manifests and lock files

/** Replace one dependency without touching the rest of the file. */
export function repin(source, name, spec) {
  const { dependencies = {}, devDependencies = {}, optionalDependencies = {} } = JSON.parse(source);
  if (![dependencies, devDependencies, optionalDependencies].some(list => name in list)) return source;
  return source.replace(RegExp('("' + name + '"\\s*:\\s*)"[^"]*"', 'g'), (_, key) => key + JSON.stringify(spec));
}

/** The manifest as if it never asked for this package. Only for the time of one installation. */
export function without(source, name) {
  const manifest = JSON.parse(source);
  for (const list of ['dependencies', 'devDependencies', 'optionalDependencies']) delete manifest[list]?.[name];
  return JSON.stringify(manifest, null, 2) + '\n';
}

/** What a lock file says about our packages: every version mentioned and the recorded checksums. */
export function locked(source) {
  const found = new Map(), archives = { 'dnd-vtt': CLIENT, 'dnd-sheet': SHEET };
  const entry = short => {
    const name = archives[short] ?? '@garizs/' + short;
    return found.get(name) ?? found.set(name, { ids: new Set(), integrity: new Set() }).get(name);
  };
  const file = 'file:(?:[^/\\s\'"]+/)*garizs-(dnd-[a-z-]+?)-\\d[\\w.-]*?\\.tgz';
  for (const [spec, short] of source.matchAll(/https:\/\/codeload\.github\.com\/garizs\/(dnd-[a-z-]+)\/tar\.gz\/[0-9a-f]{40}/g)) entry(short).ids.add(pinId(spec));
  for (const [spec, short] of source.matchAll(RegExp(file, 'g'))) entry(short).ids.add(pinId(spec) ?? spec);
  // pnpm writes the checksum before the address, npm after it.
  for (const [, sum, short] of source.matchAll(RegExp('integrity: (sha512-[\\w+/=]+), tarball: ' + file, 'g'))) entry(short).integrity.add(sum);
  for (const [, short, sum] of source.matchAll(RegExp('"resolved": "' + file + '",\\s*"integrity": "(sha512-[\\w+/=]+)"', 'g'))) entry(short).integrity.add(sum);
  return found;
}

function manifests(repo) {
  const nested = existsSync(join(repo, 'packages')) ? readdirSync(join(repo, 'packages')).map(name => 'packages/' + name) : [];
  return ['.', ...nested, 'spikes'].map(dir => join(repo, dir, 'package.json')).filter(path => existsSync(path));
}

/** Every pin of our packages in a checkout. A packed one also has a file and a place where it is installed. */
function pinsOf(repo) {
  return manifests(repo).flatMap(path => {
    const { dependencies, devDependencies, optionalDependencies } = json(path);
    return Object.entries({ ...dependencies, ...devDependencies, ...optionalDependencies })
      .filter(([name]) => name.startsWith('@garizs/')).map(([name, spec]) => {
        const id = pinId(spec), file = linkedVersion.test(id) ? resolve(dirname(path), spec.slice('file:'.length)) : undefined;
        return { repo, path, name, spec, id, file, installed: join(dirname(path), 'node_modules', name) };
      });
  });
}

const lockOf = repo => ['pnpm-lock.yaml', 'package-lock.json'].map(name => join(repo, name)).find(path => existsSync(path));

/** Manifests, the lock file, the package files and node_modules of one checkout must tell the same. */
function problemsOf(repo, aside) {
  const problems = new Set(), lock = lockOf(repo), inLock = locked(readFileSync(lock, 'utf8')), wanted = new Map();
  const where = path => posix(relative(dirname(repo), path));
  for (const { path, name, spec, id, file, installed } of pinsOf(repo)) {
    if (name === aside) continue;
    if (!id) { problems.add(`${where(path)}: ${name} без точной версии, указано ${spec}`); continue; }
    wanted.set(name, (wanted.get(name) ?? new Set()).add(id));
    if (!file) continue;
    if (where(file) !== '.work/packs/' + fileName(name, id)) problems.add(`${where(path)}: ${name} указан мимо .work/packs: ${spec}`);
    else {
      const { problem, sum } = inspect(file, id), { ids, integrity } = inLock.get(name) ?? {};
      if (problem) problems.add(problem);
      else if (ids?.has(id) && (integrity.size !== 1 || !integrity.has(sum))) problems.add(`${where(lock)}: другая контрольная сумма ${name}`);
    }
    const own = join(installed, 'package.json');
    if (!existsSync(own)) problems.add(`${where(path)}: ${name} не установлен`);
    else if (json(own).version !== id) problems.add(`${where(path)}: установлен ${name} ${json(own).version}, нужен ${id}`);
  }
  for (const [name, ids] of wanted) {
    if (ids.size > 1) problems.add(`${where(repo)}: разные версии ${name}: ${[...ids].join(', ')}`);
    const seen = inLock.get(name)?.ids ?? new Set();
    if (seen.size !== ids.size || [...ids].some(id => !seen.has(id))) problems.add(`${where(lock)}: ${name} ${[...seen].join(', ') || 'нет'}, а в package.json ${[...ids].join(', ')}`);
  }
  return [...problems];
}

/** The same package with other bytes: the name vouches for the contents, so the lock file takes the new checksum. */
export function resum(source, name, id, sum) {
  const { ids, integrity } = locked(source).get(name) ?? {};
  if (!sum || ids?.size !== 1 || !ids.has(id)) return source;
  return [...integrity].reduce((text, old) => text.replaceAll(old, sum), source);
}

// ---------------------------------------------------------------- checkouts

const vtt = resolve(import.meta.dirname, '..');
const started = performance.now();
const seconds = since => ((performance.now() - since) / 1000).toFixed(1) + ' с';
const say = (name, state, since) => console.log(name.padEnd(18), state, since === undefined ? '' : seconds(since));

/** The one real folder with packages, found from any depth. */
function findPacks() {
  for (let dir = dirname(vtt); ; dir = dirname(dir)) {
    const path = join(dir, '.work/packs');
    if (existsSync(path)) return realpathSync(path);
    if (dirname(dir) === dir) break;
  }
  const path = join(dirname(vtt), '.work/packs');
  mkdirSync(path, { recursive: true });
  return realpathSync(path);
}

/** Dependencies say ../.work/packs. A worktree lies deeper, so its parent gets a link under the same name. */
function near(repo, packs) {
  const path = join(dirname(repo), '.work/packs');
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(packs, path, 'junction');
    say('Пути', 'ссылка ' + path);
  }
  if (realpathSync(path) !== packs) fail(`Две папки пакетов: ${path} и ${packs}. Оставьте одну.`);
}

function neighbour(name, given) {
  const path = given ? resolve(given) : join(dirname(vtt), name);
  if (existsSync(join(path, 'package.json'))) return realpathSync(path);
  if (given) fail('Нет рабочей копии ' + path);
}

/** Two runs over one checkout would mix their files. Runs over different ones go side by side. */
function hold(packs, repos) {
  const taken = [];
  process.once('exit', () => { for (const path of taken) rmSync(path, { recursive: true, force: true }); });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(130));
  for (const repo of repos.map(path => posix(path).toLowerCase()).sort()) {
    const path = join(packs, '.lock-' + digest('sha256', 'hex', repo).slice(0, 12)), owner = join(path, 'pid');
    for (let told = false; ; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)) {
      try { mkdirSync(path); break; } catch (error) { if (error.code !== 'EEXIST') throw error; }
      const pid = existsSync(owner) && Number(readFileSync(owner, 'utf8'));
      // The owner writes its number right after taking the folder.
      let alive = Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) < 5000;
      if (pid) try { process.kill(pid, 0); alive = true; } catch { alive = false; }
      if (!alive) rmSync(path, { recursive: true, force: true });
      else if (!told) { say('Очередь', 'рабочую копию занимает другая сборка: ' + repo); told = true; }
    }
    writeFileSync(owner, String(process.pid));
    taken.push(path);
  }
}

/** The output of a step is shown only when it fails. */
function run(command, cwd, env) {
  try { return execSync(command, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe', windowsHide: true, maxBuffer: 1 << 28 }); }
  catch (error) { fail(`Не прошло: ${command}\nПапка ${cwd}\n${error.stdout ?? ''}${error.stderr ?? ''}`.trimEnd()); }
}
const npmInstall = { ci: 'npm ci --prefer-offline --no-audit --no-fund', update: 'npm install --prefer-offline --no-audit --no-fund' };

/** Hash of the sources behind a package, new files included. */
function fingerprint(repo, skip, only = [], extra = '') {
  const list = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-co', '--exclude-standard', '--', ...only],
    { cwd: repo, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 }).split('\n');
  const paths = [...new Set(list)].filter(path => path && !skip.test(path) && existsSync(join(repo, path))).sort();
  return digest('sha256', 'hex', process.versions.node + extra, ...paths.flatMap(path => {
    const bytes = readFileSync(join(repo, path));
    return ['\0' + path + '\0', isText(path) ? unix(bytes) : bytes];
  })).slice(0, 24);
}
const coreSources = core => fingerprint(core, /^(?:docs|test|\.github|dist|packages)\/|^(?:AGENTS\.md|\.git\w+)$/);
// Worktrees share .work/packs. These versions go into peerDependencies even when the UI and player sources are identical.
const uiSources = (core, rules) => fingerprint(core, /\.test\.\w+$/, ['packages/ui'], rules);
const sheetSources = sheet => fingerprint(sheet, /^(?:e2e|docs\/(?!mobile\/reference\/)|\.github|\.claude|data\/(?:snapshot|books|verify)|tools\/snapshot)\/|\.test\.\w+$|^AGENTS\.md$/);
const tableSources = () => fingerprint(vtt, /\.test\.\w+$/, ['packages/web', 'packages/shared', 'spikes/web', 'spikes/vite.config.ts', 'tools/windows/sheet.mjs', 'tools/pins.mjs', 'package.json', 'pnpm-lock.yaml']);

/** The part of the table the sheet compiles in. */
const playerSources = (rules, ui) => fingerprint(vtt, /\.test\.\w+$/, ['packages/web/sheet', 'packages/web/src', 'packages/shared/src', 'tools/sheet', 'packages/web/sheet-styles.ts'], JSON.stringify([rules, ui]));

// ---------------------------------------------------------------- package files

/** Put files into packs under the name of their contents. A good file is never rewritten. */
function archive(packs, { name, version }, manifest, files) {
  const file = fileName(name, version), target = join(packs, file);
  if (!inspect(target, version).problem) return false;
  const temp = join(packs, '.tmp-' + process.pid), stage = join(temp, 'package');
  try {
    for (const [path, bytes] of [['package.json', manifest], ...files]) {
      mkdirSync(dirname(join(stage, path)), { recursive: true });
      writeFileSync(join(stage, path), bytes);
    }
    run(`npm pack --ignore-scripts --silent --pack-destination "${temp}"`, stage);
    const { problem } = inspect(join(temp, file), version);
    if (problem) fail('Состав архива отличается от исходного. ' + problem);
    try { renameSync(join(temp, file), target); }
    // Another run has just put the same package there and somebody is already reading it.
    catch (error) { if (inspect(target, version).problem) throw error; }
  } finally { rmSync(temp, { recursive: true, force: true }); }
  return true;
}

/** An installed copy has the very bytes that were packed, so the file it gives back fits every lock file. */
function restore(packs, repos) {
  for (const { name, id, file, installed } of repos.flatMap(pinsOf)) {
    if (!file || !inspect(join(packs, fileName(name, id)), id).problem || !existsSync(join(installed, 'package.json'))) continue;
    const since = performance.now(), manifest = readFileSync(join(installed, 'package.json')), files = contents(installed);
    if (JSON.parse(manifest).version !== id || versionOf(JSON.parse(manifest), files) !== id) continue;
    archive(packs, { name, version: id }, manifest, files);
    say(name.slice('@garizs/'.length), id + ' возвращён из node_modules', since);
  }
}

// ---------------------------------------------------------------- the chain

function link({ mode, core, sheet, packs }) {
  const before = new Map(), cache = join(packs, '.cache');
  mkdirSync(cache, { recursive: true });
  const remember = (name, key, version) => writeFileSync(join(cache, name + '-' + key), version);
  const bytesOf = path => existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  /** Call before the first write. A file that ends as it began has not changed. */
  const touch = path => { if (!before.has(path)) before.set(path, bytesOf(path)); };
  const changed = () => [...before].filter(([path, bytes]) => !bytes.equals(bytesOf(path))).map(([path]) => path);
  // Builds of both sides compare Core with the neighbour. Here the neighbour is the one being linked.
  Object.assign(process.env, { DND_TABLE_DIR: vtt, DND_SHEET_DIR: sheet });

  function pack(root, extra, since) {
    const manifest = manifestOf(json(join(root, 'package.json')), extra), files = contents(root);
    const made = { name: manifest.name, version: versionOf(manifest, files) };
    const fresh = archive(packs, made, JSON.stringify({ ...manifest, version: made.version }, null, 2) + '\n', files);
    say(made.name.slice('@garizs/'.length), made.version + (fresh ? ' новый' : ' прежний'), since);
    return made;
  }

  function pin(repo, { name, version }) {
    const target = join(dirname(repo), '.work/packs', fileName(name, version));
    for (const path of manifests(repo)) {
      const source = readFileSync(path, 'utf8');
      const after = repin(source, name, 'file:' + posix(relative(dirname(path), target)));
      if (after === source) continue;
      touch(path);
      writeFileSync(path, after);
    }
  }

  /** Ask the package manager only when the lock file or node_modules lag behind the manifests.
   *  A package set aside has no file yet, the rest is installed as if nobody asked for it. */
  function install(repo, aside) {
    if (!problemsOf(repo, aside).length) return;
    const since = performance.now(), lock = lockOf(repo), hidden = [];
    touch(lock);
    // npm keeps the old checksum of a file it has already installed, and never says so.
    const source = readFileSync(lock, 'utf8');
    const summed = pinsOf(repo).filter(pin => pin.file).reduce((text, { name, id, file }) => resum(text, name, id, inspect(file, id).sum), source);
    if (summed !== source) writeFileSync(lock, summed);
    try {
      for (const { path } of pinsOf(repo).filter(pin => pin.name === aside)) {
        hidden.push([path, readFileSync(path, 'utf8')]);
        writeFileSync(path, without(hidden.at(-1)[1], aside));
      }
      const pnpm = 'pnpm install --no-frozen-lockfile --prefer-offline';
      // Two branches can merge without a conflict and still leave a package of ours without its entry.
      try { run(lock.endsWith('.yaml') ? pnpm : npmInstall.update, repo); }
      catch (error) {
        if (!error.message.includes('ERR_PNPM_LOCKFILE_MISSING_DEPENDENCY')) throw error;
        run(pnpm + ' --fix-lockfile', repo);
      }
    } finally { for (const [path, text] of hidden) writeFileSync(path, text); }
    const left = problemsOf(repo, aside);
    // A package manager trusts its own notes and does not look for files missing from node_modules.
    if (left.length) fail(`После установки осталось расхождение:\n${left.join('\n')}\nЕсли пакет не установлен, удалите ${join(repo, 'node_modules')} и повторите.`);
    say(repo === vtt ? 'Стол' : 'Лист', 'зависимости обновлены', since);
  }

  // 0. Lost and damaged files. Core and the client are always built again below. The sheet comes
  // last, but the table that helps to build it cannot be installed without it, so it waits aside.
  restore(packs, [vtt, sheet]);
  const lost = pinsOf(vtt).filter(({ name, file }) => name === SHEET && file).map(({ id, file }) => inspect(file, id).problem).find(Boolean);
  if (lost && mode === 'core') fail(lost + '\nКороткая сборка лист не собирает. Запустите node tools/link.mjs');

  // 1. Rules. dist is committed next to the sources, so bring it up to date in place.
  let since = performance.now();
  if (!existsSync(join(core, 'node_modules/typescript'))) run(npmInstall.ci, core);
  const built = join(core, 'node_modules/.link-dist'), dist = join(core, 'dist');
  const list = dir => !existsSync(dir) ? [] : readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => posix(relative(dir, join(entry.parentPath, entry.name))));
  try {
    rmSync(built, { recursive: true, force: true });
    run(`node node_modules/typescript/bin/tsc -p tsconfig.json --outDir "${built}"`, core);
    const fresh = list(built);
    for (const path of list(dist)) if (!fresh.includes(path)) { touch(join(dist, path)); rmSync(join(dist, path)); }
    for (const path of fresh) {
      const next = unix(readFileSync(join(built, path))), at = join(dist, path);
      if (existsSync(at) && unix(readFileSync(at)).equals(next)) continue;
      touch(at);
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, next);
    }
  } finally { rmSync(built, { recursive: true, force: true }); }
  const rules = pack(core, {}, since);
  remember('core', coreSources(core), rules.version);
  for (const repo of [vtt, sheet]) pin(repo, rules);

  // 2. Components appear next to the rules with task U-02. They name the rules they were built with.
  const ui = join(core, 'packages/ui');
  if (existsSync(join(ui, 'package.json'))) {
    since = performance.now();
    const own = json(join(ui, 'package.json'));
    if (existsSync(join(ui, 'package-lock.json')) && !existsSync(join(ui, 'node_modules'))) run(npmInstall.ci, ui);
    // Drawings are not in Git. The sheet keeps the originals it has downloaded and the pictures made for it.
    const art = { DND_ART_CACHE: join(sheet, '.bg3-cache'), DND_SHEET_ART: join(sheet, 'src/assets/mobile-art') };
    if (own.scripts?.build) run('npm run build', ui, art);
    const components = pack(ui, { peerDependencies: { ...own.peerDependencies, [CORE]: rules.version }, core: rules.version }, since);
    remember('ui', uiSources(core, rules.version), components.version);
    for (const repo of [vtt, sheet]) {
      pin(repo, components);
      // The components bring only the types of the rules. The consumer installs the rules itself.
      const pins = pinsOf(repo), lonely = pins.find(({ path, name }) => name === UI && !pins.some(pin => pin.path === path && pin.name === CORE));
      if (lonely) fail(`Рядом с ${UI} нужен ${CORE}: добавьте в ${lonely.path} строку "${CORE}": "*" и повторите.`);
    }
  }
  install(vtt, lost && SHEET);

  // 3. The player's part of the table, which the sheet compiles in.
  since = performance.now();
  run('node tools/sheet/export.mjs', vtt);
  const playerDir = join(vtt, 'dist/player'), player = pack(playerDir, {}, since);
  remember('player', playerSources(rules.version, json(join(playerDir, 'package.json')).peerDependencies[UI]), player.version);
  pin(sheet, player);
  install(sheet);
  if (mode === 'core') {
    const inside = json(join(vtt, 'node_modules', SHEET, 'package.json'));
    if (inside.core !== rules.version) say('dnd-sheet-srd', 'собран с прежним Core. До полной сборки pnpm build не пройдёт');
    return changed();
  }

  // 4. The whole sheet with SRD and drawings, ready to be served by the table.
  since = performance.now();
  const key = sheetSources(sheet), known = join(cache, 'sheet-' + key);
  let packed = existsSync(known) && { name: SHEET, version: readFileSync(known, 'utf8') };
  if (packed && !inspect(join(packs, fileName(SHEET, packed.version)), packed.version).problem) say('dnd-sheet-srd', packed.version + ' прежний', since);
  else {
    run('node tools/build-srd.mjs', sheet);
    packed = pack(join(sheet, 'dist-srd'), {}, since);
    remember('sheet', key, packed.version);
  }
  pin(vtt, packed);
  install(vtt);

  // 5. The table and the copy the browser scenarios open. sheet.mjs refuses a sheet
  // with another Core or with anything but SRD.
  since = performance.now();
  const stamp = join(vtt, 'packages/web/node_modules/.link.json');
  const pages = ['packages/web/dist/table.html', 'packages/web/dist/sheet/index.html', 'spikes/dist-web/sheet/index.html'];
  const state = () => JSON.stringify([tableSources(), ...pages.map(path => statSync(join(vtt, path), { throwIfNoEntry: false })?.mtimeMs)]);
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === state()) say('Сборка стола', 'прежняя', since);
  else {
    run('pnpm --filter @vtt/spikes lab:build', vtt);
    writeFileSync(stamp, state());
    say('Сборка стола', 'новая', since);
  }
  return changed();
}

// ---------------------------------------------------------------- agreement

/** Every place that names a package must mean the same one. Nothing is written here. */
export function compare({ table, sheet, packs }) {
  const repos = [table, sheet].filter(Boolean), problems = [...new Set(repos.flatMap(repo => problemsOf(repo)))], archives = new Map();
  const byName = Map.groupBy(repos.flatMap(pinsOf).filter(pin => pin.id), pin => pin.name);
  const owner = repo => repo === table ? 'у стола' : 'у листа';
  for (const [name, pins] of byName) {
    const ids = new Map(pins.map(pin => [pin.id, owner(pin.repo)]));
    if (ids.size > 1) problems.push(`Разный ${name === CORE ? 'Core' : name}: ${[...ids].map(([id, who]) => who + ' ' + id).join(', ')}`);
    for (const id of ids.keys()) {
      const { manifest } = linkedVersion.test(id) ? inspect(join(packs, fileName(name, id)), id) : {};
      if (manifest) archives.set(name, manifest);
    }
  }
  const id = name => byName.get(name)?.[0].id;
  for (const [name, who] of [[CLIENT, 'у клиента стола'], [SHEET, 'у листа внутри стола'], [UI, 'у компонентов']]) {
    const built = archives.get(name)?.core;
    if (built && built !== id(CORE)) problems.push(`Разный Core: у стола ${id(CORE)}, ${who} ${built}`);
  }
  const inside = archives.get(SHEET);
  if (inside && id(CLIENT) && inside.client !== id(CLIENT)) problems.push(`Лист внутри стола собран с клиентом ${inside.client}, а в листе указан ${id(CLIENT)}`);
  if (!problems.length) try { tableCore(table); } catch (error) { problems.push(error.message); }
  return { problems, versions: new Map([...byName.keys()].map(name => [name, id(name)])) };
}

/** Sources that moved on after packing. Not an error: both sides still run the same package. */
function outdated({ core, sheet, packs }, versions) {
  const id = name => versions.get(name), notes = [];
  const saved = (name, key) => { const path = join(packs, '.cache', name + '-' + key); return existsSync(path) ? readFileSync(path, 'utf8') : ''; };
  if (core && saved('core', coreSources(core)) !== id(CORE)) notes.push('Core изменён после сборки пакета');
  if (core && id(UI) && saved('ui', uiSources(core, id(CORE))) !== id(UI)) notes.push('Компоненты изменены после сборки пакета');
  if (sheet && saved('sheet', sheetSources(sheet)) !== id(SHEET)) notes.push('Лист изменён после сборки пакета для стола');
  if (sheet && saved('player', playerSources(id(CORE), id(UI))) !== id(CLIENT)) notes.push('Телефон за столом изменён после сборки пакета для листа');
  if (!sheet) notes.push('Рядом нет dnd-sheet, проверен только стол');
  return notes;
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    core: { type: 'string' }, sheet: { type: 'string' }, check: { type: 'boolean' }, fresh: { type: 'boolean' }, install: { type: 'boolean' },
  } });
  const [mode = 'all'] = positionals;
  if (positionals.length > 1 || !['all', 'core'].includes(mode)) fail('Команды: link.mjs, link.mjs core, link.mjs --check [--fresh], link.mjs --install');
  const packs = findPacks(), core = neighbour('dnd-core', values.core), sheet = neighbour('dnd-sheet', values.sheet);

  if (values.check) {
    const { problems, versions } = compare({ table: vtt, sheet, packs });
    const notes = outdated({ core, sheet, packs }, versions);
    for (const [name, id] of versions) console.log(name.slice('@garizs/'.length).padEnd(18), id);
    for (const line of notes) console.log('К сведению: ' + line);
    for (const line of problems) console.error('Ошибка: ' + line);
    if (problems.length || values.fresh && notes.length) fail('Пакеты не согласованы. Запустите node tools/link.mjs');
    console.log('Core один, пакеты и lock-файлы согласованы.');
    return;
  }

  const repos = [core, vtt, sheet].filter(Boolean);
  if (!values.install && repos.length < 3) {
    fail(`Рядом с ${vtt} нет ${[!core && 'dnd-core', !sheet && 'dnd-sheet'].filter(Boolean).join(' и ')}.\n`
      + 'Это отдельная рабочая копия. Укажите, что связывать: --core <папка> --sheet <папка>. В обеих папках изменятся файлы.');
  }
  hold(packs, repos);
  for (const repo of [vtt, sheet].filter(Boolean)) near(repo, packs);
  if (values.install) {
    for (const repo of repos) {
      const since = performance.now();
      try { run(repo === vtt ? 'pnpm install --frozen-lockfile --prefer-offline' : npmInstall.ci, repo); }
      catch (error) { error.message += '\nЕсли пакет потерян или не сходится с lock-файлом, его соберёт node tools/link.mjs'; throw error; }
      if (repo === sheet && !existsSync(join(repo, 'src/data/gen/spells.json'))) run('npm run data', repo);
      say('Установлено', posix(repo), since);
    }
    // The package managers keep their own copies, so a file missing here may have been installed anyway.
    restore(packs, repos);
    return;
  }
  const changed = link({ mode, core, sheet, packs });
  if (mode === 'all') {
    const { problems } = compare({ table: vtt, sheet, packs });
    if (problems.length) fail(problems.join('\n'));
  }
  for (const repo of repos) {
    const list = changed.map(path => posix(relative(repo, path))).filter(path => !path.startsWith('..'));
    if (list.length) console.log(`Изменено в ${posix(repo)}: ${list.slice(0, 12).join(', ')}${list.length > 12 ? ' и ещё ' + (list.length - 12) : ''}`);
  }
  console.log(changed.length ? 'Готово.' : 'Ничего не изменилось.', seconds(started));
}

if (import.meta.main) {
  try { main(); }
  catch (error) { console.error(error.expected ? error.message : error); process.exitCode = 1; }
}
