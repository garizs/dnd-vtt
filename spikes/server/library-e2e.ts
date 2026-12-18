/** node server/library-e2e.ts after building the table. Two campaigns in memory. */
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, type Locator } from 'playwright';
import type { Response, View } from '@vtt/shared/table/protocol.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { registerTable } from '@vtt/server/table.ts';

const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const screens = ensureDir(resolve(DATA, 'table-e2e'));
try {
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const phone = await browser.newPage({ viewport: { width: 800, height: 360 } });
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors: Error[] = [];
  const leaks: string[] = [];
  let view!: View;
  const mob = 'Страж тайника';
  const note = 'Тайный ключ под ёлкой';
  const portrait = 'Лицо хранителя';
  const handout = 'Письмо предателя';
  let publicImage = false;
  for (const page of [gm, phone, tv]) {
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => errors.push(e));
    if (page !== gm) page.on('request', req => {
      if (req.url().includes('/api/table/library')) leaks.push('Запрос к библиотеке');
    });
    page.on('websocket', ws => ws.on('framereceived', ({ payload }) => {
      const raw = payload.toString();
      const frame: Response = JSON.parse(raw);
      if (page === gm) {
        if (frame.type === 'view') view = frame.view;
      } else {
        for (const secret of [mob, note, portrait, handout]) if (raw.includes(secret)) leaks.push(secret);
        if (frame.type === 'image' && !publicImage) leaks.push('Изображение до показа');
      }
    }));
  }
  const library = (key: string) => gm.getByTestId('library-' + key);
  const picker = library('picker');
  const save = library('form');
  const editor = gm.locator('form.editor');
  async function createManually() {
    await gm.getByTestId('bestiary-open').click();
    await gm.getByTestId('bestiary-manual').click();
  }
  const esc = () => gm.keyboard.press('Escape');
  async function fits(form: Locator) {
    const size = await form.evaluate(el => {
      const dialog = el.closest('dialog')!;
      return [dialog.scrollWidth - dialog.clientWidth, dialog.scrollHeight - dialog.clientHeight];
    });
    assert.deepEqual(size, [0, 0], 'Диалог требует прокрутки при 1366 × 768');
  }
  async function store(name: string) {
    await save.getByLabel('Название в библиотеке').fill(name);
    await fits(save);
    await library('create').click();
    await save.waitFor({ state: 'detached' });
  }
  await gm.goto(origin + '/gm#' + key);
  await gm.locator('.board').waitFor();
  await tv.goto(origin + '/display#' + view.displayKey);
  await phone.goto(view.invite!);
  await phone.locator('form.editor').waitFor();
  assert.equal(await phone.getByTestId('library-open').count(), 0);
  await phone.getByLabel('Имя').fill('Инга');
  await phone.getByLabel('Скорость').fill('30');
  await phone.getByText('Войти в игру').click();
  await phone.locator('.portraitButton').click();
  await phone.locator('form.editor').waitFor();
  assert.equal(await phone.getByTestId('library-open').count(), 0);
  await phone.keyboard.press('Escape');
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.locator('.board').waitFor();
  await createManually();
  await editor.getByLabel('Имя').fill(mob);
  await editor.getByLabel('Скорость').fill('25');
  await editor.locator('input[type=file]').setInputFiles(resolve(WEB_DIST, 'icon-192.png'));
  await editor.locator('.crop canvas').waitFor();
  await editor.locator('summary').click();
  await editor.getByLabel('Максимум хитов').fill('23');
  await editor.getByLabel('КД', { exact: true }).fill('15');
  await editor.getByLabel('Досягаемость').fill('10');
  await editor.getByLabel('Заметка мастера').fill(note);
  await fits(editor);
  await library('save').click();
  await store(mob);
  await library('save').click();
  await save.getByRole('button', { name: 'Портрет', exact: true }).click();
  await store(portrait);
  await library('open').click();
  await picker.getByText(mob).waitFor();
  await esc();
  await picker.waitFor({ state: 'detached' });
  assert.equal(await editor.getByLabel('Имя').inputValue(), mob);
  await esc();
  assert(!view.tokens.some(t => t.name === mob));

  // Save a private image, then prepare a public presentation from another draft.
  await gm.getByTestId('presentation-open').click();
  await gm.getByTestId('presentation-file').setInputFiles(resolve(WEB_DIST, 'icon-512.png'));
  await gm.getByTestId('presentation-preview-image').waitFor();
  await library('save').click();
  await save.getByLabel('Заметка мастера').fill(note);
  await store(handout);
  await esc();
  await gm.getByTestId('presentation-open').click();
  await gm.getByTestId('presentation-caption').fill('Старая подпись');
  await library('open').click();
  await library('row').filter({ hasText: handout }).getByTestId('library-use').click();
  await gm.getByTestId('presentation-preview-image').waitFor();
  assert.equal(await gm.getByTestId('presentation-caption').inputValue(), '');
  assert.equal(view.presentation, undefined);
  await fits(gm.getByTestId('presentation-editor'));
  await gm.getByTestId('presentation-caption').fill('Письмо');
  publicImage = true;
  await gm.getByTestId('presentation-submit').click();
  await tv.getByTestId('presentation-image').waitFor();
  assert.equal(await tv.getByTestId('presentation-display-caption').innerText(), 'Письмо');
  await gm.getByTestId('presentation-clear').click();
  await tv.locator('.board').waitFor();
  assert.deepEqual(leaks, []);

  // The library is shared. Drafts and placement belong to the chosen campaign.
  await gm.getByTestId('campaign-open').click();
  await gm.getByTestId('campaign-create').click();
  await gm.getByTestId('campaign-name').fill('Вторая группа');
  await gm.getByTestId('campaign-save').click();
  await gm.getByTestId('campaign-open').filter({ hasText: 'Вторая группа' }).waitFor();
  await createManually();
  await editor.getByLabel('Количество').fill('2');
  await library('open').click();
  await picker.getByLabel('Поиск в библиотеке').fill('не найдено');
  await picker.getByText(/Ничего не найдено/).waitFor();
  await picker.getByLabel('Поиск в библиотеке').fill('ЕЛКОЙ');
  await picker.getByText(mob).waitFor();
  await fits(picker);
  await gm.screenshot({ path: resolve(screens, 'library.png'), animations: 'disabled' });
  await library('use').click();
  await picker.waitFor({ state: 'detached' });
  assert.equal(await editor.getByLabel('Имя').inputValue(), mob);
  assert.equal(await editor.getByLabel('Скорость').inputValue(), '25');
  assert.equal(await editor.getByLabel('Количество').inputValue(), '2');
  assert(await editor.getByLabel('Скрыть от игроков').isChecked());
  await editor.locator('summary').click();
  assert.equal(await editor.getByLabel('Максимум хитов').inputValue(), '23');
  assert.equal(await editor.getByLabel('КД', { exact: true }).inputValue(), '15');
  assert.equal(await editor.getByLabel('Досягаемость').inputValue(), '10');
  assert.equal(await editor.getByLabel('Заметка мастера').inputValue(), note);
  await editor.getByLabel('Максимум хитов').fill('12');
  await fits(editor);
  await editor.getByText('Поставить на карту').click();
  await gm.locator('.details h3').getByText(mob + ' 1').waitFor();
  assert.equal(view.tokens.length, 2);
  const first = view.tokens.find(token => token.name === mob + ' 1')!;
  assert(first.hidden && first.portrait && first.health?.current === 12);
  await gm.locator('.details').getByText('Изменить').click();
  await library('open').click();
  await library('recent').click();
  await library('use').click();
  await picker.waitFor({ state: 'detached' });
  await fits(editor);
  await editor.getByText('Сохранить', { exact: true }).click();
  await editor.waitFor({ state: 'detached' });
  const changed = view.tokens.find(token => token.id === first.id)!;
  assert.equal(changed.name, mob);
  assert.deepEqual(changed.health, first.health);
  assert.equal(changed.portrait, first.portrait);

  await createManually();
  await library('open').click();
  await library('delete').click();
  await picker.getByText('Отмена').click();
  await library('delete').click();
  await library('confirm').click();
  await picker.getByText(/Пока пусто/).waitFor();
  await picker.getByText('Портреты').click();
  await library('row').filter({ hasText: portrait }).getByTestId('library-use').click();
  await editor.locator('.crop img').waitFor();
  assert.equal(await editor.getByLabel('Имя').inputValue(), '');
  await esc();
  await gm.reload();
  await gm.locator('.list .person').getByText(mob, { exact: true }).waitFor();
  assert.deepEqual(view.tokens.find(token => token.id === first.id), changed);
  assert.deepEqual(leaks, []);
  assert.deepEqual(errors, []);
  console.log('Библиотека мастера, поиск, недавние, перенос между кампаниями и приватность показа проверены.');
} finally {
  await browser.close();
  await app.close();
}
