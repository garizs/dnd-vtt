import { createHash } from 'node:crypto';
import {
  linkSync, mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, renameSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { expect, it, onTestFinished } from 'vitest';

const require = createRequire(import.meta.url);
const unpack: (home: string, bytes: Buffer) => string = require('./runtime.cjs');
const archive = (entries: Record<string, string>) => gzipSync(JSON.stringify(
  Object.entries(entries).map(([name, data]) => [name, Buffer.from(data).toString('base64')]),
));
const bytes = archive({
  'server.mjs': 'import { createRequire } from "node:module"; export default createRequire(import.meta.url)("demo");',
  'node_modules/demo/index.js': 'module.exports = 42;',
  'www/sheet/index.html': 'Лист',
});
const tag = createHash('sha256').update(bytes).digest('hex').slice(0, 24);

function fixture() {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'Проверка распаковки '));
  onTestFinished(() => tmp.remove());
  const home = join(tmp.path, 'DndVtt');
  const cache = join(home, 'runtime');
  return { home, cache, start: () => unpack(home, bytes) };
}

it('repairs repeated damage once per incident, keeping saves, earlier versions and broken files', () => {
  const { home, cache, start } = fixture();
  const old = unpack(home, archive({ 'server.mjs': 'old' }));
  const save = join(home, 'rehearsal.sqlite');
  writeFileSync(save, 'party');
  const first = start();
  expect(first).toBe(join(cache, tag));
  expect(start()).toBe(first);
  const module = join(first, 'node_modules/demo/index.js');
  writeFileSync(module, 'module.exports = 99;');
  const second = start();
  expect(second).not.toBe(first);
  expect(start()).toBe(second);
  expect(readFileSync(module, 'utf8')).toBe('module.exports = 99;');
  expect(readFileSync(join(second, 'node_modules/demo/index.js'), 'utf8')).toBe('module.exports = 42;');
  unlinkSync(join(second, 'www/sheet/index.html'));
  const third = start();
  expect(readFileSync(join(third, 'www/sheet/index.html'), 'utf8')).toBe('Лист');
  expect(start()).toBe(third);
  expect(readdirSync(cache)).toHaveLength(4);
  expect(readFileSync(join(old, 'server.mjs'), 'utf8')).toBe('old');
  expect(readFileSync(save, 'utf8')).toBe('party');
});

it('ignores unpublished directories and an unexpected module that would shadow the real one', () => {
  const { cache, start } = fixture();
  const stage = join(cache, 'install-abc123');
  renameSync(start(), stage);
  const first = start();
  expect(first).toBe(join(cache, tag));
  writeFileSync(join(first, 'node_modules/demo.js'), 'throw Error("Unexpected module")');
  const safe = start();
  expect(safe).not.toBe(stage);
  expect(safe).not.toBe(first);
  expect(require(join(safe, 'server.mjs')).default).toBe(42);
  mkdirSync(join(safe, 'extra'));
  expect(start()).not.toBe(safe);
});

it.each(['interrupted', 'damaged'])('never publishes an %s install, even when inlined into the launcher', fault => {
  const { home, cache, start } = fixture();
  const embedded = runInNewContext('(' + unpack.toString() + ')', {
    Buffer,
    require(id: string) {
      if (id !== 'node:fs') return require(id);
      return {
        ...require(id),
        writeFileSync(path: string) {
          writeFileSync(path, 'incomplete', { flag: 'wx' });
          if (fault === 'interrupted') throw Error('interrupted');
        },
      };
    },
  });
  expect(() => embedded(home, bytes)).toThrow(fault === 'interrupted' ? /interrupted/ : /проверить/);
  expect(readdirSync(cache)).toEqual([expect.stringMatching(/^install-/)]);
  expect(start()).toBe(join(cache, tag));
});

it.each(['', 'node_modules/demo', 'node_modules/demo/index.js'])('rejects a linked copy of %s even with matching bytes', name => {
  const { home, start } = fixture();
  const dir = start();
  const original = join(dir, name);
  const target = join(home, 'target');
  if (name.endsWith('.js')) linkSync(original, target);
  else {
    renameSync(original, target);
    symlinkSync(target, original, 'junction');
  }
  const repaired = start();
  expect(repaired).not.toBe(dir);
  expect(start()).toBe(repaired);
});

it.each(['home', 'cache'] as const)('does not write through a junction replacing %s', root => {
  const f = fixture();
  if (root === 'cache') mkdirSync(f.home);
  const target = f.home + '-outside';
  mkdirSync(target);
  symlinkSync(target, f[root], 'junction');
  expect(f.start).toThrow(/без ссылок/);
  expect(readdirSync(target)).toEqual([]);
});

it.each(['../out', 'dir/../../out', 'dir\\out', '/out', 'C:/out', 'file:stream'])('rejects invalid paths before writing %s', name => {
  const { home } = fixture();
  expect(() => unpack(home, archive({ [name]: 'data' }))).toThrow(/путь/);
});
