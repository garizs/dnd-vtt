/** Остальные движения мастера в «Подготовке»: то, что вокруг сцены и моба. Мышь и клавиши, как в prep-hand.ts.
 *
 *   seeBook                                карточка бестиария
 *   openMob, undoMob, tryMob               свой моб с полки, отмена его правок, «Испытать»
 *   copyMob, dropMob, saveMobs, loadMobs   дублировать, удалить, «Всех в файл», «Из файла»
 *   copyScene, dropScene, bringSceneBack   список сцен
 *   fitGrid, lineGrid, mark, difficulty    сетка рамкой и числом, метка, «Сложность»
 *   showTv, keepBeside                     окно ТВ из «Показа», вторая папка сохранений
 */
import { mkdir } from 'node:fs/promises';
import type { FrameLocator, Locator, Page } from 'playwright';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { figure, find } from './find.ts';
import { shot, until, type Stand } from './hero-live.ts';
import { clickAt, editor, id, kept, mobKept, number, openPrep, part, press, sceneCard, sheetOf, take } from './prep-hand.ts';

// ── Мобы ──

/** Найти в бестиарии и открыть карточку. Возвращает всё, что на ней написано. */
export async function seeBook(stand: Stand, kind: string): Promise<string> {
  const { page } = stand.gm, name = monsterDetails(kind)!.mob.name;
  await openPrep(stand, 'bestiary');
  await find(page, 'prep-search').fill(name);
  await id(find(page, 'prep-screen'), kind).first().getByRole('button').first().click();
  const card = find(page, 'prep-card');
  await card.filter({ hasText: name }).waitFor();
  return card.innerText();
}
const tile = ({ gm: { page } }: Stand, name: string) => find(page, 'prep-mob').filter({ hasText: name });
/** Выбрать своего моба на полке: справа его карточка и дела. */
async function chosen(stand: Stand, name: string) {
  const { page } = stand.gm;
  await openPrep(stand, 'mobs');
  await tile(stand, name).first().waitFor();
  await tile(stand, name).first().getByRole('button').first().click();
  const side = find(page, 'prep-card');
  await side.filter({ hasText: name }).waitFor();
  return side;
}
export async function openMob(stand: Stand, name: string) {
  await part(await chosen(stand, name), 'edit').click();
  await sheetOf(stand).waitFor();
  await part(sheetOf(stand), 'name').first().waitFor();
}
/** Ctrl+Z в открытом мобе столько раз. */
export async function undoMob(stand: Stand, times: number) {
  const box = sheetOf(stand), back = part(box, 'undo').first();
  // В поле с буквами те же клавиши отменяют буквы.
  await box.locator('header').first().click({ position: { x: 400, y: 8 } });
  for (let n = 0; n < times; n++) {
    if (await back.isDisabled()) throw Error(`Отменять у моба больше нечего, отменено ${n} из ${times}`);
    await stand.gm.page.keyboard.press('Control+z');
  }
  await mobKept(stand);
}
/** Опасность на карточке: 1/2, 4, 7. Свою стол пишет со знаком «примерно». */
export const dangerIn = (words: string) => { const found = /опасность\s*≈?\s*(\d+)(?:\/(\d+))?/i.exec(words); return found ? Number(found[1]) / Number(found[2] ?? 1) : undefined; };
/** «Испытать» открытого моба и вернуться «К мобу». act действует внутри пробного стола. */
export async function tryMob(stand: Stand, act: (table: FrameLocator, page: Page) => Promise<void>) {
  const { page } = stand.gm, trial = find(page, 'prep-trial'), table = trial.frameLocator('iframe');
  await find(page, 'prep-try').first().click();
  await find(table, 'next-field').locator('[data-token]').first().waitFor();
  // Не вышло в пробе — из неё всё равно выходят: за её окном иначе не сделать ни одного следующего шага.
  try { await act(table, page); } catch (error) { await shot(stand, stand.gm, 'не вышло в пробе').catch(() => {}); throw error; } finally {
    await part(trial, 'back').first().click();
    await trial.waitFor({ state: 'detached' });
  }
}
/** В пробе стоят на расстоянии одного хода. Мастер тянет фигуру того, чей ход, вплотную к другой. */
async function closeUp(table: FrameLocator, page: Page) {
  const field = find(table, 'next-field'), me = figure(field, { turn: true }).first(), foe = figure(field, { turn: false }).first();
  const at = async (one: Locator) => { const box = (await one.boundingBox())!, [x, y] = (await one.getAttribute('data-at'))!.split(':').map(Number); return { x: x!, y: y!, left: box.x + box.width / 2, top: box.y + box.height / 2 }; };
  const [a, b] = [await at(me), await at(foe)], cell = (b.left - a.left) / (b.x - a.x), to = a.left + (b.x - a.x - Math.sign(b.x - a.x)) * cell;
  await page.mouse.move(a.left, a.top);
  await page.mouse.down();
  for (let i = 1; i <= 4; i++) await page.mouse.move(a.left + (to - a.left) * i / 4, a.top + (b.top - a.top) * i / 4);
  await page.mouse.up();
  await until('моб подошёл', async () => Math.abs((await at(me)).x - b.x) === 1);
}
/** Подойти и ударить в пробе: действие на панели мастера, цель на карте. Возвращает последнюю запись журнала пробы, пусто значит ничего не случилось. */
export async function strikeInTrial(table: FrameLocator, page: Page, use: string): Promise<string> {
  await closeUp(table, page);
  const last = table.locator('[data-part=last]').first(), words = async () => (await last.getAttribute('aria-label', { timeout: 1000 }).catch(() => '') ?? '').trim(), was = await words();
  await table.locator('[data-part=bench]').getByRole('button', { name: new RegExp('^' + use) }).first().click();
  // Ходит сам моб, бьют того, чей ход ещё впереди.
  await figure(find(table, 'next-field'), { turn: false }).first().click();
  // Ясный удар уходит столу прямо со щелчка по цели. «Применить» жмут, только когда стол ждёт именно её.
  const answer = (wait: number) => until('проба ответила на удар', async () => { const said = await words(); return said !== was && said.includes(use) && said; }, wait).catch(() => ''), soon = await answer(1500);
  if (soon) return soon;
  const apply = table.locator('[data-part=sight-tools]').getByRole('button', { name: 'Применить' });
  if (await apply.isVisible()) await apply.click({ timeout: 2000 }).catch(async () => { throw Error('В пробе «Применить» не нажимается: ' + (await table.locator('[data-part=bench]').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)); });
  return answer(8000);
}
export async function copyMob(stand: Stand, name: string) {
  const was = await shelf(stand);
  await part(await chosen(stand, name), 'copy').click();
  await sheetOf(stand).waitFor();
  await mobKept(stand);
  const now = await shelf(stand);
  return now.find(one => !was.includes(one))!;
}
/** Удалить с полки. Возвращает, что спросили перед этим. */
export async function dropMob(stand: Stand, name: string): Promise<string> {
  const { page } = stand.gm, before = (await shelf(stand)).length, side = await chosen(stand, name), sure = find(page, 'prep-mob-sure');
  await part(side, 'delete').first().click();
  await sure.waitFor();
  const yes = part(sure, 'delete');
  await until('стол посмотрел, где он стоит', () => yes.isEnabled());
  const asked = await sure.locator('> span').first().innerText();
  await yes.click();
  await until('моба больше нет', async () => await find(page, 'prep-mob').count() === before - 1);
  return asked;
}
/** Имена всех мобов на полке. */
export async function shelf(stand: Stand): Promise<string[]> {
  const { page } = stand.gm;
  await openPrep(stand, 'mobs');
  await find(page, 'prep-new-mob').waitFor();
  await until('полка открылась', async () => await find(page, 'prep-mob').count() || await part(page, 'book').count());
  return find(page, 'prep-mob').locator('[aria-pressed]').evaluateAll(list => list.map(el => el.getAttribute('data-hint') ?? ''));
}
export async function saveMobs(stand: Stand, path: string) {
  const { page } = stand.gm;
  await openPrep(stand, 'mobs');
  const [file] = await Promise.all([page.waitForEvent('download'), part(page, 'save-all').click()]);
  await file.saveAs(path);
}
export async function loadMobs(stand: Stand, path: string) {
  const { page } = stand.gm;
  await openPrep(stand, 'mobs');
  await find(page, 'prep-mob-file').setInputFiles(path);
  // Пока мобы едут, на том же месте написано «Загружаем мобов…».
  await part(page, 'file-done').filter({ hasNotText: '…' }).waitFor();
}
/** Все числа и слова открытой карточки моба: по ним видно, что вернулся тот же. */
export const mobWords = async (stand: Stand, name: string) => (await chosen(stand, name)).innerText();

// ── Список сцен ──

const names = ({ gm }: Stand) => gm.ear.view!.locations?.map(({ name }) => name) ?? [];
/** Копия встаёт в список под своим именем, оно и возвращается. */
export async function copyScene(stand: Stand, name: string): Promise<string> {
  await openPrep(stand);
  const was = names(stand);
  await part(sceneCard(stand, name), 'copy').click();
  return until('копия сцены', () => names(stand).find((one, i, all) => all.length > was.length && !was.includes(one)));
}
export async function dropScene(stand: Stand, name: string) {
  const { page } = stand.gm;
  await openPrep(stand);
  const card = sceneCard(stand, name), button = part(card, 'delete');
  // Первый щелчок спрашивает. Второй сразу за ним стол считает случайным.
  await button.click();
  await part(card, 'delete').and(page.locator('[data-sure]')).waitFor();
  await page.waitForTimeout(500);
  await button.click();
  await until('сцена удалена', () => !names(stand).includes(name));
}
export async function bringSceneBack(stand: Stand, name: string) {
  await part(find(stand.gm.page, 'prep-gone'), 'return').click();
  await until('сцена вернулась', () => names(stand).includes(name));
}

// ── Инструменты сцены ──

const cells = ({ gm }: Stand) => { const { cols, rows } = gm.ear.view!.grid ?? (() => { throw Error('Сетки нет, открыта сцена «' + gm.ear.view!.locationName + '», стол сказал ' + gm.ear.said); })(); return cols + '×' + rows; };
async function grid(stand: Stand) {
  await take(stand, 'grid');
  const panel = editor(stand).locator('[data-part=grid]').first().locator('xpath=ancestor-or-self::aside').first();
  await part(editor(stand), 'cell').waitFor();
  return panel;
}
async function applied(stand: Stand) {
  const { page } = stand.gm, was = JSON.stringify(stand.gm.ear.view!.grid), yes = page.getByRole('button', { name: /^(Сменить масштаб|Отрезать лишнее)$/ });
  await part(editor(stand), 'grid-apply').click();
  await kept(stand, 'сетка легла', async view => {
    // Карта меняет масштаб или край: мастера спрашивают о том, что не поместится.
    if (await yes.isVisible()) await yes.click();
    return JSON.stringify(view.grid) !== was;
  });
  return cells(stand);
}
/** Рамка 3 × 3 по рисунку: углом тянется до нужной клетки, потом встаёт на место. */
export async function fitGrid(stand: Stand, by: { x: number; y: number }) {
  await grid(stand);
  const fit = part(editor(stand), 'fit');
  await press(fit);
  const { page } = stand.gm, corner = part(part(editor(stand), 'frame'), 'size'), box = (await corner.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by.x / 2, y + by.y / 2);
  await page.mouse.move(x + by.x, y + by.y);
  await page.mouse.up();
  return applied(stand);
}
/** Клетка числом, пикселей рисунка. */
export async function lineGrid(stand: Stand, cell: number) {
  await grid(stand);
  await number(editor(stand), 'cell', cell);
  return applied(stand);
}
/** Сколько футов в клетке рисунка: 5, 10, 15 или 20. */
export async function gridFeet(stand: Stand, feet: number) {
  await grid(stand);
  await part(editor(stand), 'feet-options').getByRole('button', { name: String(feet), exact: true }).click();
  return applied(stand);
}
/** Метка мастера: ловушка, тайник, дверь, выход, заметка. */
export async function mark(stand: Stand, at: Cell, kind: 'trap' | 'cache' | 'door' | 'exit' | 'note', label: string) {
  const { gm } = stand, was = JSON.stringify(gm.ear.view!.marks);
  await take(stand, 'marks');
  const panel = part(editor(stand), 'marks').last();
  await press(id(panel, kind));
  await clickAt(gm, editor(stand), at);
  await part(panel, 'label').fill(label);
  await part(panel, 'label').press('Enter');
  await kept(stand, 'метка: ' + label, view => { const now = JSON.stringify(view.marks); return now !== was && now?.includes(label); });
}
/** «Сложность» для своей группы. Возвращает слова панели: по ним видно волну отдельно и союзников. */
export async function difficulty(stand: Stand, heroes: number, level: number): Promise<string> {
  const { page } = stand.gm, panel = page.locator('[role=dialog][data-part=difficulty], [data-part=difficulty]').first();
  await find(page, 'prep-difficulty').click();
  await panel.waitFor();
  const group = part(panel, 'group'), own = group.getByRole('button', { name: 'Своя группа' });
  if (await own.isVisible()) await own.click();
  await number(group, 'heroes', heroes);
  await number(group, 'level', level);
  const words = await panel.innerText();
  await page.keyboard.press('Escape');
  return words;
}

// ── Стол ──

/** «Показ» → «Открыть ТВ»: настоящее новое окно, такое же, как перенесут на телевизор. Возвращает, что на нём написано. */
export async function showTv({ gm: { page } }: Stand): Promise<string> {
  await part(page, 'show-menu').click();
  const [window] = await Promise.all([page.waitForEvent('popup'), part(page, 'tv-open').click()]);
  const words = await until('окно ТВ открылось', async () => (await window.locator('body').innerText()).trim());
  await window.close();
  await page.keyboard.press('Escape');
  return words;
}
/** Вторая папка сохранений. */
export async function keepBeside({ gm: { page } }: Stand, folder: string) {
  await mkdir(folder, { recursive: true });
  await find(page, 'saves-open').first().click();
  const window = find(page, 'saves-window'), field = find(window, 'saves-second');
  await window.waitFor();
  if (!await field.isVisible()) await window.locator('summary').filter({ hasText: 'Где хранятся' }).click();
  await field.fill(folder);
  await field.press('Enter');
  await window.getByRole('button', { name: 'Не хранить во второй папке' }).waitFor();
  await page.keyboard.press('Escape');
  await window.waitFor({ state: 'detached' });
}
