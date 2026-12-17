'use strict';
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { createServer } = require('node:net');
const { join, resolve } = require('node:path');
const { getRawAsset } = require('node:sea');

const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 24);

const unpack = require('./runtime.cjs');

const lock = createServer(socket => socket.destroy());
async function start() {
  const home = resolve(process.env.LOCALAPPDATA, 'DndVtt');
  // A second process must never load a stale snapshot and then save over a live party.
  const pipe = String.raw`\\.\pipe\DndVtt-` + hash(home.toLowerCase());
  await new Promise((ok, fail) => lock.once('error', fail).listen(pipe, ok));
  const dir = unpack(home, Buffer.from(getRawAsset('runtime')));
  const { run } = createRequire(join(dir, 'bootstrap.cjs'))('./server.mjs');
  await run(home, process.argv.slice(2));
}

start().catch(error => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Стол уже запущен или порт занят. В первом окне нажмите M и Enter для входа или Ctrl+C для сохранения и остановки.'
    : 'Не удалось запустить стол. ' + (error.code ?? error.name) + ' ' + error.message);
  process.exitCode = 1;
  if (process.stdin.isTTY) {
    console.error('Нажмите Enter, чтобы закрыть окно ошибки.');
    process.stdin.once('data', () => process.stdin.pause());
  }
}).finally(() => lock.close());
