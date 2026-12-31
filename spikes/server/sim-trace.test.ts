import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { unlike } from './sim-checks.ts';
import { codeKey, measure, sceneFiles } from './sim-trace.ts';

const folder = mkdtempSync(join(tmpdir(), 'trace-'));
afterAll(() => rmSync(folder, { recursive: true }));

it('С-13. Разошедшийся повтор меркой не становится, сколько раз его ни играй', () => {
  const file = join(folder, 'кусок.след.json'), play = (hits: number, key = 'код') => measure(file, key, { a: { хиты: hits } }, unlike).wrong;
  expect([play(5), play(5)]).toEqual([[], []]);
  expect([play(7), play(7)]).toEqual([['Повтор не тот же: a.хиты: 5 → 7'], ['Повтор не тот же: a.хиты: 5 → 7']]);
  expect(play(5)).toEqual([]);
  // Код поправили: законное изменение не ошибка, дальше сверяются с ним.
  expect([play(7, 'новый код'), play(7, 'новый код'), play(5, 'новый код').length]).toEqual([[], [], 1]);
});

it('С-13. Ключ мерки меняют сервер и файлы стенда, от которых зависит сцена, а чужая сцена и проверки нет', () => {
  const server = join(folder, 'server'), put = (name: string, text: string) => writeFileSync(join(folder, name), text), scene = join(folder, 'сцена.ts');
  mkdirSync(join(server, 'srd'), { recursive: true });
  put('сцена.ts', "import { play } from './руки.ts';\nimport {\n  wolf } from './мобы.ts';");
  put('руки.ts', "import './мобы.ts';\nimport type { View } from '@vtt/shared/table/protocol.ts';");
  put('мобы.ts', 'export const wolf = 11;');
  put('server/стол.ts', 'сервер');
  expect(sceneFiles(scene)).toHaveLength(3);
  let last = codeKey(scene, ['сборка'], [server]);
  const changed = () => { const next = codeKey(scene, ['сборка'], [server]), other = next !== last; last = next; return other; };
  expect(changed()).toBe(false);
  for (const [name, counts] of [['мобы.ts', true], ['руки.ts', true], ['сцена.ts', true], ['server/стол.ts', true], ['server/srd/волк.ts', true], ['server/стол.test.ts', false], ['чужая.ts', false]] as const) {
    put(name, "import './мобы.ts'; // правка");
    expect([name, changed()]).toEqual([name, counts]);
  }
  expect(codeKey(scene, ['другая сборка'], [server])).not.toBe(last);
  // Настоящий кусок знает своих мобов, героев и руки боя.
  const real = sceneFiles(join(import.meta.dirname, 'battle-sim-stand.ts')).join();
  for (const name of ['sim-mobs.ts', 'sim-heroes.ts', 'battle-table.ts', 'sim-steps.ts', 'hero-live.ts', 'catalog.ts']) expect(real).toContain(name);
});
