import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import { battlePhone } from './battle-phone.ts';
import { DATA, WEB_DIST, ensureDir } from './paths.ts';
import { registerTable } from '@vtt/server/table.ts';
import { testId, type TestIdTail } from '@vtt/shared/table/test-ids.ts';
import type { Command, Response } from '@vtt/shared/table/protocol.ts';
import { figure, find, shows } from './find.ts';
import { atTable, battle } from './hud.ts';
import { until } from './hero-live.ts';
import { hands, openCampaigns, tvPath } from './master.ts';
import { bringFile } from './sheet-admission.ts';
import { sheetHeroes } from './sheet-heroes.ts';
import { heroBadge, heroCards, heroTitle, openTable } from './sheet-page.ts';

const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
// Advertise a synthetic LAN address in the QR. The test opens the same path
// via loopback, without reaching out to a real phone or another host.
const key = registerTable(app, ':memory:', 'http://192.0.2.1');
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const screens = ensureDir(resolve(DATA, 'table-e2e'));
try {
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  gm.setDefaultTimeout(6000);
  const errors: Error[] = [];
  gm.on('pageerror', e => errors.push(e));
  async function screen(width: number, height: number, mobile = false) {
    const page = await browser.newPage({ ...(mobile ? devices['Pixel 7'] : {}), viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block' });
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(e));
    const sent: Command[] = [], received: Response[] = [];
    page.on('websocket', socket => {
      socket.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
      socket.on('framereceived', ({ payload }) => received.push(JSON.parse(payload.toString())));
    });
    return { page, sent, received };
  }
  async function capture(page: Page, name: string) {
    assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), name);
    assert.doesNotMatch(await page.evaluate<string>('document.body.innerText'), /сесси|встреч|заявк/i, name);
    await page.screenshot({ path: resolve(screens, name + '.png'), animations: 'disabled' });
  }
  const button = (key: TestIdTail<'campaign'>) => gm.getByTestId(testId(`campaign-${key}`));
  const name = 'По следам каравана';
  const rule = 'Правило нашей группы';
  let probe = '';
  gm.on('response', async response => {
    if (response.url().endsWith('/api/table/readiness') && response.ok()) probe = (await response.json()).id;
  });
  const stand = hands(gm, { origin, key }), now = () => stand.gm.ear.view!, called = (one: string) => until('на столе ' + one, () => now().campaign?.name === one);
  await gm.goto(origin + '/gm#' + key);
  await gm.getByTestId(testId('invite-open')).first().click();
  await gm.getByTestId(testId('readiness-open')).click();
  await gm.getByTestId(testId('readiness-qr')).waitFor();
  assert.match(probe, /^[0-9a-f]{32}$/);
  const phone = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await phone.goto(origin + '/check/' + probe);
  await shows(phone, 'link-status', /^Связь работает/).waitFor();
  await gm.getByTestId(testId('link-ok')).waitFor();
  await phone.close();
  await gm.keyboard.press('Escape');
  await gm.keyboard.press('Escape');
  await openCampaigns(stand);
  await button('edit').click();
  await button('name').fill(name);
  await button('rules').fill(rule);
  await button('save').click();
  await called(name);
  await openCampaigns(stand);
  const download = gm.waitForEvent('download');
  await button('export').click();
  const zip = await download;
  assert.equal(zip.suggestedFilename(), name + '.zip');
  const body = await readFile(await zip.path());
  assert(!body.includes(key));
  await button('import').setInputFiles({ name: 'saved.zip', mimeType: 'application/zip', buffer: body });
  const copy = name + ' (копия)';
  await button('select').filter({ hasText: copy }).waitFor();
  await shows(gm, 'campaign-status', /^Копия добавлена/).waitFor();
  assert(await gm.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth));
  await gm.screenshot({ path: resolve(screens, 'campaigns.png'), animations: 'disabled' });
  await gm.keyboard.press('Escape');

  // A quick hero, a hero with a sheet and the TV sit in the campaign that is on.
  async function invitationCode() {
    await gm.getByTestId(testId('invite-open')).click();
    const shown = gm.getByTestId(testId('invite-code')), code = await shown.innerText();
    await gm.keyboard.press('Escape');
    await shown.waitFor({ state: 'detached' });
    return code;
  }
  const [mira] = await sheetHeroes();
  assert(mira);
  const guest = await screen(360, 800, true), owner = await screen(360, 800, true), display = await screen(1920, 1080);
  const { page: player } = guest, { page: sheet } = owner, { page: tv } = display;
  await tv.goto(origin + await tvPath(stand));
  const first = await invitationCode();
  async function join(hero: string, code?: string) {
    if (code) await player.getByTestId(testId('return-code')).fill(code);
    await player.getByTestId(testId('figure-form-name')).fill(hero);
    await player.getByTestId(testId('figure-form-speed')).fill('30');
    await player.getByTestId(testId('figure-form-save')).tap();
  }
  await player.goto(origin + '/j/' + first);
  await join('Ивар');
  await atTable(player);
  await battlePhone(player);
  await bringFile(sheet, origin + '/sheet/?code=' + first, mira, 'Сова');
  await battlePhone(sheet);
  for (const page of [player, sheet, tv]) await figure(page, mira.name).waitFor();

  // The GM opens another campaign. Nobody is thrown out: the phones and the TV say so and wait.
  const word = 'Сейчас открыта другая кампания';
  await openCampaigns(stand);
  await button('create').click();
  await button('name').fill('Вторая группа');
  await button('save').click();
  await called('Вторая группа');
  assert.equal(now().tokens.length, 0);
  async function wait() {
    for (const page of [player, tv]) await find(page, 'entry', { status: 'elsewhere' }).getByRole('status').filter({ hasText: word }).waitFor();
    await find(sheet, 'sheet-away', { place: 'elsewhere' }).getByRole('status').filter({ hasText: 'Идёт другая кампания' }).waitFor();
  }
  await wait();
  // The sheet can still be read, and nothing of the other campaign has come to these screens.
  await capture(sheet, 'campaign-elsewhere-battle');
  await sheet.setViewportSize({ width: 360, height: 800 });
  await heroTitle(sheet, mira.name).waitFor();
  // The code in the address is of the campaign they have played in, so the ways in open only when asked for.
  await find(sheet, 'sheet-away').getByTestId(testId('sheet-enter-campaign')).filter({ hasText: 'Войти в эту кампанию' }).waitFor();
  assert.equal(await sheet.getByTestId(testId('game-offer')).count(), 0);
  assert.equal(await player.getByTestId(testId('return-code')).count(), 0);
  await capture(player, 'campaign-elsewhere-phone');
  await capture(sheet, 'campaign-elsewhere-sheet');
  await capture(tv, 'campaign-elsewhere-tv');
  for (const { received } of [guest, owner, display]) assert(!JSON.stringify(received).includes('Вторая группа'));

  // Another hero of this phone is refused here: a wrong code. The phone goes on waiting for the first one, whether
  // the player gives the way in up, closes the window as it is, or opens the waiting hero again.
  // The hero of the table is not kept on the phone: the other one is alone in its list.
  const lynx = { ...JSON.parse(mira.character), id: 'lynx-hero-0001', name: 'Рысь' };
  await sheet.evaluate(hero => localStorage.setItem('dnd-sheet-v1', JSON.stringify({ state: { chars: { [hero.id]: hero }, currentId: null }, version: 1 })), lynx);
  await sheet.reload();
  const session = sheet.getByTestId(testId('sheet-session')), cancel = session.getByTestId(testId('sheet-cancel'));
  const wrong = await invitationCode() === '0000' ? '0001' : '0000';
  async function refused() {
    await openTable(sheet);
    assert.equal(await cancel.count(), 0, 'Отменять нечего');
    await session.getByTestId(testId('sheet-nickname')).fill('Филин');
    await session.getByTestId(testId('sheet-code')).fill(wrong);
    await session.getByTestId(testId('sheet-join')).tap();
    await session.getByRole('alert').filter({ hasText: 'Проверьте код' }).waitFor();
    await cancel.waitFor();
  }
  const remembered = () => sheet.evaluate(() => localStorage.getItem('sheet.connected.v1'));
  const place = await remembered();
  await sheet.getByTestId(testId('sheet-to-list')).tap();
  await heroCards(sheet, 'Рысь').tap();
  await heroTitle(sheet, 'Рысь').waitFor();
  await refused();
  await capture(sheet, 'campaign-refused-sheet');
  await cancel.tap();
  await cancel.waitFor({ state: 'detached' });
  await session.getByTestId(testId('sheet-close-session')).tap();
  await refused();
  await session.getByTestId(testId('sheet-close-session')).tap();
  await sheet.getByRole('button', { name: 'К списку', exact: true }).tap();
  await find(sheet, 'sheet-away', { place: 'elsewhere' }).waitFor();
  await capture(sheet, 'campaign-refused-back');
  assert.equal(await remembered(), place);

  // The GM comes back, and everybody is where he was without a single tap.
  async function open(campaign: string) {
    await openCampaigns(stand);
    await shows(gm, 'campaign-select', campaign).click();
    await button('confirm').click();
    await called(campaign);
  }
  async function returned(name: string) {
    const asked = [guest, owner, display].map(({ sent }) => sent.length);
    await open(name);
    for (const page of [player, tv]) await figure(page, 'Ивар').waitFor();
    await find(sheet, 'sheet-away').waitFor({ state: 'detached' });
    for (const [i, { sent }] of [guest, owner, display].entries()) assert(sent.slice(asked[i]).every(c => c.type === 'login'));
  }
  await returned(name);

  // This very phone may join the other campaign as well. It remembers both places.
  await open('Вторая группа');
  await wait();
  await player.getByTestId(testId('entry-open')).tap();
  assert.equal(await player.getByTestId(testId('return-code')).inputValue(), '');
  await join('Борис', await invitationCode());
  const second = heroBadge(battle(player), 'Борис');
  const curtained = player.getByTestId(testId('intermission')).filter({ hasText: 'Борис' });
  await curtained.or(second).first().waitFor();
  await returned(name);
  const before = guest.sent.length;
  await open('Вторая группа');
  await curtained.or(second).first().waitFor();
  assert(guest.sent.slice(before).every(c => c.type === 'login'));
  await gm.reload();
  await gm.getByTestId(testId('next-gm')).waitFor();
  await open(copy);
  assert.equal(now().tokens.length, 3);
  await openCampaigns(stand);
  await button('edit').click();
  assert.equal(await button('rules').inputValue(), rule);
  await gm.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log('Кампании, правила, выгрузка ZIP, телефоны и ТВ при смене кампании и возврат к отдельной копии проверены.');
} finally {
  await browser.close();
  await app.close();
}
