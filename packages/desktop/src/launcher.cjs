'use strict';
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { createServer } = require('node:net');
const { join, resolve } = require('node:path');
const { getRawAsset } = require('node:sea');

const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 24);

const unpack = require('./runtime.cjs');

const lock = createServer(socket => socket.destroy());
async function start() {
  const args = process.argv.slice(2);
  // The table process of a running program. The first process holds the lock and has unpacked the files.
  if (args[0] === '--table') {
    createRequire(join(args[1], 'bootstrap.cjs'))('./table.mjs');
    return;
  }
  const home = resolve(process.env.LOCALAPPDATA, 'DndVtt');
  // A second process must never load a stale snapshot and then save over a live party.
  const pipe = String.raw`\\.\pipe\DndVtt-` + hash(home.toLowerCase());
  await new Promise((ok, fail) => lock.once('error', fail).listen(pipe, ok));
  const dir = unpack(home, Buffer.from(getRawAsset('runtime')));
  const { run } = createRequire(join(dir, 'bootstrap.cjs'))('./server.mjs');
  await run(home, args, options => spawn(process.execPath, ['--table', dir], options));
}

start().catch(error => {
  if (error.code === 'EADDRINUSE') {
    console.error('Стол уже запущен или порт занят. В первом окне нажмите M и Enter для входа или Ctrl+C для сохранения и остановки.');
  } else {
    console.error('Не удалось запустить стол.');
    if (error.code === 'ENOSPC') console.error('Освободите место на диске и запустите стол снова.');
    if (error.code === 'EACCES' || error.code === 'EPERM') console.error('Проверьте права доступа к папке приложения.');
    console.error('Технические сведения');
    console.error(error.code ?? error.name, error.message);
  }
  process.exitCode = 1;
  if (process.stdin.isTTY) {
    console.error('Нажмите Enter, чтобы закрыть окно ошибки.');
    process.stdin.once('data', () => process.stdin.pause());
  }
}).finally(() => lock.close());
