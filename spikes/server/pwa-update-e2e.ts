/** node spikes/server/pwa-update-e2e.ts <previous standalone build> <new standalone build> */
import { strict as assert } from 'node:assert';
import { cp, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Page } from 'playwright';
import { withOfflinePwa } from './pwa-fixture.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { shows } from './find.ts';
import {
  changeHitPoints, heroNameField, heroText, heroTitle, openMenu, openTable, sheetTab, tableButton, type Tab,
} from './sheet-page.ts';

const [before, after] = process.argv.slice(2, 4).map(path => resolve(path));
const fromTable = process.argv.includes('--from-table');
assert(before && after, 'Укажите каталоги предыдущей и обновлённой сборок листа.');
const name = 'Элла';
const note = 'Личная запись. Ключ от сада лежит у мельника.';
const tab = (page: Page, label: Tab) => sheetTab(page, label).tap();
const joinTable = (page: Page) => page.getByTestId(testId('sheet-session-title'));
const entry = (page: Page) => page.locator('script[type=module][src]').getAttribute('src');

async function modulePath(build: string) {
  const html = await readFile(join(build, 'index.html'), 'utf8');
  const src = html.match(/<script\b[^>]*\bsrc="([^"]+\.js)"/)?.[1];
  assert(src, 'Не найден модуль листа.');
  return src;
}

// Read the persisted identity, not a test fixture written into localStorage.
const saved = (page: Page) => page.evaluate<{
  count: number; selected: string; hero: { id: string; name: string; hp: { current: number }; story: { history: string } };
}>(`(() => {
  const { chars, currentId } = JSON.parse(localStorage.getItem('dnd-sheet-v1')).state;
  return { count: Object.keys(chars).length, selected: currentId, hero: chars[currentId] };
})()`);

async function createHero(page: Page) {
  await page.getByRole('button', { name: /Новый персонаж/ }).tap();
  await page.getByRole('button', { name: /открыть обычный редактор/ }).tap();
  await heroNameField(page).fill(name);
  await page.getByRole('button', { name: 'Готово', exact: true }).first().tap();
  // The previous UI exposes the character's personal text in Lore, under History.
  await tab(page, 'Лор');
  await page.getByRole('button', { name: 'Заполнить', exact: true }).tap();
  await page.getByRole('textbox', { name: 'История', exact: true }).fill(note);
  await page.getByRole('button', { name: 'Закрыть', exact: true }).tap();
  await heroText(page, note).waitFor();
  await tab(page, 'Бой');
  await changeHitPoints(page, 'Урон', 3);
  assert.equal(await joinTable(page).count(), 0);
  await openMenu(page);
  assert.equal(await tableButton(page).count(), fromTable ? 1 : 0);
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
  const { count, selected, hero } = await saved(page);
  assert(count === 1 && selected && selected === hero.id && hero.name === name && hero.story.history === note);
  // Human fighter 1, CON 11, 10 HP before damage (PHB 2014 pp. 31, 71, 196).
  assert.equal(hero.hp.current, 7);
  return hero;
}

const previous = await modulePath(before);
const next = await modulePath(after);
assert.notEqual(previous, next);
// A responsive browser tab can still be portrait-only when installed.
const manifest = JSON.parse(await readFile(join(after, 'manifest.webmanifest'), 'utf8'));
assert.equal(manifest.orientation ?? 'any', 'any', 'Ориентация листа должна следовать повороту телефона');
const root = await realpath(tmpdir());
const temp = await mkdtemp(join(root, 'dnd-pwa-update-'));
const site = join(temp, 'site');
try {
  await cp(before, site, { recursive: true });
  await withOfflinePwa(site, async ({ warm, cold, url }) => {
    assert.equal(await entry(warm), previous);
    const original = await createHero(warm);
    async function check(page: Page) {
      assert(page.url() === url);
      assert.equal(await entry(page), next);
      await page.waitForFunction("navigator.serviceWorker.controller?.state === 'activated'");
      assert(await page.evaluate(`navigator.serviceWorker.ready.then(r =>
        r.active === navigator.serviceWorker.controller && !r.waiting)`));
      await heroTitle(page, name).waitFor();
      await tab(page, 'Лор');
      await heroText(page, note).waitFor();
      await tab(page, 'Бой');
      assert.equal(await joinTable(page).count(), 0);
      assert.equal(await page.getByTestId(testId('sheet-code')).count(), 0);
      await openTable(page);
      await page.getByTestId(testId('sheet-session')).waitFor();
      await page.getByTestId(testId('sheet-address')).waitFor();
      await page.getByTestId(testId('sheet-code')).waitFor();
      await shows(page.getByTestId(testId('sheet-profile')), 'sheet-profile-hp', 'Хиты 7/10').waitFor();
      const { count, selected, hero } = await saved(page);
      assert(count === 1 && selected === original.id && hero.id === original.id);
      assert.equal(hero.name, name);
      assert.deepEqual(hero.hp, original.hp);
      assert.equal(hero.story.history, note);
    }

    // Only the temporary site changes. The old SW serves the previous shell
    // while the browser fetches the new SW and its precache in the background.
    await cp(after, site, { recursive: true });
    assert((await warm.reload())?.fromServiceWorker());
    const update = warm.getByRole('button', { name: 'Обновить', exact: true });
    await update.waitFor();
    assert.equal(await entry(warm), previous);
    assert(await warm.evaluate("navigator.serviceWorker.getRegistration().then(r => r?.waiting?.state === 'installed')"));
    await Promise.all([warm.waitForEvent('load'), update.tap()]);
    await check(warm);
    // Leave no tab to restore in this profile. Chromium can otherwise race the cold
    // navigation with its own session restore. Keep the profile, including the worker.
    await warm.close();
    // The fixture stops the HTTPS server and restarts the entire browser.
    await check(await cold());
  }, temp);
} finally {
  if (dirname(await realpath(temp)) === root) await rm(temp, { recursive: true, maxRetries: 4, retryDelay: 250 });
}
console.log('Обновление PWA через «Обновить» и холодный запуск без WAN прошли. Герой, хиты и история сохранены, вход за стол доступен.');
