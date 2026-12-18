/** Run after building the table and /sheet/. Four separate Chromium sessions, in-memory campaign. */
import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Browser, type Page } from 'playwright';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { registerTable } from '@vtt/server/table.ts';

// Legacy save. Human wizard, DEX 14 including the racial increase (PHB 2014 pp. 29, 173, 189).
const mage = {
  v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
  classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
  base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  hp: { current: 17 }, notes: 'Личная тайна Миры',
};

function observe(page: Page, errors: Error[]) {
  const sent: Command[] = [];
  const received: Response[] = [];
  const views: View[] = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e));
  page.on('websocket', ws => {
    ws.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    ws.on('framereceived', ({ payload }) => {
      const frame: Response = JSON.parse(payload.toString());
      received.push(frame);
      if (frame.type === 'view') views.push(frame.view);
    });
  });
  return { sent, received, views, latest: () => views.at(-1)! };
}

type Options = { burningHands?: boolean; secondSheet?: boolean; dragonBard?: boolean };

async function joinSheet(gm: Page, sheet: Page, origin: string, code: string, options: Options, guest = false) {
  // PHB 2014 pp. 32–34, 53–54. Red dragonborn bard, DEX 14 and CHA 16.
  const hero = guest ? { ...mage, name: 'Ивар', id: 'ivar' } : options.dragonBard ? {
    ...mage, id: 'bard', raceId: 'dragonborn', base: { ...mage.base, dex: 14, cha: 15 },
    choices: { 'draconic-ancestry': ['draconic-ancestry-red'] },
    classes: [{ classId: 'bard', level: 1, subclassId: null }], hp: { current: 10 },
  } : options.burningHands
    ? { ...mage, spells: [{ id: 'burning-hands', classId: 'wizard', prepared: true }] } : mage;
  await sheet.goto(origin + '/sheet/?code=' + code);
  const picker = sheet.waitForEvent('filechooser');
  await sheet.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
  await sheet.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await sheet.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Открыть стол' }).tap();
  const session = sheet.getByTestId('sheet-session');
  await session.locator('.session-profile').getByText('Инициатива +2', { exact: true }).waitFor();
  if (guest) await session.getByTitle('Сиреневый').tap();
  // Admission can open the combat tab automatically.
  await battlePhone(sheet);
  await session.getByTestId('sheet-join').tap();
  // The game edition sends a saved character. The real GM must grant this
  // initial seat even when the room permits immediate quick joins.
  await session.getByTestId('lobby-waiting').or(sheet.getByTestId('sheet-connected')).waitFor();
  if (await session.getByTestId('lobby-waiting').isVisible()) {
    await gm.getByTestId('invite-open').click();
    await gm.getByTestId('lobby-accept').click();
    await gm.getByTestId('lobby-request').waitFor({ state: 'detached' });
    await gm.keyboard.press('Escape');
  }
  await sheet.getByTestId('sheet-connected').waitFor();
  await session.waitFor({ state: 'hidden' });
}

async function connect(browser: Browser, origin: string, key: string, errors: Error[], folder: string, options: Options) {
  const screenshots = ensureDir(resolve(DATA, folder));
  async function capture(page: Page, name: string) {
    assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), name);
    await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled' });
  }
  const mobile = { ...devices['Pixel 7'], viewport: { width: 360, height: 800 }, deviceScaleFactor: 1 };
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const sheet = await browser.newPage(mobile);
  const phone = await browser.newPage(mobile);
  const master = observe(gm, errors);
  const display = observe(tv, errors);
  const owner = observe(sheet, errors);
  const guest = observe(phone, errors);
  await gm.goto(origin + '/gm#' + key);
  // Attach the display observer before navigation, including the first frame.
  const link = await gm.getByTestId('broadcast-open').getAttribute('href');
  assert(link?.startsWith('/display#'));
  await tv.goto(origin + link);
  const code = await tv.locator('.invitation strong').innerText();
  await joinSheet(gm, sheet, origin, code, options);
  const profile = owner.sent.find(c => c.type === 'join')?.profile;
  assert(profile && profile.initiative === 2);
  if (options.secondSheet) await joinSheet(gm, phone, origin, code, options, true);
  else {
    await phone.goto(origin + '/play');
    await phone.getByLabel('Код комнаты').fill(code);
    await phone.getByLabel('Имя').fill('Ивар');
    await phone.getByLabel('Скорость').fill('30');
    await phone.getByTitle('Сиреневый').tap();
    await battlePhone(phone);
    await phone.getByText('Войти в игру').tap();
    await phone.locator('.phone').waitFor();
  }
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.locator('.invitation').waitFor({ state: 'detached' });
  const mira = owner.latest().self;
  const ivar = guest.latest().self;
  const roster = master.latest().tokens;
  const wolf = roster.find(t => t.name === 'Волк')?.id;
  const guard = roster.find(t => t.name === 'Дозорный')?.id;
  const leader = roster.find(t => t.name === 'Вожак');
  assert(mira && ivar && guard && wolf && leader?.hidden);
  return { gm, tv, sheet, phone, master, display, owner, guest, profile, mira, ivar, roster, wolf, guard, leader, capture };
}

type Session = Awaited<ReturnType<typeof connect>>;

export async function rehearseTable(folder: string, run: (session: Session) => Promise<void>, options: Options = {}) {
  await access(resolve(WEB_DIST, 'sheet/index.html'));
  const app = Fastify();
  await app.register(fastifyStatic, { root: WEB_DIST });
  await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
  const key = registerTable(app, ':memory:', () => origin);
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const errors: Error[] = [];
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    try {
      const session = await connect(browser, origin, key, errors, folder, options);
      await run(session);
      const { master, display, owner, guest, leader, profile } = session;
      for (const client of [owner, guest, display]) {
        const wire = JSON.stringify(client.received);
        assert(!wire.includes(leader.id) && !wire.includes(leader.name));
        if (client !== owner) assert(!wire.includes(profile.characterId));
      }
      for (const client of [master, owner, guest, display]) {
        assert(!JSON.stringify(client.sent).includes(mage.notes));
        assert.deepEqual(client.received.filter(f => f.type === 'reject'), []);
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  } finally {
    await app.close();
  }
  console.log('Снимки экранов в', resolve(DATA, folder));
}
