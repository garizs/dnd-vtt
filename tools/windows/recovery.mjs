import { scratch } from './scratch.mjs';
// node tools/windows/recovery.mjs <path-to-trusted-EXE>
// Test only the packaged runtime. Keep the damaged trees for inspection in
// a fresh profile under work/windows. No browser or development server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync,
  realpathSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { backup, DatabaseSync } from 'node:sqlite';

assert.equal(process.argv.length, 3, 'Укажите путь к проверяемому EXE.');
const exe = resolve(process.argv[2]);
assert(lstatSync(exe).isFile());
const work = resolve(import.meta.dirname, '../../../work/windows');
mkdirSync(work, { recursive: true });
const cwd = realpathSync(scratch(work, 'recovery-'));
const home = join(cwd, 'DndVtt');
const cache = join(home, 'runtime');
const save = join(home, 'rehearsal.sqlite');
const digest = data => createHash('sha256').update(data).digest('hex');
const hash = file => digest(readFileSync(file));
const timeout = () => ({ signal: AbortSignal.timeout(10000) });

// All fault injection is confined to known, single-link assets of this run.
function asset(version, name) {
  assert(/^[a-f0-9]{24}(?:-[a-zA-Z0-9]{6})?$/.test(version));
  const path = join(cache, version, 'www', name);
  assert(realpathSync(path).startsWith(cwd + sep));
  const stat = lstatSync(path);
  assert(stat.isFile() && stat.nlink === 1);
  return path;
}

function treeHash(version) {
  const tree = createHash('sha256');
  function walk(path) {
    for (const name of readdirSync(path).sort()) {
      const file = join(path, name);
      const stat = lstatSync(file);
      tree.update(JSON.stringify(name));
      if (stat.isDirectory()) {
        tree.update('{');
        walk(file);
        tree.update('}');
      } else {
        assert(stat.isFile() && stat.nlink === 1);
        tree.update(hash(file));
      }
    }
  }
  const path = join(cache, version);
  assert(lstatSync(path).isDirectory());
  walk(path);
  return tree.digest('hex');
}

function journal() {
  const db = new DatabaseSync(save, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    const rows = db.prepare('SELECT id, action, snapshot FROM journal ORDER BY id').all();
    assert(rows.some(r => r.action === 'join') && rows.some(r => r.action === 'turn'));
    return digest(JSON.stringify(rows));
  } finally { db.close(); }
}

async function connect(origin) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/table');
  await once(ws, 'open', timeout());
  return {
    async command(data) {
      let ack;
      const result = new Promise((ok, fail) => {
        const timer = setTimeout(() => fail(Error('Нет ответа на ' + data.type)), 10000);
        function receive(event) {
          const frame = JSON.parse(event.data);
          if (frame.type === 'ack') ack = frame;
          if (frame.type !== 'reject' && !(ack && frame.type === 'view')) return;
          clearTimeout(timer);
          ws.removeEventListener('message', receive);
          if (frame.type === 'reject') fail(Error('Отклонена команда ' + data.type));
          else ok({ ack, view: frame.view });
        }
        ws.addEventListener('message', receive);
      });
      ws.send(JSON.stringify(data));
      return result;
    },
    close: () => ws.close(),
  };
}

let owner;
async function play(origin, gmKey) {
  const player = await connect(origin);
  let gm;
  try {
    if (gmKey) {
      gm = await connect(origin);
      const { view } = await gm.command({ type: 'login', key: gmKey });
      const actor = { name: 'Проверка восстановления', color: '#68dcca', speed: 30 };
      owner = (await player.command({ type: 'join', ...actor, code: view.invite.slice(-4) })).ack;
      assert(owner.key && owner.id);
      await gm.command({ type: 'turn', id: owner.id });
    } else {
      const { view } = await player.command({ type: 'login', key: owner.key });
      assert(view.self === owner.id && view.turn === owner.id && view.initiative.round === 1);
      assert(view.tokens.some(t => t.id === owner.id && t.name === 'Проверка восстановления'));
    }
  } finally { player.close(); gm?.close(); }
}

async function launch(seed = false) {
  const args = ['--local', '--no-browser', '--port', '0'];
  if (seed) args.push('--test-browser');
  const child = spawn(exe, args, {
    env: { LOCALAPPDATA: cwd, APPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
      SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32') },
    cwd, windowsHide: true, timeout: 60000, stdio: ['pipe', 'pipe', 'pipe', seed ? 'ipc' : 'ignore'],
  });
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', data => {
    diagnostic = (diagnostic + data).slice(-1024);
  });
  const exit = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  try {
    const startup = { signal: AbortSignal.timeout(30000) };
    const ready = seed ? once(child, 'message', startup).then(([ticket]) => ticket)
      : once(lines, 'line', startup).then(([line]) => ({ origin: line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0] }));
    const { origin, gm } = await Promise.race([
      ready, exit.then(() => { throw Error('EXE завершился до запуска стола.'); }),
    ]);
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && !!gm === seed);
    await play(origin, gm);
    const pages = [];
    for (const route of ['/gm', '/sheet/']) {
      const response = await fetch(origin + route, { ...timeout(), redirect: 'error' });
      assert.equal(response.status, 200);
      pages.push(digest(Buffer.from(await response.arrayBuffer())));
    }
    return pages;
  } finally {
    if (child.exitCode === null && !child.signalCode) child.stdin.end();
    const [code] = await exit;
    const message = diagnostic.replaceAll(cwd, '[profile]').replace(/https?:\/\/\S+|[a-f0-9]{24,}/gi, '[private]').trim();
    assert.equal(code, 0, 'EXE завершился с ошибкой. ' + message);
  }
}

// The private IPC ticket exists only for a disposable database. Copy that
// closed game's SQLite snapshot into this run's empty normal-launch profile.
const pages = await launch(true);
const [profile] = readdirSync(home).filter(name => /^browser-[a-zA-Z0-9]{6}$/.test(name));
assert(profile && !existsSync(save));
const fixture = new DatabaseSync(join(home, profile, 'test.sqlite'), { readOnly: true });
try { await backup(fixture, save); } finally { fixture.close(); }
const expected = journal();
const [tag] = readdirSync(cache);
assert.match(tag, /^[a-f0-9]{24}$/);
const pristine = treeHash(tag);
const known = [tag];
let backups;
function identity(version) {
  const { ino, mtimeNs } = lstatSync(asset(version, 'table.html'), { bigint: true });
  return [ino, mtimeNs];
}
async function restart(repair) {
  const before = identity(known.at(-1));
  assert.deepEqual(await launch(), pages, 'Стол должен отдавать исходные страницы EXE.');
  assert.equal(journal(), expected, 'Изменился журнал партии.');
  assert.equal(readFileSync(join(home, 'current-build.txt'), 'utf8').trim(), tag);
  const copies = join(home, 'backups');
  const names = existsSync(copies) ? readdirSync(copies).sort() : [];
  backups ??= names;
  assert.deepEqual(names, backups, 'Восстановление одной версии не должно создавать повторные резервные копии.');
  const dirs = readdirSync(cache);
  if (repair) {
    const fresh = dirs.filter(name => !known.includes(name));
    assert.equal(fresh.length, 1);
    assert(new RegExp('^' + tag + '-[a-zA-Z0-9]{6}$').test(fresh[0]));
    known.push(fresh[0]);
  }
  assert.deepEqual(dirs.sort(), [...known].sort(), 'Лишняя распаковка или незавершённая установка.');
  const current = known.at(-1);
  assert.equal(treeHash(current), pristine);
  if (!repair) assert.deepEqual(identity(current), before, 'Исправная копия была перезаписана.');
  return current;
}

await restart(false);
// Same length as before, so checking just filenames and sizes cannot pass.
const changed = asset(tag, 'table.html');
const damage = readFileSync(changed);
damage[0] ^= 1;
writeFileSync(changed, damage);
const second = await restart(true);
await restart(false);
const missing = asset(second, 'sheet/index.html');
unlinkSync(missing);
await restart(true);
await restart(false);
assert(readFileSync(changed).equals(damage) && !existsSync(missing), 'Повреждённые копии должны сохраняться.');
console.log('OK: isolated EXE, same-size corruption, missing file, verified runtime reuse, SQLite journal, player seat and turn');
