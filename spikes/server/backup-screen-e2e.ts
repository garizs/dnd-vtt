import assert from 'node:assert/strict';
import { mkdtempDisposableSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { createApp } from '@vtt/server';
import { args, DATA, ensureDir } from './paths.ts';

const flags = args();
const root = typeof flags['web-dist'] === 'string' ? resolve(flags['web-dist']) : resolve(import.meta.dirname, '../../packages/web/dist');
const shots = ensureDir(typeof flags.shots === 'string' ? resolve(flags.shots) : join(DATA, 'backup-screen'));
const temporary = mkdtempDisposableSync(join(tmpdir(), 'vtt-points-'));
const db = join(temporary.path, 'rehearsal.sqlite');
const errors: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const size = { width: 1366, height: 768 };
async function verifyPage(page: Page) {
  const overflow = await page.locator('dialog[open]').last().evaluate(el => el.scrollWidth - el.clientWidth);
  assert(overflow <= 1);
}
try {
  const host = await createApp({ db, root, port: 0 });
  const gm = await browser.newPage({ viewport: size, locale: 'ru-RU' });
  gm.setDefaultTimeout(8000);
  gm.on('pageerror', e => errors.push(e.name));
  const at = (id: string) => gm.getByTestId(id);
  let restored = '', original = '';
  try {
    const ticket = host.launch();
    await gm.goto(ticket);
    await at('campaign-open').click();
    await at('campaign-backups').click();
    await at('backup-now').click();
    await gm.getByText('Копия актуальна.').waitFor();
    await at('backup-point').selectOption({ index: 1 });
    await verifyPage(gm);
    await gm.screenshot({ path: join(shots, 'copy.png') });
    await gm.locator('.backup-folder summary').click();
    original = await gm.locator('.backup-folder .backup-path').innerText();
    await at('backup-folder').fill('..');
    await gm.getByRole('button', { name: 'Выбрать папку', exact: true }).click();
    await gm.getByText('Укажите полный путь к папке на этом компьютере.').waitFor();
    assert.equal(await gm.locator('.backup-folder .backup-path').innerText(), original);
    const other = join(temporary.path, 'Копии кампаний');
    await at('backup-folder').fill(other);
    await gm.getByRole('button', { name: 'Выбрать папку', exact: true }).click();
    await gm.getByText('Папка сохранена.', { exact: false }).waitFor();
    assert((await gm.locator('.backup-folder .backup-path').innerText()).startsWith(other));
    await at('backup-point').selectOption({ index: 1 });
    await at('backup-restore').click();
    restored = await at('backup-restored').locator('.backup-path').innerText();
    assert(existsSync(join(restored, 'rehearsal.sqlite')));
    await verifyPage(gm);
    await at('backup-restored').scrollIntoViewIfNeeded();
    await gm.screenshot({ path: join(shots, 'restore.png') });
    await gm.getByRole('button', { name: 'Назад', exact: true }).click();
    await at('campaign-edit').click();
    await at('campaign-name').fill('Текущая партия');
    await at('campaign-save').click();
    await gm.getByTestId('campaign-open').filter({ hasText: 'Текущая партия' }).waitFor();
    const publicWindow = await browser.newPage();
    for (const path of [host.origin + '/gm', ticket, host.origin + '/display']) {
      await publicWindow.goto(path);
      await publicWindow.locator('#root > *').first().waitFor({ state: 'attached' });
      assert.equal(await publicWindow.getByTestId('campaign-open').count(), 0);
      assert(!(await publicWindow.locator('body').innerText()).includes(temporary.path));
    }
    const api = await publicWindow.request.get(host.origin + '/api/table/campaigns/backups');
    assert([401, 403].includes(api.status()));
    assert(!(await api.text()).includes(temporary.path));
    await publicWindow.close();
  } catch (e) {
    await gm.screenshot({ path: join(shots, 'failure.png') });
    throw e;
  } finally {
    await gm.close();
    await host.app.close();
  }
  const actual: string[] = [];
  for (const source of [join(restored, 'rehearsal.sqlite'), db]) {
    const table = await createApp({ db: source, root, port: 0 });
    const page = await browser.newPage({ viewport: size });
    try {
      await page.goto(table.launch());
      actual.push((await page.getByTestId('campaign-open').innerText()).trim());
    } finally {
      await page.close();
      await table.app.close();
    }
  }
  assert.deepEqual(actual, ['Первая кампания', 'Текущая партия']);
  assert.deepEqual(errors, []);
  const evidence = { viewport: size, copied: true, invalidFolderKept: true, changedFolder: true,
    deniedAnonymous: true, isolated: true, restored: actual[0], live: actual[1], errors };
  writeFileSync(join(shots, 'screen.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence));
} finally {
  await browser.close();
  temporary.remove();
}
