import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compare, contents, fileName, inspect, locked, manifestOf, published, repin, resum, untar, versionOf, without } from '../../../tools/link.mjs';
import { pinId, sameAsSheet } from '../../../tools/pins.mjs';

let root;
beforeEach(() => { root = mkdtempSync(join(realpathSync(tmpdir()), 'dnd-link-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const write = (path, body) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body, null, 2) + '\n');
};

function tar(files) {
  const blocks = [];
  const add = (name, body, type = '0') => {
    const head = Buffer.alloc(512);
    head.write(name.slice(0, 100)); head.write(body.length.toString(8).padStart(11, '0'), 124); head.write(type, 156);
    blocks.push(head, body, Buffer.alloc((512 - body.length % 512) % 512));
  };
  for (const [path, body] of Object.entries(files)) {
    const name = 'package/' + path;
    if (name.length > 100) add('PaxHeader', Buffer.from(`${name.length + 10} path=${name}\n`), 'x');
    add(name, Buffer.from(body));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

describe('версия пакета', () => {
  const files = new Map([['a.js', Buffer.from('1')], ['b.gz', Buffer.from([1, 13, 10])]]);
  it('зависит только от содержимого', () => {
    const base = versionOf({ name: 'x', version: '1.0.0', source: 'a', builtAt: '1' }, files);
    expect(base).toMatch(/^1\.1\.0-rework\.[0-9a-f]{12}$/);
    expect(versionOf({ name: 'x', version: base, source: 'b', builtAt: '2' }, new Map([...files].reverse()))).toBe(base);
    // Whatever is written down must be counted, or one version gets different bytes after every commit.
    expect(manifestOf({ name: 'x', source: 'a', builtAt: '1', scripts: { test: 'y' }, devDependencies: { z: '1' } }, { core: 'c' })).toEqual({ name: 'x', core: 'c' });
    for (const [manifest, changed] of [
      [{ name: 'x', core: 'other' }, files], [{ name: 'x' }, new Map([...files, ['a.js', Buffer.from('2')]])],
      [{ name: 'x' }, new Map([['c.js', Buffer.from('1')], ['b.gz', files.get('b.gz')]])], [{ name: 'x' }, new Map([['a.js', Buffer.from('1')]])],
    ]) expect(versionOf(manifest, changed)).not.toBe(base);
  });

  it('одинакова для переводов строк Windows и Linux, двоичные файлы не трогает', () => {
    write('package.json', { name: 'x', files: ['dist', '*.gz'] });
    write('README.md', 'a\r\nb\r\n');
    write('dist/deep/a.js', 'x\r\n');
    write('0.gz', Buffer.from([1, 13, 10]));
    write('src/a.ts', 'no');
    write('node_modules/y/index.js', 'no');
    expect(published(root)).toEqual(['0.gz', 'README.md', 'dist/deep/a.js']);
    const files = contents(root);
    expect([...files.values()].map(bytes => [...bytes])).toEqual([[1, 13, 10], [...Buffer.from('a\nb\n')], [...Buffer.from('x\n')]]);
  });

  it('читает архив, в том числе с длинными путями', () => {
    const long = 'components/' + 'a'.repeat(120) + '.js';
    const files = untar(tar({ 'package.json': '{}', [long]: 'x'.repeat(700) }));
    expect([...files.keys()]).toEqual(['package.json', long]);
    expect(files.get(long).length).toBe(700);
  });
});

it('меняет одну зависимость и не трогает остальной файл', () => {
  const source = '{\r\n  "dependencies": {\r\n    "@garizs/dnd-core": "old",\r\n    "@garizs/dnd-core-extra": "keep"\r\n  }\r\n}\r\n';
  expect(repin(source, '@garizs/dnd-core', 'file:new.tgz')).toBe(source.replace('"old"', '"file:new.tgz"'));
  const peer = '{ "peerDependencies": { "@garizs/dnd-core": "*" } }';
  expect(repin(peer, '@garizs/dnd-core', 'file:new.tgz')).toBe(peer);
  expect(JSON.parse(without(source, '@garizs/dnd-core'))).toEqual({ dependencies: { '@garizs/dnd-core-extra': 'keep' } });
  expect(JSON.parse(without(peer, '@garizs/dnd-core'))).toEqual(JSON.parse(peer));
});

describe('согласие листа и стола', () => {
  const [CORE, CLIENT, SHEET] = ['core', 'vtt-client', 'sheet-srd'].map(name => '@garizs/dnd-' + name);
  const sha = 'a'.repeat(40), sums = {}, versions = {};
  const spec = (name, version, up) => `file:${up}.work/packs/${fileName(name, version)}`;
  function pack(name, extra = {}) {
    const manifest = { name, ...extra }, files = new Map([['index.js', Buffer.from('1')]]), version = versionOf(manifest, files);
    const archive = tar({ 'package.json': JSON.stringify({ ...manifest, version }), 'index.js': '1' });
    write('.work/packs/' + fileName(name, version), archive);
    sums[version] = 'sha512-' + createHash('sha512').update(archive).digest('base64');
    return version;
  }
  /** Both checkouts as the script leaves them, with the given versions instead of the right ones. */
  function lay({ table = versions.core, server = table, home = versions.core, client = versions.client, srd = versions.srd, installed = home, sum } = {}) {
    write('dnd-vtt/package.json', { devDependencies: { [SHEET]: spec(SHEET, srd, '../') } });
    write('dnd-vtt/packages/shared/package.json', { dependencies: { [CORE]: spec(CORE, table, '../../../') } });
    write('dnd-vtt/packages/server/package.json', { dependencies: { [CORE]: spec(CORE, server, '../../../') } });
    const entry = (name, version) => `  '${name}@${spec(name, version, '../')}':\n    resolution: {integrity: ${sum ?? sums[version]}, tarball: ${spec(name, version, '../')}}\n`;
    write('dnd-vtt/pnpm-lock.yaml', entry(CORE, table) + entry(SHEET, srd));
    write(`dnd-vtt/node_modules/${SHEET}/package.json`, { version: srd });
    write(`dnd-vtt/packages/shared/node_modules/${CORE}/package.json`, { version: table });
    write(`dnd-vtt/packages/server/node_modules/${CORE}/package.json`, { version: server });
    const both = { [CORE]: spec(CORE, home, '../'), [CLIENT]: spec(CLIENT, client, '../') };
    write('dnd-sheet/package.json', { dependencies: both });
    write('dnd-sheet/package-lock.json', { packages: { '': { dependencies: both }, ...Object.fromEntries([[CORE, home], [CLIENT, client]].map(([name, version]) =>
      ['node_modules/' + name, { version, resolved: spec(name, version, '../'), integrity: sums[version] }])) } });
    write(`dnd-sheet/node_modules/${CORE}/package.json`, { version: installed });
    write(`dnd-sheet/node_modules/${CLIENT}/package.json`, { version: client });
    return compare({ table: join(root, 'dnd-vtt'), sheet: join(root, 'dnd-sheet'), packs: join(root, '.work/packs') }).problems;
  }
  beforeEach(() => {
    versions.core = pack(CORE);
    versions.other = pack(CORE, { description: 'changed rules' });
    versions.client = pack(CLIENT, { core: versions.core });
    versions.srd = pack(SHEET, { source: sha, core: versions.core, client: versions.client });
  });

  it('молчит, когда всё собрано вместе', () => {
    expect(lay()).toEqual([]);
  });

  it('называет разный Core, где бы он ни разошёлся', () => {
    const { core, other } = versions;
    expect(lay({ home: other })).toContain(`Разный Core: у стола ${core}, у листа ${other}`);
    expect(lay({ table: other })).toEqual(expect.arrayContaining([
      `Разный Core: у стола ${other}, у листа ${core}`, `Разный Core: у стола ${other}, у листа внутри стола ${core}`, `Разный Core: у стола ${other}, у клиента стола ${core}`]));
    expect(lay({ server: other }).join()).toContain('разные версии ' + CORE);
    const client = pack(CLIENT, { core: other });
    expect(lay({ client })).toContain(`Разный Core: у стола ${core}, у клиента стола ${other}`);
    const srd = pack(SHEET, { source: sha, core: other, client: versions.client });
    expect(lay({ srd })).toEqual([`Разный Core: у стола ${core}, у листа внутри стола ${other}`]);
  });

  it('замечает старый клиент внутри, старую установку, чужую сумму и подменённый пакет', () => {
    const srd = pack(SHEET, { source: sha, core: versions.core, client: '1.1.0-rework.000000000000' });
    expect(lay({ srd }).join()).toContain('Лист внутри стола собран с клиентом 1.1.0-rework.000000000000');
    expect(lay({ installed: versions.other }).join()).toContain('установлен ' + CORE);
    expect(lay({ sum: 'sha512-AAAA' }).join()).toContain('другая контрольная сумма ' + CORE);
    write('.work/packs/' + fileName(CLIENT, versions.client), tar({ 'package.json': JSON.stringify({ name: CLIENT, version: versions.client, core: versions.core }), 'index.js': '2' }));
    expect(lay().join()).toContain('Содержимое пакета не соответствует имени');
  });

  it('называет потерянный и повреждённый файл, а не падает на нём', () => {
    const file = (name, version) => join(root, '.work/packs', fileName(name, version));
    const good = readFileSync(file(SHEET, versions.srd));
    for (const bytes of [good.subarray(0, 100), Buffer.from('не архив'), Buffer.alloc(0), tar({ 'index.js': '1' }), tar({ 'package.json': '{' })]) {
      write('.work/packs/' + fileName(SHEET, versions.srd), bytes);
      expect(lay()).toEqual([expect.stringContaining(`Пакет повреждён: ${file(SHEET, versions.srd)} (`)]);
    }
    rmSync(file(SHEET, versions.srd));
    expect(lay()).toEqual(['Нет пакета ' + file(SHEET, versions.srd)]);
    rmSync(file(CORE, versions.core));
    expect(lay().filter(line => line.startsWith('Нет пакета'))).toHaveLength(2);
    write('.work/packs/' + fileName(SHEET, versions.srd), good);
    expect(inspect(file(SHEET, versions.srd), versions.srd).sum).toBe(sums[versions.srd]);
  });

  it('меняет в lock-файле сумму того же пакета, но не другой версии', () => {
    lay({ sum: 'sha512-AAAA' });
    for (const lock of ['dnd-vtt/pnpm-lock.yaml', 'dnd-sheet/package-lock.json']) {
      const before = readFileSync(join(root, lock), 'utf8');
      const after = resum(before, CORE, versions.core, 'sha512-BBBB');
      expect(locked(after).get(CORE)).toEqual({ ids: new Set([versions.core]), integrity: new Set(['sha512-BBBB']) });
      expect(resum(before, CORE, versions.other, 'sha512-BBBB')).toBe(before);
      expect(resum(before, CORE, versions.core, undefined)).toBe(before);
    }
  });

  it('сборка стола сверяется с листом в соседней папке', () => {
    const sheet = join(root, 'dnd-sheet'), { core, other } = versions;
    expect(() => sameAsSheet(core, sheet)).not.toThrow();
    lay();
    expect(() => sameAsSheet(core, sheet)).not.toThrow();
    expect(() => sameAsSheet(other, sheet)).toThrow(`Разный Core: у стола ${other}, у листа ${core} в папке ${sheet}.`);
    // A release pins one side after another, so commits are not compared here.
    expect(() => sameAsSheet(sha, sheet)).not.toThrow();
    write('dnd-sheet/package.json', { dependencies: {} });
    expect(() => sameAsSheet(core, sheet)).toThrow('у листа не указан');
  });

  it('видит в lock-файлах и архивы коммитов, и собранные файлы', () => {
    const url = 'https://codeload.github.com/garizs/dnd-vtt/tar.gz/' + sha;
    expect([...locked(`"resolved": "${url}",\n"integrity": "sha512-x"`)]).toEqual([[CLIENT, { ids: new Set([sha]), integrity: new Set() }]]);
    expect(pinId(url)).toBe(sha);
    const found = locked(`version: ${spec(CORE, versions.core, '../')}(zod@4.6.7)\nresolution: {integrity: sha512-ab+/=, tarball: ${spec(CORE, versions.core, '../')}}`);
    expect(found.get(CORE)).toEqual({ ids: new Set([versions.core]), integrity: new Set(['sha512-ab+/=']) });
  });
});
