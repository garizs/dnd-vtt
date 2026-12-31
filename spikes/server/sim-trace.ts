/** Мерка повтора: тот же кусок на том же коде даёт те же хиты, очередь, кости и журнал. Её проверяет sim-trace.test.ts. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = join(import.meta.dirname, '../..');
/** Сцена и файлы стенда, которые она тянет за собой: руки, мобы, герои, кости. Чужая сцена рядом мерку не портит. */
export function sceneFiles(scene: string, found = new Set<string>()): string[] {
  if (found.has(scene) || !existsSync(scene)) return [];
  found.add(scene);
  for (const [, path] of readFileSync(scene, 'utf8').matchAll(/\b(?:from|import)\s*\(?\s*['"](\.[^'"]+\.ts)['"]/g)) sceneFiles(resolve(dirname(scene), path!), found);
  return [...found].sort();
}
/** Сервер стенд запускает прямо из кода, общая часть у них одна. Проверки игру не меняют. */
const served = (folder: string) => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts')).map(file => join(folder, file));
/** Имя кода, на котором играли. more: сборка экранов с правилами и начало куска, из файла или своё. */
export function codeKey(scene: string, more: readonly string[], folders = ['server', 'shared'].map(name => join(root, 'packages', name, 'src'))): string {
  const hash = createHash('sha1');
  for (const file of [...new Set([...sceneFiles(resolve(scene)), ...folders.flatMap(served)])].sort()) hash.update(file).update('\0').update(readFileSync(file)).update('\0');
  return hash.update(more.join('\0')).digest('hex');
}

/** Чем прогон отличается от мерки. Новая мерка пишется только в первый раз и после правки кода: на том же коде расхождение
 * остаётся расхождением, сколько раз ни играй. */
export function measure(file: string, key: string, now: Record<string, unknown>, differences: (was: unknown, now: unknown) => string[]): { say: string; wrong: string[] } {
  const was = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as { key: string; trace: Record<string, unknown> } : undefined, next = JSON.parse(JSON.stringify(now)) as Record<string, unknown>;
  const apart = was ? differences(was.trace, next) : [];
  if (was?.key === key) return { say: `Повтор: отличий от первого прогона на этом коде ${apart.length}`, wrong: apart.slice(0, 20).map(one => 'Повтор не тот же: ' + one) };
  // Прогон могут оборвать на полуслове, половина мерки не сверится ни с чем.
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + '.новый', JSON.stringify({ key, trace: next }, null, 1));
  renameSync(file + '.новый', file);
  return { say: was ? `Сценарий или код с прошлого раза менялись, отличий от него ${apart.length}. Записана новая мерка` : 'Первый прогон записан: второй сверится с ним сам', wrong: [] };
}
