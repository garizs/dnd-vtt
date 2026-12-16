'use strict';

// The SEA builder embeds this function verbatim. Keep all dependencies local.
module.exports = function unpack(home, bytes) {
  const { createHash } = require('node:crypto');
  const { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
  const { join } = require('node:path');
  const { gunzipSync } = require('node:zlib');
  const tag = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
  const cache = join(home, 'runtime');
  const tree = new Map();
  for (const [name, encoded] of JSON.parse(gunzipSync(bytes))) {
    const parts = name.split('/');
    if (parts.some(p => !p || /[\\:\0]|[. ]$/.test(p))) throw Error('Недопустимый путь в пакете');
    const file = parts.pop();
    let dir = tree;
    for (const part of parts) {
      if (!dir.has(part)) dir.set(part, new Map());
      dir = dir.get(part);
    }
    if (dir.has(file)) throw Error('Повторяющийся файл в пакете');
    dir.set(file, Buffer.from(encoded, 'base64'));
  }

  // Extra files can change module resolution. Never descend through a link,
  // even if the target currently has the expected contents.
  function matches(path, expected) {
    const stat = lstatSync(path);
    if (Buffer.isBuffer(expected)) {
      return stat.isFile() && stat.nlink === 1 && stat.size === expected.length
        && readFileSync(path).equals(expected);
    }
    if (!stat.isDirectory()) return false;
    const names = readdirSync(path);
    return names.length === expected.size && names.every(name =>
      expected.has(name) && matches(join(path, name), expected.get(name)));
  }

  function install(path, entries) {
    for (const [name, data] of entries) {
      const dest = join(path, name);
      if (Buffer.isBuffer(data)) writeFileSync(dest, data, { flag: 'wx' });
      else {
        mkdirSync(dest);
        install(dest, data);
      }
    }
  }

  for (const root of [home, cache]) {
    const stat = lstatSync(root, { throwIfNoEntry: false });
    if (!stat) mkdirSync(root);
    else if (!stat.isDirectory()) throw Error('Ожидалась обычная папка приложения без ссылок: ' + root);
  }

  // The caller holds the per-user lock. Leave incomplete installs, damaged
  // copies and other versions untouched. Only published directories qualify.
  const names = readdirSync(cache);
  const current = new RegExp('^' + tag + '(?:-[a-zA-Z0-9]{6})?$');
  for (const name of names.filter(n => current.test(n)).sort().reverse()) {
    const path = join(cache, name);
    try {
      if (matches(path, tree)) return path;
    } catch { /* Unreadable or incomplete. Try a different copy. */ }
  }
  const stage = mkdtempSync(join(cache, 'install-'));
  install(stage, tree);
  if (!matches(stage, tree)) throw Error('Не удалось проверить распакованное приложение.');
  const dest = join(cache, names.some(n => n.toLowerCase() === tag) ? tag + '-' + stage.slice(-6) : tag);
  renameSync(stage, dest);
  return dest;
};
