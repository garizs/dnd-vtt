import { scratch } from './scratch.mjs';
// Isolated EXE acceptance. Bind loopback only, never probe an existing service.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const out = resolve(import.meta.dirname, '../../../work/windows');
const exe = resolve(process.argv[2] ?? join(out, 'DndVtt-win-x64.exe'));
const cwd = scratch(out, 'Проверка порта ');
const preference = join(cwd, 'DndVtt', 'http-port.txt');
const env = {
  LOCALAPPDATA: cwd, USERPROFILE: cwd, APPDATA: cwd, TEMP: cwd, TMP: cwd,
  SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32'),
};

function start(extra = []) {
  const child = spawn(exe, ['--local', '--no-browser', ...extra], {
    cwd, env, windowsHide: true, timeout: 45000, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exit = once(child, 'close').then(([code]) => code);
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  return { child, exit, errors: () => errors };
}

async function refused(port) {
  const { child, exit, errors } = start(['--port', String(port)]);
  child.stdin.end();
  child.stdout.resume();
  assert.equal(await exit, 1);
  assert.match(errors(), /уже запущен|порт занят/);
}

async function launch(checkDuplicate = false) {
  const { child, exit, errors } = start();
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(30000) }),
      exit.then(() => { throw Error('Не удалось открыть стол. ' + errors()); }),
    ]);
    const origin = line.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0];
    assert(origin);
    const port = new URL(origin).port;
    assert(port && port !== '8080');
    assert.equal(readFileSync(preference, 'utf8').trim(), port);
    if (checkDuplicate) await refused(0);
    const response = await fetch(origin + '/api/health', { redirect: 'error', signal: AbortSignal.timeout(5000) });
    assert(response.ok && (await response.json()).ok);
    return origin;
  } finally {
    if (child.exitCode === null && !child.signalCode) child.stdin.end();
    assert.equal(await exit, 0, errors());
  }
}

const blocker = createServer(socket => socket.destroy());
let first;
try {
  try {
    blocker.listen(8080, '127.0.0.1');
    await once(blocker, 'listening');
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    console.log('Порт 8080 уже занят. Проверка не обращается к его владельцу.');
  }
  first = await launch(true);
  await refused(8080);
} finally {
  if (blocker.listening) await new Promise(done => blocker.close(done));
}
assert.equal(await launch(), first, 'После перезапуска изменился адрес стола');
console.log('OK: занятый 8080, резервный порт, запрет дубля, явный порт и тот же адрес после перезапуска.');
