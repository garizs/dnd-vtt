'use strict';
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { createServer } = require('node:net');
const { join, dirname, resolve, sep } = require('node:path');
const { getRawAsset } = require('node:sea');
const { gunzipSync } = require('node:zlib');

const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 24);

// The Node executable and the compressed runtime are one download. Windows loads
// sharp and its DLLs from disk. Publish a whole, versioned directory atomically.
function unpack(home) {
  const bytes = Buffer.from(getRawAsset('runtime'));
  const cache = join(home, 'runtime');
  const dest = join(cache, hash(bytes));
  if (existsSync(dest)) return dest;
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'install-'));
  for (const [name, data] of JSON.parse(gunzipSync(bytes))) {
    const path = resolve(dir, name);
    if (!path.startsWith(dir + sep)) throw Error('Недопустимый путь в пакете');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { encoding: 'base64', flag: 'wx' });
  }
  renameSync(dir, dest);
  return dest;
}

const lock = createServer(socket => socket.destroy());
async function start() {
  const home = resolve(process.env.LOCALAPPDATA, 'DndVtt');
  // A second process must never load a stale snapshot and then save over a live party.
  const pipe = String.raw`\\.\pipe\DndVtt-` + hash(home.toLowerCase());
  await new Promise((ok, fail) => lock.once('error', fail).listen(pipe, ok));
  const dir = unpack(home);
  const { run } = createRequire(join(dir, 'bootstrap.cjs'))('./server.mjs');
  await run(home, process.argv.slice(2));
}

start().catch(error => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Стол уже запущен или порт занят. Закройте первое окно клавишей Enter.'
    : 'Не удалось запустить стол. ' + (error.code ?? error.name) + ' ' + error.message);
  process.exitCode = 1;
  if (process.stdin.isTTY) {
    console.error('Нажмите Enter для выхода.');
    process.stdin.once('data', () => process.stdin.pause());
  }
}).finally(() => lock.close());
