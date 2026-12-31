import { scratch } from './scratch.mjs';
// node tools/windows/crash.mjs <path-to-trusted-EXE> [--ctrl-c]
// A private campaign, one owned player and only the test's loopback listener.
// Two falls: the table alone, which its watchman raises at the same address, and then the whole program.
// Only the locally spawned copy and its own table process can be stopped.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { backup, DatabaseSync } from 'node:sqlite';

const consoleTest = process.argv[3] === '--ctrl-c';
assert.equal(process.argv.length, consoleTest ? 4 : 3, 'Укажите путь к проверяемому EXE.');
const work = resolve(import.meta.dirname, '../../../work/windows');
mkdirSync(work, { recursive: true });
const root = realpathSync(scratch(work, 'crash-'));
const exe = join(root, 'Тест восстановления.exe');
copyFileSync(resolve(process.argv[2]), exe, constants.COPYFILE_EXCL);
const fileId = lstatSync(exe, { bigint: true }).ino;
const home = join(root, 'DndVtt');
const save = join(home, 'rehearsal.sqlite');
const env = {
  USERPROFILE: root, LOCALAPPDATA: root, APPDATA: root, TEMP: root, TMP: root,
  SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32'),
};
const name = 'Тест ' + randomBytes(8).toString('hex');
let owner, spend;

async function connect(origin) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/table');
  await once(ws, 'open', { signal: AbortSignal.timeout(10000) });
  return {
    close: () => ws.close(),
    // Normal requests await the resulting projection. For the forced stop
    // and the stale retry, observe just the first direct response.
    send(data, responseOnly = false) {
      return new Promise((resolve, reject) => {
        let ack;
        const timer = setTimeout(() => reject(Error('Нет ответа на ' + data.type)), 10000);
        function receive(event) {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ack') ack = msg;
          if (!responseOnly && msg.type !== 'reject' && !(ack && msg.type === 'view')) return;
          clearTimeout(timer);
          ws.removeEventListener('message', receive);
          if (responseOnly) resolve(msg);
          else if (msg.type === 'reject') reject(Error('Отклонена команда ' + data.type));
          else resolve({ ack, view: msg.view });
        }
        ws.addEventListener('message', receive);
        ws.send(JSON.stringify(data));
      });
    },
  };
}

function actor(state) {
  assert(state.turn === owner.id && state.initiative?.round === 1);
  assert.equal(state.tokens.filter(t => t.name === name).length, 1);
  const token = state.tokens.find(t => t.id === owner.id);
  assert(token?.name === name);
  return token;
}

// PHB 2014 p. 192 (movement), SRD 5.1 pp. 100–101 (slots).
// The test starts with three slots, so a duplicate spend could still succeed.
function verify(state, spent = 1) {
  const me = actor(state);
  assert(me.x === 4 && me.y === 4 && me.movement.spent === 10);
  assert.equal(me.slots.revision, 1 + spent);
  assert.deepEqual(me.slots.levels, [{ level: 1, max: 3, current: 3 - spent }]);
}

/** The table works in a child process of the program. Nobody else's child and no other file will do. */
function tableOf(pid) {
  const found = execFileSync(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}'`
      + ` | Where-Object { $_.ExecutablePath -eq $env:DND_VTT_TESTED -and $_.CommandLine -like '* --table *' }).ProcessId`],
    { windowsHide: true, encoding: 'utf8', timeout: 20_000, env: { ...process.env, DND_VTT_TESTED: exe } }).trim();
  assert.match(found, /^\d+$/, 'Не найден процесс стола.');
  assert(Number(found) !== pid && Number(found) !== process.pid);
  return Number(found);
}

async function run(mode) {
  const seed = mode === 'seed';
  const args = ['--local', '--no-browser', '--port', '0'];
  if (seed) args.push('--test-browser');
  const consoleRun = mode === 'console';
  const child = spawn(consoleRun ? process.env.DND_VTT_PYTHON || 'python.exe' : exe,
    consoleRun ? ['-I', join(import.meta.dirname, 'ctrl-c.py'), exe] : args, {
    cwd: root, env: consoleRun ? { ...env, PATH: process.env.PATH } : env,
    windowsHide: true, stdio: ['pipe', 'pipe', consoleRun ? 'inherit' : 'ignore', seed ? 'ipc' : 'ignore'],
  });
  const exit = once(child, 'exit');
  const lines = createInterface({ input: child.stdout }), spoken = [];
  lines.on('line', line => spoken.push(line));
  const until = async text => {
    const signal = AbortSignal.timeout(60_000);
    while (!spoken.some(line => line.includes(text))) await once(lines, 'line', { signal });
  };
  let player, gm, forced = false;
  try {
    const timeout = { signal: AbortSignal.timeout(30000) };
    const ready = seed ? once(child, 'message', timeout).then(([ticket]) => ticket)
      : once(lines, 'line', timeout).then(([line]) => ({ origin: line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0] }));
    const ticket = await Promise.race([ready, exit.then(() => { throw Error('EXE не запустился.'); })]);
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(ticket.origin) && !!ticket.gm === seed);
    player = await connect(ticket.origin);
    if (seed) {
      gm = await connect(ticket.origin);
      const { view } = await gm.send({ type: 'login', key: ticket.gm });
      owner = (await player.send({ type: 'join', code: view.invite.slice(-4), name, speed: 30, color: '#68dcca' })).ack;
      assert(owner.id && owner.key);
      await gm.send({ type: 'turn', id: owner.id });
      return;
    }
    const login = { type: 'login', key: owner.key };
    const { view } = await player.send(login);
    assert(view.self === owner.id);
    const me = actor(view);
    if (consoleRun) {
      verify(view);
      child.stdin.write('\r\n \r\n\r\n?\r\n');
      await until('Неизвестная команда');
      const second = await player.send({ ...spend, revision: 2 });
      verify(second.view, 2);
      child.stdin.write('\x03\n');
      await until('Стол остановлен.');
      assert.equal(spoken.filter(line => line.includes('Стол остановлен.')).length, 1);
    } else if (mode === 'resume-console') {
      verify(view, 2);
    } else if (mode === 'crash') {
      await player.send({ type: 'move', id: owner.id, turn: view.turn, context: view.locationId,
        from: { x: me.x, y: me.y }, at: { x: 4, y: 4 }, revision: me.actions.revision,
        initiativeRevision: view.initiative.revision });
      const prepared = await player.send({ type: 'slots', id: owner.id, revision: 0,
        change: { kind: 'set', limits: [3, 0, 0, 0, 0, 0, 0, 0, 0] } });
      verify(prepared.view, 0);
      spend = { type: 'slots', id: owner.id, revision: 1, change: { kind: 'spend', level: 1 } };

      // Check the isolated binary, arguments, profile, and unique live actor
      // above before sending the final command. No disk reads after its ACK.
      const state = lstatSync(exe, { bigint: true });
      assert(state.isFile() && state.nlink === 1n && state.ino === fileId && realpathSync(exe) === exe);
      assert(child.spawnfile === exe && child.pid > 0 && child.pid !== process.pid);
      assert.deepEqual(child.spawnargs, [exe, '--local', '--no-browser', '--port', '0']);
      assert(env.LOCALAPPDATA === root && lstatSync(save).isFile() && lstatSync(save + '-wal').isFile());
      const table = tableOf(child.pid);
      const ack = await player.send(spend, true);
      assert(ack.type === 'ack' && child.exitCode === null && child.signalCode === null && !child.killed);
      process.kill(table, 'SIGKILL');
      player.close();
      // Nobody presses anything: the same address, the same turn, and the spend is not repeated.
      await until('Стол снова работает.');
      assert(child.exitCode === null && child.signalCode === null, 'Сторож остановился вместе со столом.');
      assert.notEqual(tableOf(child.pid), table);
      player = await connect(ticket.origin);
      verify((await player.send(login)).view);
      const retry = await player.send(spend, true);
      assert(retry.type === 'reject' && retry.reason === 'stale');
      // Now the whole program. The table left alone closes by itself, and the next launch waits for it.
      forced = child.kill('SIGKILL');
      assert(forced, 'Не удалось остановить тестовую копию.');
    } else {
      verify(view);
      const retry = await player.send(spend, true);
      assert(retry.type === 'reject' && retry.reason === 'stale');
      player.close();
      player = await connect(ticket.origin);
      const again = await player.send(login);
      assert(again.view.self === owner.id);
      verify(again.view);
    }
  } finally {
    if (!forced) {
      player?.close();
      gm?.close();
      if (child.exitCode === null && child.signalCode === null) child.stdin.end();
    }
    const [code, signal] = await exit;
    if (forced) assert(child.killed && (signal === 'SIGKILL' || (code !== null && code !== 0)));
    else assert.equal(code, 0);
  }
}

// Transfer only the test fixture to this disposable profile. The crash and
// restart must both use the normal SQLite path and the desktop process lock.
await run('seed');
const [profile] = readdirSync(home).filter(n => /^browser-[A-Za-z0-9]{6}$/.test(n));
assert(profile && !existsSync(save));
const fixture = new DatabaseSync(join(home, profile, 'test.sqlite'), { readOnly: true });
try { await backup(fixture, save); } finally { fixture.close(); }
await run('crash');
// Do not open SQLite between these launches: whatever the table has left behind is for the EXE.
await run('restore');
if (consoleTest) {
  await run('console');
  await run('resume-console');
  console.log('OK: empty Enter, whitespace, double Enter and unknown line during play, accepted next spend, Windows Ctrl+C, same turn on restart');
}
const db = new DatabaseSync(save, { readOnly: true });
try {
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  const slots = db.prepare("SELECT count(*) AS n FROM journal WHERE action = 'slots'").get();
  assert.equal(slots.n, consoleTest ? 3 : 2, 'Неожиданное количество расходов.');
  const last = db.prepare('SELECT action, snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
  assert.equal(last.action, 'slots');
  const campaign = JSON.parse(last.snapshot);
  // The save holds the print of the key.
  assert(campaign.owners[createHash('sha256').update(owner.key).digest('hex')] === owner.id);
  verify(campaign.scenes.find(s => s.id === campaign.activeId), consoleTest ? 2 : 1);
} finally { db.close(); }
if (consoleTest) {
  // A manual extraction must work with the app stopped, without modifying the
  // live database. The backup tests separately inject a corrupt main database.
  const original = readFileSync(save);
  const recovery = spawn(exe, ['--recover'], { cwd: root, env, windowsHide: true, timeout: 30_000 });
  let output = '';
  recovery.stdout.setEncoding('utf8').on('data', text => { output += text; });
  recovery.stderr.resume();
  const [status] = await once(recovery, 'close');
  assert.equal(status, 0);
  const line = output.split(/\r?\n/).find(text => text.startsWith('Кампания восстановлена отдельно '));
  assert(line);
  const restored = realpathSync(line.slice('Кампания восстановлена отдельно '.length));
  assert(restored.startsWith(home + '\\') && restored !== home);
  const copy = new DatabaseSync(join(restored, 'rehearsal.sqlite'), { readOnly: true });
  try {
    assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    const snapshot = JSON.parse(copy.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get().snapshot);
    verify(snapshot.scenes.find(s => s.id === snapshot.activeId), 2);
  } finally { copy.close(); }
  assert.deepEqual(readFileSync(save), original);
  console.log('OK: EXE --recover, complete turn from a verified separate point, original database unchanged');
}
if (lstatSync(exe, { bigint: true }).ino === fileId) unlinkSync(exe);
console.log('OK: isolated EXE, crash on ACK, table raised at the same address, crash of the whole program, player rejoin, turn, movement, no duplicate spend, stale retry, SQLite integrity');
