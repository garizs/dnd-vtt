import { expect, it } from 'vitest';
import { archiveFiles, buildTime, checkPaths } from './build-checks.ts';

it('detects SEA, escaped JSON and browser forms of a private build root without printing it', () => {
  const path = String.raw`C:\Users\Сборщик`;
  const check = checkPaths([path]);
  for (const ref of [path, JSON.stringify(path), path.replaceAll('\\', '/')]) {
    for (const encoding of ['utf8', 'utf16le'] as const) {
      expect(() => check(Buffer.from('blob ' + ref + '/launcher.cjs', encoding))).toThrow('локальный путь');
    }
  }
  expect(() => check(Buffer.from('launcher.cjs'))).not.toThrow();
});

it('makes the runtime independent of traversal order, preserving actual file bytes', () => {
  const files = new Map([['b', Buffer.from('a\r\n')], ['a', Buffer.from([0, 255, 1])]]);
  const archive = archiveFiles(files);
  expect(archiveFiles(new Map([...files].reverse()))).toEqual(archive);
  files.set('a', Buffer.from([0, 254, 1]));
  expect(archiveFiles(files)).not.toEqual(archive);
});

it('allows a repeatable build time in seconds and rejects invalid values', () => {
  expect(buildTime('0')).toBe('1970-01-01T00:00:00.000Z');
  expect(buildTime('1609459200')).toBe('2021-01-01T00:00:00.000Z');
  for (const value of ['', ' ', '1.2', '-1', '1e2', '9'.repeat(32)]) {
    expect(() => buildTime(value)).toThrow('SOURCE_DATE_EPOCH');
  }
});
