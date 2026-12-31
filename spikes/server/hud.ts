import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import type { Locator, Page } from 'playwright';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { find } from './find.ts';
import { heroBadge, openTable, sheetId, sheetTab, sheetTabs, uprightHint, type Tab } from './sheet-page.ts';

/** The one screen of a fight, and of the calm while the hero stands on the map. */
export const battle = (page: Page) => page.getByTestId(testId('next-phone'));

/** The hero of this phone is at the table: the map or the marks of the sheet. An upright phone hides the map. */
export const atTable = (page: Page) => battle(page).or(page.getByTestId(sheetId('hero-marks'))).first().waitFor({ state: 'attached' });

/** The field itself, from the first cell to the last. */
export const battleField = (page: Page) => page.locator('[data-part=cells]');

/** The table takes such a button away by itself, even between the look and the finger. What is waited for after it is the proof. */
async function tapIfThere(button: Locator) {
  if (await button.isVisible()) await button.tap({ timeout: 3000 }).catch(() => {});
}

/** From the sheet to the map or back, by the same touches as a player's. No DOM or state shortcuts. */
export async function hud(page: Page, where: 'map' | 'sheet') {
  const tabs = sheetTabs(page), field = battle(page), turn = uprightHint(page).getByRole('button', { name: 'Открыть лист' });
  await field.or(tabs).or(turn).filter({ visible: true }).first().waitFor();
  if (where === 'map') {
    await tapIfThere(sheetTab(page, 'Бой'));
    const marks = page.locator('[data-part=to-battle]');
    await field.or(marks).first().waitFor();
    await tapIfThere(marks);
    return field.waitFor({ state: 'attached' });
  }
  if (await tabs.isVisible()) return;
  if (await turn.isVisible()) await turn.tap();
  else await heroBadge(field).tap();
  const enter = page.getByRole('dialog').getByRole('button', { name: /^(?:Открыть лист|Хиты и отметки)$/ });
  await tabs.or(enter).filter({ visible: true }).first().waitFor();
  if (!await tabs.isVisible()) await enter.tap();
  await tabs.waitFor();
}

/** A tile of the battle screen, whatever page of the panel it is on. Between fights the panel is behind «Действия». */
export async function battleTile(page: Page, name: string | RegExp) {
  await hud(page, 'map');
  const field = battle(page), tile = field.getByRole('button', { name }).first(), pages = field.getByRole('navigation').locator('[data-key]');
  const calm = field.getByRole('button', { name: 'Действия', exact: true });
  await tapIfThere(calm);
  for (let i = 0; !await tile.isVisible() && i < await pages.count(); i++) {
    await pages.nth(i).tap();
    await page.waitForTimeout(300);
  }
  await tile.waitFor();
  return tile;
}
/** The big button: what is chosen happens. */
export const doIt = (page: Page) => battle(page).locator('[data-main]').tap();
/** The hits by the portrait of the hero. */
export const battleHitPoints = (page: Page, value: number) => heroBadge(battle(page)).and(page.getByRole('button', { name: new RegExp(', ' + value + ' из \\d+ хитов') }));
/** It is the turn of the hero of this phone. */
export const myTurn = (page: Page) => battle(page).getByRole('button', { name: 'Конец хода', exact: true });
/** The movement on the screen of the fight. Only what is left is written there. */
export const feetLeft = (page: Page, feet: number) => battle(page).getByRole('img', { name: `Осталось ${feet} футов движения`, exact: true }).waitFor();
/** A tile of a hero without a sheet by what it spends: the table knows no more of him. */
export const guestTile = (page: Page, key: 'action' | 'bonus' | 'reaction' | 'dash' | 'disengage' | 'prone' | 'stand' | 'ready' | 'release' | 'interact') =>
  battle(page).locator(`[data-part=act][data-key=${key}]`);
/** What has no room in the arc is behind «ещё». */
async function leafTo(page: Page, key: Parameters<typeof guestTile>[1]) {
  const tile = guestTile(page, key), more = battle(page).locator('[data-more]');
  await myTurn(page).waitFor();
  for (let i = 0; i < 4 && !await tile.isVisible() && await more.isVisible(); i++) {
    await more.tap();
    await page.waitForTimeout(260);
  }
}
/** The tile and then the big button, which asks before anything is spent. */
export async function guestAct(page: Page, key: Parameters<typeof guestTile>[1]) {
  await leafTo(page, key);
  await guestTile(page, key).tap();
  await battle(page).locator('[data-yes]').tap();
}
/** A spent tile stays in its place and says why it cannot be taken. */
export async function guestSpent(page: Page, key: Parameters<typeof guestTile>[1], spent: boolean) {
  await leafTo(page, key);
  await guestTile(page, key).and(page.locator(spent ? '[aria-disabled=true]' : ':not([aria-disabled=true])')).waitFor();
}
/** A page of the sheet, also in the middle of a fight. */
export async function openPage(page: Page, tab: Tab) {
  await hud(page, 'sheet');
  await sheetTab(page, tab).tap();
}
/** «Стол» in the menu of the sheet: the address, the nickname and the way out. */
export async function openSession(page: Page) {
  await hud(page, 'sheet');
  await openTable(page);
}
/** A spell in aim, from the page of the circle it is paid with. */
export async function takeSpell(page: Page, circle: number, name: string) {
  await hud(page, 'map');
  await pick(page, String(circle), name);
  await no(page).waitFor();
}
/** Whoever is under the aim now, by the name on the map. */
export const aimedAt = (page: Page, name: string) => battle(page).locator('[data-token][data-mark=target]').filter({ has: page.locator('[aria-label^="' + name + '"]') });
/** A mark on the card of the hero: what the turn has gone for besides the tiles. */
export async function heroMark(page: Page, key: 'interact' | 'bonus' | 'reaction' | 'rage' | 'inspiration') {
  await hud(page, 'map');
  await heroBadge(battle(page)).tap();
  return page.getByRole('dialog').locator('[data-part=mark-' + key + ']');
}
/** A finger in the middle of the cell. The world of the field is its only child without a mark of its own and knows how many cells it has. */
export async function tapField(page: Page, { x, y }: Cell, size?: { cols: number; rows: number }) {
  await hud(page, 'map');
  await tapPoint(page, { x: x + .5, y: y + .5 }, size);
}
/** A finger in a point of the map, counted in cells: this is how the middle of an area is put. The map is open already. */
export async function tapPoint(page: Page, { x, y }: Cell, size?: { cols: number; rows: number }) {
  const world = page.getByTestId(testId('next-field')).locator('> div').first(), box = (await world.boundingBox())!, view = page.viewportSize()!;
  const { cols, rows } = size ?? await world.evaluate(node => {
    const style = node.ownerDocument.defaultView!.getComputedStyle(node.firstElementChild!), count = (name: string) => Number(style.getPropertyValue(name));
    return { cols: count('--cols'), rows: count('--rows') };
  });
  const at = { x: box.x + x * box.width / cols, y: box.y + y * box.height / rows };
  if (!(at.x > 0 && at.y > 0 && at.x < view.width && at.y < view.height)) throw Error(`Точка ${x}:${y} не на экране`);
  await page.touchscreen.tap(at.x, at.y);
}
/** What the big button of a question or of the down screen says now. */
export const bigButton = (page: Page, name: string | RegExp) => battle(page).locator('[data-main]').and(battle(page).getByRole('button', { name }));
/** The phone hears the table: nothing says that the line is lost. */
export const inTouch = (page: Page) => battle(page).and(page.locator(':not([data-offline])')).waitFor({ state: 'attached' });
/** The hero throws the initiative on the screen of the fight. The total as the phone shows it. */
export async function rollInitiative(page: Page): Promise<number> {
  await bigButton(page, 'Бросить инициативу').tap();
  const total = battle(page).locator('[data-part=initiative] h2').filter({ hasText: /\d$/ });
  return Number((await total.innerText()).match(/\d+$/)![0]);
}
/** What acts on the hero, line by line: opened from the pile of icons and put away again. */
export async function onHero(page: Page): Promise<string[]> {
  await hud(page, 'map');
  const pile = battle(page).getByTestId(testId('own-effects'));
  if (!await pile.isVisible()) return [];
  await pile.tap();
  const card = page.getByRole('dialog');
  await card.locator('[data-effect-key]').first().waitFor();
  const lines = await card.locator('[data-effect-key]').allInnerTexts();
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  return lines.map(line => line.replace(/\s+/g, ' '));
}
/** A finger is held on an empty cell and, with a second cell, led on to it: the field shows the cell or measures the way. */
export async function holdField(page: Page, from: Cell, { cols, rows }: { cols: number; rows: number }, to?: Cell, held?: () => Promise<unknown>) {
  await hud(page, 'map');
  const box = (await page.getByTestId(testId('next-field')).locator('> div').first().boundingBox())!, cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Cell) => cdp.send('Input.dispatchTouchEvent', { type,
    touchPoints: at ? [{ id: 1, x: box.x + (at.x + .5) * box.width / cols, y: box.y + (at.y + .5) * box.height / rows }] : [] });
  await touch('touchStart', from);
  await page.waitForTimeout(700);
  if (to) await touch('touchMove', to);
  await held?.();
  await touch('touchEnd');
  await cdp.detach();
}
/** Two fingers lead the field to the left by so many points. */
export async function pan(page: Page, by: number) {
  const cdp = await page.context().newCDPSession(page), { width, height } = page.viewportSize()!;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dx?: number) => cdp.send('Input.dispatchTouchEvent', { type,
    touchPoints: dx === undefined ? [] : [30, 100].map((at, id) => ({ id, x: width * .6 + at - dx, y: height / 2 })) });
  await touch('touchStart', 0);
  for (let i = 1; i <= 8; i++) await touch('touchMove', by * i / 8);
  await touch('touchEnd');
  await cdp.detach();
}
/** What the wire says, not the picture: waits up to eight seconds. */
export async function until(done: () => unknown, what: string) {
  for (const end = Date.now() + 8000; !await done();) {
    if (Date.now() > end) throw Error('Не дождались: ' + what);
    await new Promise(next => setTimeout(next, 30));
  }
}
/** The next faces of every die the table throws in this process, then chance again. */
export function loadedDice() {
  const faces: number[] = [], real = crypto.randomInt;
  crypto.randomInt = ((...args: Parameters<typeof real>) => faces.shift() ?? real(...args)) as typeof real;
  syncBuiltinESMExports();
  return faces;
}
/** A tile on the arc of the open page, by the beginning of its name: one that cannot be used says why in the name itself. */
export function act(page: Page, name: string) {
  return battle(page).locator('[data-key][data-cost]').and(page.getByRole('button', { name: new RegExp('^' + name) })).first();
}
/** A page of actions: 'atk', 'com', a circle of spells '1'…'9' or a stock, 'res:ki' for one. */
export async function actPage(page: Page, key: string) {
  await battle(page).getByRole('navigation').locator('[data-key="' + key + '"]').tap();
}
/** Take an action of this very page. What has no room on the arc is behind «+N». */
export async function pick(page: Page, key: string, name: string) {
  await actPage(page, key);
  const more = battle(page).locator('[data-more]');
  for (let i = 0; i < 4 && !await act(page, name).count() && await more.count(); i++) await more.tap();
  if (!await act(page, name).count()) {
    const there = await battle(page).locator('[data-key][data-cost]').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('aria-label')));
    throw Error('На странице ' + key + ' нет «' + name + '», есть: ' + there.join(' | '));
  }
  await act(page, name).tap();
}
/** The big button while it says yes: cast, answer, throw. And the way back beside it. */
export const yes = (page: Page) => battle(page).locator('[data-main][data-yes]');
export const no = (page: Page) => battle(page).locator('[data-cancel]');
/** The signs of the turn by the arc. They stand there while nothing is aimed or asked. */
export const economy = (page: Page, kind: 'action' | 'bonus' | 'reaction', spent: boolean) =>
  battle(page).locator('[data-economy=' + kind + ']' + (spent ? '[data-spent]' : ':not([data-spent])')).first();
/** The die in the line of the aim: how it is thrown. A touch opens the ways of it, each with its word. */
export const rollMode = (page: Page, state: { mode?: 'normal' | 'advantage' | 'disadvantage'; secret?: boolean } = {}) =>
  battle(page).locator('[data-roll-mode' + (state.mode ? '=' + state.mode : '') + ']' + (state.secret === undefined ? '' : state.secret ? '[data-secret]' : ':not([data-secret])'));
export async function throwAs(page: Page, way: 'normal' | 'advantage' | 'disadvantage' | 'secret') {
  await rollMode(page).tap();
  await battle(page).locator('[data-part=aim-roll] [data-key=' + way + ']').tap();
}
/** How many are chosen, as the sign of the plate tells it: «2 из 3». */
export const chosen = (page: Page) => battle(page).locator('[data-part=aim-count]');
/** The line of the aim, and later the plate with the dice of the same action. */
export const aimPanel = (page: Page, name: string) => battle(page).getByRole('region', { name, exact: true });
/** The line is lost: the screen of the map goes dim and says so itself. */
export const offline = (page: Page) => find(page, 'next-phone', { offline: true });
/** The seats of the queue above the field, in their order. */
export const queueSeats = (page: Page) => battle(page).locator('[data-part=queue] ol > [data-id]');
/** The seat of the one whose turn it is. */
export const acting = (page: Page, name: string) =>
  battle(page).locator('[data-part=queue] [data-now]:has([aria-label^=' + JSON.stringify(name) + '])');
/** What the screen says for some seconds: a refusal of the table or a hint. */
export const said = (page: Page, text: string | RegExp) => battle(page).getByRole('status').filter({ hasText: text }).first();
