import { scratch } from './scratch.mjs';
// Run two trusted builds against an isolated profile, then restore the entire
// pre-update set into another empty profile. Never read the user's app data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { verifyFile } from '../../packages/desktop/src/backups.mjs';

const args = process.argv.slice(2);
assert(args.length === 2, 'Укажите пути к предыдущей и новой сборкам EXE.');
const [previous, next] = args.map(path => resolve(path));
assert.notEqual(previous, next);
const root = scratch(tmpdir(), 'Проверка обновления DndVtt ', true);
const folder = name => {
  const path = join(root, name);
  mkdirSync(join(path, 'DndVtt'), { recursive: true });
  return path;
};
const live = folder('Игра'), restored = folder('Возврат'), incomplete = folder('Неполная копия');
const file = 'rehearsal.sqlite';
const home = dir => join(dir, 'DndVtt');
const stamp = dir => readFileSync(join(home(dir), 'current-build.txt'), 'utf8').trim();
const copies = dir => join(home(dir), 'backups');

async function start(dir, exe, run) {
  const child = spawn(exe, ['--local', '--no-browser', '--port', '0'], {
    env: { LOCALAPPDATA: dir, USERPROFILE: dir, TEMP: dir, TMP: dir,
      SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32') },
    cwd: dir, windowsHide: true, timeout: 45000, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exit = once(child, 'close');
  let error = '';
  child.stderr.setEncoding('utf8').on('data', text => { error += text; });
  const lines = createInterface({ input: child.stdout });
  let launched = false;
  try {
    for await (const line of lines) {
      // The program stays open and says why the table does not.
      if (!run && line.startsWith('Стол не открывается.')) {
        error += line;
        child.stdin.end();
      }
      const origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (!origin) continue;
      launched = true;
      assert(run, 'Нельзя открывать неполную копию');
      assert.equal((await fetch(origin + '/sheet/')).status, 200);
      await run(origin);
      break;
    }
  } finally {
    if (launched && child.exitCode === null) child.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0);
  }
  assert.equal(launched, !!run);
  return error;
}

// Use only the public table protocol. Do not print session credentials, even
// for this disposable profile. No browser storage is shared with a live game.
async function client(origin) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/table');
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) });
  let view;
  ws.addEventListener('message', e => {
    const frame = JSON.parse(e.data);
    if (frame.type === 'view') view = frame.view;
  });
  return {
    close: () => ws.close(),
    get view() { return view; },
    async command(data) {
      const wait = new Promise((ok, fail) => {
        const timer = setTimeout(() => fail(Error('Нет ответа на ' + data.type)), 5000);
        let ack;
        function receive(e) {
          const frame = JSON.parse(e.data);
          if (frame.type === 'ack') ack = frame;
          if (frame.type !== 'reject' && !(ack && frame.type === 'view')) return;
          clearTimeout(timer);
          ws.removeEventListener('message', receive);
          if (frame.type === 'reject') fail(Error(data.type + ' ' + frame.reason));
          else ok(ack);
        }
        ws.addEventListener('message', receive);
      });
      ws.send(JSON.stringify(data));
      return wait;
    },
  };
}

await start(live, previous, async () => {});
const tag = stamp(live);
assert.match(tag, /^[a-f0-9]{24}$/);
// Create test data with the old runtime's actual routes, not the source tree
// of the build under test. The normal launcher never exports a master's key.
const { openTable } = await import(pathToFileURL(join(home(live), 'runtime', tag, 'server.mjs')));
const table = await openTable(join(home(live), file), 0);
const gm = await client(table.origin), player = await client(table.origin);
let owner;
try {
  await gm.command({ type: 'login', key: table.gm });
  const post = async (endpoint, payload) => table.app.inject({
    url: '/api/table/' + endpoint, method: 'POST', payload,
    headers: { authorization: 'Bearer ' + table.gm, 'if-match': String(gm.view.campaign.version) },
  });
  const actor = { name: 'Проверка', speed: 30, color: '#68dcca' };
  const entry = await post('library', { ...actor, kind: 'mob', image: null, note: 'До обновления', reach: 5, hp: 20, ac: 14 });
  assert(entry.statusCode >= 200 && entry.statusCode < 300);
  assert.equal((await post('campaigns', { kind: 'create', name: 'Другая кампания', rules: 'Проверка' })).statusCode, 204);
  await gm.command({ type: 'curtain', closed: false });
  // Builds with one endless game always show the code to the GM. The earlier ones wait for this command.
  if (!gm.view.invite) await gm.command({ type: 'invite', open: true });
  owner = await player.command({ type: 'join', ...actor, code: gm.view.invite.slice(-4) });
  await gm.command({ type: 'turn', id: owner.id });
} finally {
  player.close();
  gm.close();
  await table.app.close();
}

function checkFiles(dir) {
  const main = join(dir, file);
  const extra = verifyFile(main);
  assert.equal(extra.length, 1);
  verifyFile(join(dir, extra[0]));
  const db = new DatabaseSync(main, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM gm_library').get().n, 1);
    assert.equal(db.prepare('SELECT name FROM games WHERE active=1').get().name, 'Другая кампания');
  } finally { db.close(); }
  return [file, ...extra];
}

const files = checkFiles(home(live));
function resume(spent, act = false) {
  return async origin => {
    const phone = await client(origin);
    try {
      await phone.command({ type: 'login', key: owner.key });
      const me = () => phone.view.tokens.find(t => t.id === owner.id);
      assert.equal(phone.view.turn, owner.id);
      assert.equal(!!me().actions?.bonus, spent);
      if (act) {
        await phone.command({ type: 'action', id: owner.id, revision: me().actions.revision,
          initiativeRevision: phone.view.initiative.revision, change: { kind: 'bonus' } });
        assert.equal(me().actions.bonus, true);
      }
    } finally { phone.close(); }
  };
}
await start(live, previous, resume(false));
await start(live, next, resume(false, true));
assert.notEqual(stamp(live), tag, 'Требуются две сборки с разным содержимым');
await start(live, next, resume(true));
const names = readdirSync(copies(live));
assert.equal(names.length, 1);
assert(!names[0].startsWith('partial-'));
const saved = join(copies(live), names[0]);
assert.deepEqual(checkFiles(saved), files);
for (const name of files) copyFileSync(join(saved, name), join(home(restored), name));
await start(restored, previous, resume(false));
assert.deepEqual(checkFiles(home(restored)), files);
assert.deepEqual(checkFiles(home(live)), files);
await start(live, next, resume(true));

// Leave one companion file out. This must fail before recording a successful
// update or offering an empty game in place of the missing campaign.
copyFileSync(join(saved, file), join(home(incomplete), file));
await start(incomplete, next);
// A copied release marker must not bypass the completeness check.
const same = folder('Та же версия без второй базы');
for (const name of [file, 'current-build.txt']) copyFileSync(join(home(live), name), join(home(same), name));
assert.match(await start(same, next), /Файл кампании .*не найден/);
assert(!readdirSync(home(same)).includes(files[1]));
copyFileSync(join(home(live), files[1]), join(home(same), files[1]));
await start(same, next, resume(true));
const partial = readdirSync(copies(incomplete));
assert.equal(partial.length, 1);
assert(partial[0].startsWith('partial-'));
assert(!readdirSync(home(incomplete)).includes('current-build.txt'));
copyFileSync(join(saved, files[1]), join(home(incomplete), files[1]));
await start(incomplete, next, resume(false));
const fixed = readdirSync(copies(incomplete)).filter(name => !name.startsWith('partial-'));
assert.equal(fixed.length, 1);
assert.deepEqual(checkFiles(join(copies(incomplete), fixed[0])), files);

// A missing catalogue used to start a new demo and strand all the other
// games. Refuse the launch, preserve the companion, then retry the full set.
const missingMain = folder('Без основной базы');
const companion = join(home(missingMain), files[1]);
copyFileSync(join(saved, files[1]), companion);
const failure = await start(missingMain, next);
assert.match(failure, /Файл кампании .*не найден/);
const remaining = readdirSync(home(missingMain));
for (const name of [file, 'current-build.txt', 'backups']) assert(!remaining.includes(name));
assert.deepEqual(readFileSync(companion), readFileSync(join(saved, files[1])));
copyFileSync(join(saved, file), join(home(missingMain), file));
await start(missingMain, next, resume(false));
assert.deepEqual(checkFiles(home(missingMain)), files);
assert.equal(stamp(missingMain), stamp(live));
console.log('OK: two EXEs, two campaigns, library, player seat, turn, spend, restart, backup, rollback, missing companion and missing catalogue rejected and repaired');
