import { scratch } from './scratch.mjs';
// Interactive acceptance check. Opens two real tabs via the default Windows
// HTTP handler. No key, launch URL, IPC, --test-browser or browser automation.
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const root = resolve(import.meta.dirname, '../../../work/windows');
const home = scratch(root, 'local-launch-');
const exe = process.argv[2] ? resolve(process.argv[2]) : join(root, 'DndVtt-win-x64.exe');
const child = spawn(exe, ['--local', '--port', '0'], {
  env: { ...process.env, LOCALAPPDATA: home }, cwd: home, windowsHide: true,
  timeout: 210_000, stdio: ['pipe', 'pipe', 'pipe'],
});
const exit = once(child, 'exit');
const lines = createInterface({ input: child.stdout });
let count = 0;
let exposed = false;
let port;
async function observeClose() {
  assert(Number.isInteger(port) && port > 0);
  const connected = () => execFileSync(join(process.env.SystemRoot, 'System32', 'netstat.exe'), ['-ano', '-p', 'TCP'], {
    windowsHide: true, encoding: 'utf8',
  }).split(/\r?\n/).some(line => {
    const [tcp, address, peer, state] = line.trim().split(/\s+/);
    return tcp === 'TCP' && address === '127.0.0.1:' + port && peer.startsWith('127.0.0.1:') && state === 'ESTABLISHED';
  });
  assert(connected(), 'Не обнаружено соединение мастера.');
  console.log('Waiting for the first GM tab to close on loopback port', port);
  const start = performance.now();
  while (performance.now() - start < 85_000) {
    await delay(500);
    if (!connected()) {
      await delay(600);
      if (!connected()) {
        console.log('First tab disconnected. No established connections. Sending M and Enter.');
        return;
      }
    }
  }
  throw Error('Вкладка мастера не закрыта.');
}
child.stderr.setEncoding('utf8').on('data', line => {
  if (/\b[a-f0-9]{48}\b/i.test(line)) exposed = true;
});
try {
  // The two launches have independent 90-second tickets. Measure each one.
  const limit = setTimeout(() => lines.close(), 95_000);
  let started = performance.now();
  try {
    for await (const line of lines) {
      if (/\b[a-f0-9]{48}\b/i.test(line)) exposed = true;
      if (line.includes('Адрес сервера без прав мастера')) port = Number(new URL(line.split(' ').at(-1)).port);
      if (line.includes('Открываем стол мастера')) {
        limit.refresh();
        started = performance.now();
      }
      if (line.includes('Вход ещё не подтверждён')) console.log('Waiting for the local browser');
      if (!line.includes('Вход подтверждён.')) continue;
      console.log('Authorized GM view mounted', ++count, Math.round(performance.now() - started), 'ms');
      if (count === 2) break;
      if (process.argv.includes('--wait-close')) await observeClose();
      child.stdin.write('\r\n   \r\n?\r\nM\r\n\r\n');
    }
  } finally { clearTimeout(limit); }
} finally {
  child.stdin.end();
  const [code] = await exit;
  assert.equal(code, 0, 'Сервер не завершился штатно.');
}
assert(!exposed, 'В терминал попали закрытые данные.');
assert.equal(count, 2, 'Нет подтверждения авторизованного окна при запуске или повторе через M.');
console.log('OK: real default browser, first launch and M, private GM view, clean shutdown');
