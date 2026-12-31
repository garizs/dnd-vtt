import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { checkVersions, limits, sheetFiles, unpackSheet } from '../../../tools/windows/sheet.mjs';

const ok = {
  'assets/bg3-p2-0123456789abcdef01234567.webp': Buffer.from('RIFF....WEBP'),
  'NOTICE.md': 'licences', 'NOTICE.txt': 'https://creativecommons.org/licenses/by/4.0/',
  'assets/catalog-Ab12.js': 'JSON.parse(`[{"id":"fireball","source":"srd"},{"id":"light","source":"srd"}]`)',
  'index.html': '<script src="/sheet/assets/index.js"></script>', 'sw.js': 'self',
};
function sheet(files, change = {}) {
  const entries = Object.entries(files).filter(([, body]) => body !== undefined).map(([path, body]) => [path, Buffer.from(body)]);
  const archive = gzipSync(Buffer.concat(entries.map(([, bytes]) => bytes)));
  const assets = entries.map(([path, bytes]) => ({ path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }));
  return [{ chunks: 1, assets, ...change }, () => archive];
}

describe('лист внутри стола', () => {
  const original = { ...limits };
  afterEach(() => Object.assign(limits, original));

  it('принимает рисунки webp и отдаёт файлы без изменений', () => {
    const files = unpackSheet(...sheet(ok));
    expect([...files.keys()]).toEqual(Object.keys(ok));
    expect(files.get('assets/bg3-p2-0123456789abcdef01234567.webp').toString()).toBe('RIFF....WEBP');
  });

  it.each([
    ['одна запись из другой книги', { 'assets/catalog-Ab12.js': ok['assets/catalog-Ab12.js'] + ' [{"id":"toll-the-dead","source":"xge"}]' }],
    ['второй каталог с другой книгой', { 'assets/catalog-Cd34.js': '[{"id":"toll-the-dead","source":"xge"}]' }],
    ['каталог целиком из другой книги', { 'assets/catalog-Ab12.js': '[{"id":"toll-the-dead","source":"xge"}]' }],
    ['каталога нет', { 'assets/catalog-Ab12.js': undefined }],
    ['каталог под другим именем', { 'assets/catalog-Ab12.js': undefined, 'assets/data-Ab12.js': ok['assets/catalog-Ab12.js'] }],
  ])('не пускает ничего, кроме SRD: %s', (_, change) => {
    expect(() => unpackSheet(...sheet({ ...ok, ...change }))).toThrow('Требуется отдельный каталог SRD.');
  });

  it.each(['assets/spells.json', 'assets/run.exe', '../index.html', 'assets/deep/a.webp', 'assets/a.webp.zip'])('не пускает файл %s', path => {
    expect(() => unpackSheet(...sheet({ ...ok, [path]: 'x' }))).toThrow('Invalid SRD entry: ' + path);
  });

  it('замечает подмену, обрезанный и лишний хвост', () => {
    const [info, read] = sheet(ok);
    const wrong = structuredClone(info);
    wrong.assets[0].sha256 = '0'.repeat(64);
    expect(() => unpackSheet(wrong, read)).toThrow('SRD hash: assets/bg3');
    expect(() => unpackSheet({ ...info, assets: info.assets.slice(0, -1) }, read)).toThrow('Incomplete SRD package');
    expect(() => unpackSheet({ ...info, assets: [...info.assets, info.assets[0]] }, read)).toThrow('Invalid SRD entry');
  });

  it('держит пределы на число частей и распакованный размер', () => {
    for (const chunks of [0, 129, 1.5, undefined]) expect(() => unpackSheet(...sheet(ok, { chunks }))).toThrow('Invalid SRD archive');
    limits.unpacked = 100;
    expect(() => unpackSheet(...sheet(ok))).toThrow(/larger than 100 bytes/);
  });

  it('требует тот же Core, что у стола', () => {
    const name = '@garizs/dnd-sheet-srd', sha = 'a'.repeat(40), other = 'b'.repeat(40);
    const one = '1.1.0-rework.0123456789ab', two = '1.1.0-rework.ba9876543210';
    expect(() => checkVersions({ name, source: sha, client: sha, core: sha }, sha)).not.toThrow();
    expect(() => checkVersions({ name, source: sha, client: two, core: one }, one)).not.toThrow();
    // A linked sheet is packed before the commit, a released one must name it.
    expect(() => checkVersions({ name, version: two, client: two, core: one }, one)).not.toThrow();
    expect(() => checkVersions({ name, version: '1.0.0', client: sha, core: sha }, sha)).toThrow('Проверьте версии листа, клиента и Core.');
    expect(() => checkVersions({ name, source: sha, client: sha, core: other }, sha)).toThrow(`Разный Core: у стола ${sha}, у листа внутри стола ${other}.`);
    expect(() => checkVersions({ name, source: sha, client: two, core: two }, one)).toThrow('Разный Core');
    expect(() => checkVersions({ name, source: sha, client: two, core: one }, sha)).toThrow('Разный Core');
    for (const broken of [{ name: 'other' }, { source: 'main' }, { client: '1.0.0' }, { core: '^1.1.0' }]) {
      expect(() => checkVersions({ name, source: sha, client: sha, core: sha, ...broken }, sha)).toThrow('Проверьте версии листа, клиента и Core.');
    }
  });
});

it('установленный лист проходит те же проверки, рисунки лежат внутри и помещаются с запасом', () => {
  const { info, files } = sheetFiles();
  // The code knows a drawing by the SHA-256 of its source. Each one must be in the
  // package, so a phone never asks the network for it.
  const code = [...files].filter(([path]) => /^assets\/index-.*\.js$/.test(path)).map(([, bytes]) => bytes.toString()).join('');
  const locked = [...code.matchAll(/\.(webp|png)[\x60'"]?:[\x60'"]([0-9a-f]{64})/g)];
  expect(locked.length).toBeGreaterThan(1500);
  const packed = [...files.keys()].map(path => /^assets\/bg3-p\d+-([0-9a-f]{24}\.(?:webp|png))$/.exec(path)?.[1]);
  expect(locked.map(([, type, hash]) => hash.slice(0, 24) + '.' + type).filter(name => !packed.includes(name))).toEqual([]);
  expect([...files].some(([path, bytes]) => /\.(?:js|css|html)$/.test(path) && bytes.includes('bg3.wiki/w/images'))).toBe(false);
  expect(info.chunks).toBeLessThan(limits.parts / 2);
  expect([...files.values()].reduce((sum, bytes) => sum + bytes.length, 0)).toBeLessThan(limits.unpacked / 2);
});
