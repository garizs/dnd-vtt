// Run after package.mjs, night.mjs (... <captures>/party --heroes), terrain-showcase
// and showcase.mjs. Only ship explicitly listed files from a tested build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { checkPaths } from '../../packages/desktop/src/build-checks.ts';

const here = import.meta.dirname;
const { zipSync, unzipSync } = createRequire(resolve(here, '../../packages/server/package.json'))('fflate');
assert(process.argv.length === 5, 'node tools/windows/gm-kit.mjs <windows> <captures> <output>');
const [win, shots, out] = process.argv.slice(2).map(path => resolve(path));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (root, name) => {
  const path = join(root, name);
  assert(lstatSync(path).isFile(), name);
  return readFileSync(path);
};
const exe = 'DndVtt-win-x64.exe';
const files = Object.fromEntries([exe, exe + '.sha256', 'Запуск.txt', 'Показ.html'].map(name => [name, read(win, name)]));
const sha = digest(files[exe]);
const code = sha.slice(0, 12);
assert.equal(files[exe + '.sha256'].toString().trim(), sha + '  ' + exe);
assert.equal(files['Запуск.txt'].toString().replace(/^\uFEFF/, '').replaceAll('\r\n','\n'),
  read(here, 'Запуск.txt').toString().replaceAll('\r\n','\n'));
const game = JSON.parse(read(shots, 'party/night.json'));
assert(game.passed && game.exe === sha && !game.issues.length);
const terrain = JSON.parse(read(shots, 'terrain/clearing.json'));
// Числа руководство берёт с самой поляны. Его слова верны, пока обхода на один ход не хватает, а лестницы хватает.
const way = name => terrain.summary.find(row => row.name === name).cost, turn = 30;
assert(way('route') > turn && way('stairs') <= turn, 'Поляна не показывает, зачем лестница');
files['Дорога в Фандалин.zip'] = read(shots, 'terrain/clearing.zip');
const ids = new Set();
for (const [name, spell] of Object.entries({ Мира: 'fireball', Ивар: 'magic-missile', Норин: 'healing-word', Лира: 'shatter' })) {
  const data = read(shots, 'party/heroes/' + name + '.dnd.json');
  const hero = JSON.parse(data);
  const { classes, notes, spells } = hero.character;
  assert(hero.kind === 'dnd-hero' && classes.reduce((sum, c) => sum + c.level, 0) === 5 && hero.character.name === name);
  assert(!notes && spells.some(s => s.id === spell));
  assert(hero.file && !ids.has(hero.file));
  ids.add(hero.file);
  files['Герои/' + name + '.dnd.json'] = data;
}
const template = read(here, 'gm-guide.html').toString().replaceAll('{{BUILD}}', code).replaceAll('{{ROUTE}}', way('route')).replaceAll('{{STAIRS}}', way('stairs'));
const guide = template.replace(/data-shot="([\w/-]+\.(jpg|png))"/g, (attr, path, ext) => {
  const bytes = read(shots, path);
  if (ext === 'png' && path.startsWith('party/09-')) assert(bytes.readUInt32BE(16) > bytes.readUInt32BE(20));
  return attr + ' data-image="data:image/' + (ext === 'jpg' ? 'jpeg' : 'png') + ';base64,' + bytes.toString('base64') + '"';
});
assert(guide.includes('data-image=') && !guide.includes('{{'));
files['Руководство ГМа.html'] = Buffer.from(guide);
const plain = lines => Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n');
files['00 Начать здесь.txt'] = plain([
  'Стол ГМа  ·  Windows x64  ·  ' + code, '',
  '1. Полностью распакуйте внешний архив. Учебную кампанию внутри оставьте в ZIP.',
  '2. Откройте «Руководство ГМа.html» в браузере. Начните с раздела «Быстрый старт».',
  '3. Запустите DndVtt-win-x64.exe на ПК мастера. Окно сервера оставьте открытым.',
  '4. Вверху слева нажмите «Стол» → «Кампании и архив» → «Импорт ZIP», выберите Дорога в Фандалин.zip.',
  '5. Дайте каждому игроку один разный файл из папки «Герои». Нажмите «Игроки» → «Показать QR на ТВ».',
  '6. На телефоне откройте игровой QR, выберите файл, укажите ник и нажмите «Войти».',
  '7. Поверните телефон горизонтально. Игрок уже за столом, карта занимает весь экран.', '',
  'Закройте программу, когда закончили: в консоли нажмите Ctrl+C. Игра продолжится с того же места.',
  'Список сохранений открывает отметка «Сохранено» слева вверху. Там же выбирается вторая папка для копий.',
  'Раздел «Отзыв мастера» в руководстве создаёт текстовый файл. Передайте его автору сборки.', '',
  '«Показ.html» содержит примеры из партии. Для просмотра можно обойтись без EXE.',
  '«Запуск.txt» описывает настройку соединения, сохранения и перенос на другой компьютер.',
  'Комплект предназначен для доверенной локальной сети. EXE без цифровой подписи.',
  'Адрес окна мастера и архивы ваших кампаний храните у себя.',
]);
files['Отзыв.txt'] = plain([
  'Стол ГМа  ·  Windows x64  ·  ' + code, '',
  'Дата, число игроков и длительность игры', '', 'Роль, устройство, ОС, браузер', '',
  'Этап игры и последовательность действий', '', 'Ожидаемый результат', '', 'Фактический результат', '',
  'Как часто повторялось и насколько помешало игре', '', 'Что помогло продолжить', '',
  'Что понравилось и что исправить первым', '',
  'Не присылайте QR, коды, адреса, ключи, личные данные и файлы кампании или героев.',
]);
const check = checkPaths([homedir(), here, win, shots]);
for (const bytes of Object.values(files)) check(bytes);
const zip = zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
const extracted = unzipSync(zip);
assert.deepEqual(Object.keys(extracted).sort(), Object.keys(files).sort());
for (const [name, bytes] of Object.entries(extracted)) assert.equal(digest(bytes), digest(files[name]), name);
const archive = 'DndVtt-GM-win-x64-' + code + '.zip';
mkdirSync(out, { recursive: true });
writeFileSync(join(out, archive), zip, { flag: 'wx' });
writeFileSync(join(out, archive + '.sha256'), digest(zip) + '  ' + archive + '\n', { flag: 'wx' });
console.log(JSON.stringify({ archive, bytes: zip.length, sha256: digest(zip), count: Object.keys(files).length }));
