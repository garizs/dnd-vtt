/** Заданные грани в живых сценах. Подмена бросков только в дочернем процессе игрового стенда.
 *
 *   dice({ 20: [17], 6: [3] })     ближайшие кости каждого вида. Дальше бросает случай: так идут короткие сцены боя
 *   seedDice('К2'), stepDice(…)    куску симуляции заданы все кости. Важным бросок назван, остальные берутся из посева:
 *                                  одинаковый кусок бросает одинаково, а каждый бросок записан со своим именем
 */
import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import { appendFileSync, copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

export type Dice = Record<number, number[]>;
/** Заданная грань: чем бросают, что выпало и у какого броска. Без имени — у ближайшего такой кости. */
export type Given = { d: number; face: number; /** Начало названия броска. */ title?: string; /** Номер фигуры, которая бросает. */ who?: string };
/** Один сделанный бросок. from: грань задана, взята из посева или выпала. */
export type Thrown = { step: string; d: number; face: number; from: 'задана' | 'посев' | 'случай'; title: string; who?: string };
type Table = { given: Given[]; seed?: string; step: string; /** Сколько костей этот шаг уже взял из посева. */ sown: number };
let path: string | undefined;

/** У каждого запуска свой файл рядом с базой. Перезапуск сервера сохраняет очередь. */
export function prepareDice(file: string) {
  path = file;
  rmSync(file + '.log', { force: true });
  write({ given: [], step: '', sown: 0 });
}
/** Стол переехал в другую папку: заданные грани и записанные броски едут с ним. */
export function moveDice(file: string) {
  assert(path, 'Сначала откройте стенд');
  for (const end of ['', '.log']) if (existsSync(path + end)) copyFileSync(path + end, file + end);
  path = file;
}
function table(): Table {
  assert(path, 'Сначала откройте стенд');
  return JSON.parse(readFileSync(path, 'utf8')) as Table;
}
function write(next: Table) {
  assert(path, 'Сначала откройте стенд');
  writeFileSync(path + '.next', JSON.stringify(next));
  renameSync(path + '.next', path);
}
function checked(list: readonly Given[]) {
  for (const { d, face } of list) assert(Number.isSafeInteger(d) && d > 0 && Number.isInteger(face) && face >= 1 && face <= d, `Неверная грань к${d}: ${face}`);
  return [...list];
}
export function dice(next: Dice = {}) {
  write({ ...table(), given: checked(Object.entries(next).flatMap(([d, faces]) => faces.map(face => ({ d: Number(d), face })))) });
}
/** С этой минуты случая за столом нет: всё, чему грань не задана, берётся из посева. */
export const seedDice = (seed: string) => write({ ...table(), seed });
/** Начался шаг: его грани. Возвращает те, что остались от прошлого и никому не понадобились. */
export function stepDice(step: string, given: readonly Given[] = []): Given[] {
  const was = table();
  write({ ...was, step, sown: 0, given: checked(given) });
  return was.given;
}
export function remainingDice(): Dice {
  const left: Dice = {};
  for (const { d, face } of table().given) (left[d] ??= []).push(face);
  return left;
}
export function assertDiceUsed() {
  assert.deepEqual(Object.entries(remainingDice()).filter(([, row]) => row.length), [], 'Остались заданные грани');
}
/** Все броски этого запуска по порядку. */
export function thrownDice(): Thrown[] {
  assert(path);
  return existsSync(path + '.log') ? readFileSync(path + '.log', 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
}
/** Грань посева. Место внутри шага, а не во всём куске: лишний бросок в одном шаге не меняет следующих. */
export const sownFace = (seed: string, step: string, n: number, d: number) =>
  createHash('sha256').update([seed, step, n, d].join('|')).digest().readUInt32BE(0) % d + 1;

/** Одна кость: сперва заданная этому броску, потом посев, потом случай. */
export function throwDie(d: number, { title, who }: { title: string; who?: string }, chance: () => number): number {
  const now = table(), at = now.given.findIndex(one => one.d === d && (one.title === undefined || title.startsWith(one.title)) && (one.who === undefined || one.who === who));
  const face = at >= 0 ? now.given.splice(at, 1)[0]!.face : now.seed !== undefined ? sownFace(now.seed, now.step, ++now.sown, d) : chance();
  if (at >= 0 || now.seed !== undefined) write(now);
  appendFileSync(path + '.log', JSON.stringify({ step: now.step, d, face, from: at >= 0 ? 'задана' : now.seed !== undefined ? 'посев' : 'случай', title, ...(who && { who }) } satisfies Thrown) + '\n');
  return face;
}

export function serveDice(file: string) {
  assert.equal(process.argv[2], '--host');
  path = file;
  // Стол называет бросок прямо перед ним. Безымянными остаются кубики, которые бросили просто так.
  let named: { title: string; who?: string } | undefined;
  subscribe('vtt:throwing', said => {
    const mine = named = said as { title: string; who?: string };
    queueMicrotask(() => { if (named === mine) named = undefined; });
  });
  crypto.randomInt = new Proxy(crypto.randomInt, {
    apply(roll, owner, args) {
      if (args.length !== 2 || args[0] !== 1 || typeof args[1] !== 'number' || args[1] > 101) return Reflect.apply(roll, owner, args);
      return throwDie(args[1] - 1, named ?? { title: /\/rest\.ts/.test(Error().stack ?? '') ? 'Отдых' : 'Кубы стола' }, () => Reflect.apply(roll, owner, args) as number);
    },
  });
  syncBuiltinESMExports();
}
