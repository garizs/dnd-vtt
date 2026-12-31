import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

// The components belong to the web client, the packed sheet to the root of the table.
const root = resolve(import.meta.dirname, '../../..');
const fromWeb = createRequire(join(root, 'packages/web/package.json'));
const fromRoot = createRequire(join(root, 'package.json'));
const read = path => JSON.parse(readFileSync(path, 'utf8'));

const uiPackage = fromWeb.resolve('@garizs/dnd-ui/package.json');
const ui = read(uiPackage), sheet = read(fromRoot.resolve('@garizs/dnd-sheet-srd/package.json'));
const lock = Object.entries(read(fromWeb.resolve('@garizs/dnd-ui/registry/bg3-lock.json')));
// The package exports its code only for import, and require.resolve does not see it.
const { packedName } = await import(pathToFileURL(join(dirname(uiPackage), 'dist/drawings.js')).href);

describe('рисунки компонентов в листе внутри стола', () => {
  const expected = new Set(lock.map(([file, hash]) => 'assets/' + packedName(file, hash)));
  const packed = new Set(sheet.assets.map(({ path }) => path).filter(path => path.startsWith('assets/bg3-')));

  it('каждый рисунок реестра лежит в листе', () => {
    expect(lock.length).toBeGreaterThan(1500);
    expect([...expected].filter(path => !packed.has(path))).toEqual([]);
  });

  it('в листе нет рисунков, которых нет в реестре', () => {
    expect([...packed].filter(path => !expected.has(path))).toEqual([]);
  });

  it('компоненты и лист собраны с одним Core', () => {
    expect(ui.core).toBeTruthy();
    expect(sheet.core).toBe(ui.core);
  });
});
