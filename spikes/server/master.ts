/** Экран мастера в сценарии со своим столом. Рук своих здесь нет: сцены, занавес и бой ведут те же руки, что на живом
 * стенде, prep-hand.ts и hero-live.ts. Отсюда только то, чего сценарию хватает без стенда.
 *
 *   const stand = hands(page, { origin, key });    до первого перехода страницы, иначе не слышно, что прислал стол
 *   await openTv(stand);                           «Показ» → «Открыть ТВ», второе окно
 *   await showScene(stand, 'Двор', файл);          карта из файла, сразу у игроков
 *   await callFight(stand); await beginFight(stand);
 *   await handTurn(stand, 'Мира'); await hurt(stand, 'Мира', 5);
 */
import type { Locator, Page } from 'playwright';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import type { Cell, Token } from '@vtt/shared/table/protocol.ts';
import { find } from './find.ts';
import { callToFight, Ear, until, type Screen, type Stand } from './hero-live.ts';
import { WEB_DIST } from './paths.ts';
import { clickAt, closePrep, leadTo, newScene, toggle, type MapFile } from './prep-hand-live.ts';

const part = (page: Page | Locator, name: string) => page.locator(`[data-part=${name}]`);
const screen = (name: string, page: Page, origin: string): Screen => ({ name, page, ear: new Ear(page, origin, WEB_DIST, []) });
type Hands = Stand & { tv: Screen };

export function hands(page: Page, { origin, key = '', tv }: { origin: string; key?: string; tv?: Page }): Hands {
  // Телефоны и дом у такого сценария свои, руки мастера их не трогают.
  return { origin, key, gm: screen('ГМ', page, origin), tv: tv && screen('ТВ', tv, origin), phones: [], homes: [], errors: [] } as unknown as Hands;
}
/** Адрес ТВ этой кампании. */
export const tvPath = async ({ gm }: Stand) => '/display#' + await until('ключ ТВ', () => gm.ear.view?.displayKey);
/** Окно ТВ так, как его открывает мастер. */
export async function openTv(stand: Hands, size = { width: 1920, height: 1080 }): Promise<Page> {
  const { page } = stand.gm, opened = page.context().waitForEvent('page');
  await part(page, 'show-menu').click();
  await part(page, 'tv-open').click();
  const tv = await opened;
  stand.tv = screen('ТВ', tv, stand.origin);
  await tv.setViewportSize(size);
  await until('ТВ у стола', () => stand.gm.ear.view!.displays);
  await page.keyboard.press('Escape');
  return tv;
}
/** Своя карта на столе у всех. */
export async function showScene(stand: Stand, name: string, map?: MapFile) {
  const id = await newScene(stand, name, map);
  await closePrep(stand);
  await leadTo(stand, name, 'show');
  await until('сцена у игроков', () => (stand.gm.ear.view!.activeId ?? stand.gm.ear.view!.locationId) === id);
  return id;
}

const named = ({ gm }: Stand, name: string): Token => {
  const token = gm.ear.view!.tokens.find(t => t.name === name);
  if (!token) throw Error('На столе нет фигуры «' + name + '»');
  return token;
};
/** Выбрать фигуру на карте мастера: у неё открываются быстрые правки. */
export async function chooseFigure(stand: Stand, name: string): Promise<Locator> {
  const { page } = stand.gm, table = find(page, 'next-gm'), { id, x, y } = named(stand, name), quick = part(page, 'quick');
  // Стол сообщает клетку раньше, чем экран её нарисует: щёлкать рано, пока фигура не там.
  await table.locator(`[data-token="${id}"][data-at="${x}:${y}"]`).first().waitFor({ state: 'attached' });
  if (!await table.locator(`[data-token="${id}"][data-selected]`).count()) await clickAt(stand.gm, table, { x, y });
  await quick.waitFor();
  return quick;
}
/** «Добавить моба» на карту, которая сейчас у игроков, посреди боя тоже. Возвращает его номер. */
export async function addMob(stand: Stand, mob: string, at: Cell, { hidden = false } = {}): Promise<string> {
  const { page, ear } = stand.gm, add = part(page, 'add-mob'), list = part(page, 'add-list'), known = new Set(ear.view!.tokens.map(t => t.id));
  await add.click();
  await toggle(list, 'add-hidden', hidden);
  await list.locator('input').first().fill(monsterDetails(mob)?.mob.name ?? mob);
  await list.locator(`[data-id=${JSON.stringify(mob)}]`).waitFor();
  await list.locator('input').first().press('Enter');
  await add.and(page.locator('[aria-pressed=true]')).waitFor();
  await clickAt(stand.gm, find(page, 'next-gm'), at);
  const { id } = await until('моб на столе', () => ear.view!.tokens.find(t => !known.has(t.id)));
  await add.and(page.locator('[aria-pressed=false]')).waitFor();
  return id;
}
/** «Дать ход» выбранной фигуре. Нет боя — мастер сперва начинает его, не дожидаясь бросков. */
export async function handTurn(stand: Stand, name: string) {
  if (!stand.gm.ear.view!.initiative) { await callFight(stand); await beginFight(stand); }
  const { page, ear } = stand.gm, { id } = named(stand, name);
  await part(await chooseFigure(stand, name), 'pass-turn').click();
  await until('ход у ' + name, () => ear.view!.turn === id);
  await page.keyboard.press('Escape');
}
/** Урон или лечение быстрой правкой: число и Enter. */
export async function hurt(stand: Stand, name: string, amount: number, kind: 'damage' | 'heal' = 'damage') {
  const { page } = stand.gm, before = named(stand, name).healthRevision ?? 0;
  await chooseFigure(stand, name);
  await page.keyboard.type(String(amount));
  await page.keyboard.press(kind === 'heal' ? 'Shift+Enter' : 'Enter');
  await until('хиты у ' + name, () => (named(stand, name).healthRevision ?? 0) !== before);
  await page.keyboard.press('Escape');
}
/** «Стол» → «Кампании и архив». */
export async function openCampaigns({ gm: { page } }: Stand) {
  await part(page, 'table-menu').click();
  await part(page, 'table-campaigns').click();
  await find(page, 'campaign-create').waitFor();
}
/** QR и код на ТВ: показать или убрать. Вход от них не зависит. */
export async function showCode(stand: Stand, on: boolean) {
  const { page, ear } = stand.gm;
  if (!!ear.view!.qr === on) return;
  await find(page, 'invite-open').click();
  await find(page, 'invite-toggle').click();
  await until(on ? 'QR на ТВ' : 'QR убран', () => !!ear.view!.qr === on);
  await page.keyboard.press('Escape');
  await find(page, 'lobby').waitFor({ state: 'detached' });
}
/** «Начать бой» на сцене, которая уже у игроков: они бросают сами. */
export const callFight = (stand: Stand) => callToFight(stand, stand.gm.ear.view!.locationName!);
/** «Начать бой». Кто не успел бросить, за того бросит стол: кнопка об этом переспрашивает. */
export async function beginFight({ gm }: Stand) {
  const start = part(gm.page, 'muster').locator('[data-part=start]');
  await start.click();
  // Второе нажатие раньше четверти секунды кнопка считает случайным двойным щелчком.
  await gm.page.waitForTimeout(350);
  if (await start.isVisible()) await start.click({ timeout: 1500 }).catch(() => {});
  await until('бой начался', () => gm.ear.view!.initiative);
}
/** Мастер передаёт ход дальше: моба кнопкой, героя «Пропустить», которое переспрашивает. */
export async function passTurn({ gm: { page, ear } }: Stand) {
  const { turn, initiative } = ear.view!, before = initiative!.revision, moved = () => ear.view!.initiative!.revision !== before;
  const bench = part(page, 'bench'), skip = part(bench, 'skip');
  // Стол сообщает новый ход раньше, чем экран его нарисует: на прежней панели ещё кнопка прошлого. Изгнанного на поле нет, он только в очереди.
  await turnAt(page, turn!).or(part(page, 'queue').locator(`[data-id="${turn}"][data-now]`)).first().waitFor({ state: 'attached' });
  if (await skip.isVisible()) {
    await skip.click();
    await page.waitForTimeout(350);
    // Ход мог перейти и сам. Кнопка следующего ещё не переспрашивает, лишнего хода это нажатие не передаст.
    if (!moved()) await skip.and(page.locator('[data-sure]')).click({ timeout: 3000 }).catch(() => {});
  } else await part(bench, 'next').click();
  await until('ход дальше', moved);
}
/** Ячейки героя, сколько осталось из скольких, как их видит мастер. */
export function slotsLeft(stand: Stand, name: string): string {
  const levels = named(stand, name).slots?.levels ?? [], sum = (key: 'current' | 'max') => levels.reduce((all, one) => all + one[key], 0);
  return sum('current') + '/' + sum('max');
}

/** Фигура, чей сейчас ход: на поле мастера, ТВ и телефона. */
export const turnAt = (page: Page, id: string) => page.locator(`[data-token="${id}"][data-active]`);
