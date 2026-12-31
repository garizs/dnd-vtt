/** The packed sheet at a table without internet: every drawing on every tab and battle panel is really there. */
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, devices } from 'playwright';
import { createApp } from '@vtt/server/app.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { battlePhone } from './battle-phone.ts';
import { atTable, battle, battleTile, hud, myTurn } from './hud.ts';
import { handTurn, hands } from './master.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { bringFile } from './sheet-admission.ts';
import { openMenu, sheetDrawings, sheetTab } from './sheet-page.ts';

const files = readdirSync(resolve(WEB_DIST, 'sheet/assets')).filter(name => /\.(?:webp|png)$/.test(name));
const seen = new Set<string>();

const screens = ensureDir(resolve(DATA, 'sheet-art-e2e')), errors: Error[] = [], foreign = new Set<string>();
const { app, gm: key, origin } = await createApp({ root: WEB_DIST, db: ':memory:', port: 0 });
// Only the table itself resolves, as in a room without internet.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
try {
  async function open(options: Parameters<typeof browser.newPage>[0]) {
    const page = await browser.newPage({ ...options, deviceScaleFactor: 1, serviceWorkers: 'block' });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error));
    page.on('request', request => { if (/^(?:https?|wss?):/.test(request.url()) && !request.url().startsWith(origin)) foreign.add(request.url()); });
    return page;
  }
  const gm = await open({ viewport: { width: 1366, height: 768 } }), sheet = await open({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } });
  const stand = hands(gm, { origin, key });
  await gm.goto(origin + '/gm#' + key);
  await gm.getByTestId(testId('next-gm')).waitFor();
  // Mira of stand-heroes.ts in a file: beside the public checkout there are no sources of the sheet to make her from.
  const game = readFileSync(resolve(import.meta.dirname, 'mira.dnd.json'), 'utf8'), { name } = JSON.parse(game).character as { name: string }, mage = { name, file: { name: name + '.dnd.json' }, game };
  await battlePhone(sheet);
  await bringFile(sheet, origin + '/sheet/?code=' + stand.gm.ear.view!.invite!.slice(-4), mage, 'Лена');
  await atTable(sheet);
  // Drawings load as their rows appear. None may stay empty or fall back to a dashed frame.
  async function check(where: string) {
    await sheet.waitForFunction('Array.from(document.images).every(image => image.complete)');
    const found = await sheetDrawings(sheet);
    assert.deepEqual(found.filter(drawing => !drawing.shown).map(drawing => drawing.art), [], 'Нет рисунка: ' + where);
    for (const { art } of found) seen.add(art);
    assert(await sheet.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), where);
    await sheet.screenshot({ path: resolve(screens, where + '.png'), animations: 'disabled' });
    return found.length;
  }
  const types = new Map<string, number>();
  for (const name of files) {
    const answer = await fetch(origin + '/sheet/assets/' + name);
    assert.equal(answer.status, 200, name);
    const bytes = new Uint8Array(await answer.arrayBuffer());
    const webp = name.endsWith('.webp');
    assert.equal(answer.headers.get('content-type'), webp ? 'image/webp' : 'image/png', name);
    assert.equal(String.fromCharCode(...webp ? bytes.slice(8, 12) : bytes.slice(1, 4)), webp ? 'WEBP' : 'PNG', name);
    types.set(webp ? 'webp' : 'png', (types.get(webp ? 'webp' : 'png') ?? 0) + 1);
  }
  assert(files.length > 1500 && types.size === 2);

  assert(await check('hud') > 0);
  await hud(sheet, 'sheet');
  const counts: Record<string, number> = {};
  for (const tab of ['Лист', 'Магия', 'Вещи', 'Умения', 'Лор', 'Заметки'] as const) {
    await sheetTab(sheet, tab).tap();
    counts[tab] = await check('tab-' + tab);
  }
  assert(counts['Магия']! > 1 && counts['Умения']! > 1);
  await openMenu(sheet);
  await check('menu');
  await sheet.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
  await sheetTab(sheet, 'Бой').tap();
  await handTurn(stand, mage.name);
  await myTurn(sheet).waitFor();
  const field = battle(sheet), pages = field.getByRole('navigation').locator('[data-key]');
  for (let i = 0; i < await pages.count(); i++) {
    await pages.nth(i).tap();
    await check('page-' + i);
  }
  await (await battleTile(sheet, /^Огненные ладони/)).tap();
  await check('aim');
  assert.deepEqual(errors, []);
  assert.deepEqual([...foreign], []);
} finally {
  await browser.close();
  await app.close();
}
console.log(`Лист за столом без интернета. Стол отдаёт ${files.length} рисунков, на экранах показано ${seen.size} разных, пустых нет.`);
