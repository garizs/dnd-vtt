import { scratch } from './scratch.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, lstatSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { verifyFile } from '../../packages/desktop/src/backups.mjs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';

const out = resolve(import.meta.dirname, '../../../work/windows');
const cwd = scratch(out, 'Проверка стола ');
const exe = join(cwd, 'Один файл.exe');
copyFileSync(join(out, 'DndVtt-win-x64.exe'), exe);
const copyId = lstatSync(exe, { bigint: true }).ino;
const env = {
  LOCALAPPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
  SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32'),
};
const args = ['--local', '--no-browser', '--port', '0'];
function start(argv = args) {
  const child = spawn(exe, argv, { cwd, env, windowsHide: true, timeout: 45000, stdio: ['pipe', 'pipe', 'inherit'] });
  const exit = once(child, 'exit').then(([code]) => code);
  const lines = createInterface({ input: child.stdout });
  return { child, lines, exit };
}

async function pages(origin) {
  process.env.TEMP = process.env.TMP = cwd;
  const { chromium } = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'))('playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const issues = [];
    await ctx.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      issues.push('Внешний запрос при запуске');
      return route.abort();
    });
    const page = await ctx.newPage();
    page.on('pageerror', error => issues.push(error.name));
    page.on('response', res => { if (res.status() >= 400) issues.push(res.status()); });
    for (const path of ['/sheet/', '/play', '/gm', '/display']) {
      await page.goto(origin + path, { timeout: 8000 });
      await page.locator('#root > *').first().waitFor({ state: 'attached', timeout: 5000 });
      assert((await page.locator('#root').innerText()).trim(), path);
    }
    assert.deepEqual(issues, []);
  } finally {
    await browser.close();
  }
}

const self = start(['--self-test']);
for await (const line of self.lines) console.log(line);
assert.equal(await self.exit, 0);
for (let attempt = 0; attempt < 3; attempt++) {
  if (attempt === 1) writeFileSync(join(cwd, 'DndVtt/current-build.txt'), 'previous-build');
  const main = start();
  try {
    const [line] = await once(main.lines, 'line');
    const origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert(origin, 'Нет адреса локального стола');
    if (attempt === 0) {
      const second = start();
      second.child.stdin.end();
      assert.equal(await second.exit, 1, 'Одновременно запустилась вторая копия');
      if (process.argv.includes('--browser')) await pages(origin);
    }
    assert.equal((await fetch(origin + '/sheet/')).status, 200);
    // Drain any startup messages before looking for the response to this line.
    const replied = new Promise(resolve => main.lines.on('line', value => {
      if (value.includes('Неизвестная команда')) resolve(value);
    }));
    main.child.stdin.write('\r\n  \r\n\r\nнеизвестно\r\n');
    const reply = await Promise.race([replied, main.exit.then(() => '')]);
    assert.match(reply, /Ctrl\+C/);
    assert.equal((await fetch(origin + '/api/health')).status, 200);
    main.child.stdin.end();
    assert.equal(await main.exit, 0);
  } finally {
    if (main.child.exitCode === null) main.child.kill();
    await main.exit;
  }
}
const db = new DatabaseSync(join(cwd, 'DndVtt/rehearsal.sqlite'), { readOnly: true });
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
db.close();
const backups = join(cwd, 'DndVtt/backups');
const copies = readdirSync(backups);
assert.equal(copies.length, 1);
assert(!copies[0].startsWith('partial-'));
verifyFile(join(backups, copies[0], 'rehearsal.sqlite'));
if (lstatSync(exe, { bigint: true }).ino === copyId) unlinkSync(exe);
console.log('OK: isolated EXE, duplicate, empty Enter and unknown input ignored, EOF, restart' + (process.argv.includes('--browser') ? ', Chromium' : ''));
