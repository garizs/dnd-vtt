// Close the first disposable GM page, then open the second with M.
// The server, one-time ticket, console reader and web assets are from the EXE.
// Substitute only the Windows URL handler with a fresh Playwright page. Check
// the actual Windows default handler separately with system-browser.mjs.
import assert from 'node:assert/strict';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { readdirSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import cp from 'node:child_process';
import { scratch } from './scratch.mjs';
import { testId } from '../../packages/shared/src/table/test-ids.ts';
import { shows } from '../../spikes/server/find.ts';

const output = resolve(import.meta.dirname, '../../../work/windows');
const tmp = scratch(output, 'reopen-', true);
const exe = resolve(process.argv[2] ?? join(output, 'DndVtt-win-x64.exe'));
cp.execFileSync(exe, ['--self-test'], { env: { ...process.env, LOCALAPPDATA: tmp },
  cwd: tmp, windowsHide: true, timeout: 60_000, stdio: 'pipe' });
const runtime = join(tmp, 'DndVtt', 'runtime');
const versions = readdirSync(runtime).filter(v => /^[a-f0-9]{24}$/.test(v));
assert.equal(versions.length, 1);
const { chromium } = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'))('playwright');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
const launches = new EventEmitter();
const spawn = cp.spawn;
const { run } = await import(pathToFileURL(join(runtime, versions[0], 'server.mjs')));
const dir = join(tmp, 'test');
mkdirSync(dir);
cp.spawn = (file, args, config) => {
  if (file !== join(process.env.SystemRoot, 'explorer.exe')) return spawn(file, args, config);
  assert.equal(args.length, 1);
  const { origin, pathname } = new URL(args[0]);
  assert(origin.startsWith('http://127.0.0.1:') && /^\/gm\/open\/[0-9a-f]{48}$/.test(pathname));
  launches.emit('open', args[0]);
  return Object.assign(new EventEmitter(), { unref() {} });
};
syncBuiltinESMExports();
const next = () => once(launches, 'open', { signal: AbortSignal.timeout(15000) });
const first = next();
// The non-interactive driver may already have EOF on stdin. Feed the actual
// console reader from an isolated stream so that M always follows page.close().
const consoleInput = new PassThrough();
Object.defineProperty(process, 'stdin', { configurable: true, value: consoleInput });
const running = run(dir, ['--local', '--port', '0']);
try {
  const [initial] = await first;
  const { origin } = new URL(initial);
  const context = await browser.newContext();
  async function show(url, index) {
    const page = await context.newPage();
    const ack = page.waitForResponse(r => r.url() === origin + '/api/table/desktop-ready');
    const [receipt] = await Promise.all([ack, page.goto(url)]);
    await page.getByTestId(testId('next-gm')).waitFor();
    assert.equal(receipt.status(), 204);
    assert.equal(page.url(), origin + '/gm');
    console.log('Authorized disposable GM tab', index, 'ready (204)');
    await page.close();
    assert(page.isClosed());
    assert.equal(context.pages().length, 0);
    console.log('Tab closed. Zero open pages.');
  }
  await show(initial, 1);
  const second = next();
  consoleInput.write('M\r\n');
  const [repeat] = await second;
  assert(repeat !== initial && new URL(repeat).origin === origin);
  await show(repeat, 2);
  for (const address of [initial, repeat, origin, origin + '/gm']) {
    const guest = await browser.newPage();
    await guest.goto(address);
    await shows(guest, 'entry-hint', /Для входа откройте окно приложения/).waitFor();
    assert.equal(await guest.getByTestId(testId('next-gm')).count(), 0);
    await guest.close();
  }
  console.log('OK: M and Enter after closing, both tickets single-use, public URLs have no control.', versions[0]);
} catch (error) {
  throw Error(String(error.stack).replace(/[0-9a-f]{32,}/gi, '[hidden]'));
} finally {
  cp.spawn = spawn;
  syncBuiltinESMExports();
  consoleInput.end();
  await running;
  await browser.close();
}
