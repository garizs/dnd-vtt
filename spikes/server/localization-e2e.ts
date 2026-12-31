import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { chromium, type Browser, type Page } from 'playwright';
import { createApp } from '@vtt/server/app.ts';
import { ensureDir } from './paths.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { openSpell, sheetId, sheetTab } from './sheet-page.ts';
import { hands, tvPath } from './master.ts';
import { atTable, hud } from './hud.ts';

const [personalPath, tablePath, output] = process.argv.slice(2);
assert(personalPath && tablePath && output, 'Укажите пути к сборкам личного листа и стола и к каталогу результатов.');
const personalBuild = resolve(personalPath);
const tableBuild = resolve(tablePath);
const out = ensureDir(resolve(output));
const hero = {
  v: 1, id: 'magic-missile-review', name: 'Мира', created: true, raceId: 'human',
  classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
  spells: [{ id: 'magic-missile', classId: 'wizard', prepared: true }],
  base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  hp: { current: 17 }, notes: 'Личная заметка проверочного героя',
  inventory: [
    { uid: 'bag', baseId: 'backpack', magicId: null, custom: null, qty: 1, equipped: false, attuned: false },
    { uid: 'deck', baseId: null, magicId: 'deck-of-many-things', custom: null, qty: 1, equipped: false, attuned: false },
  ],
};
const file = (name: string, data: unknown) => ({
  name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
});

async function magic(page: Page, mode: string) {
  await sheetTab(page, 'Магия').tap();
  await openSpell(page, 'I уровень', 'Волшебная стрела');
  const card = page.getByRole('dialog').last();
  await card.getByRole('heading', { name: 'Волшебная стрела' }).waitFor();
  // The card is for reading: the rules lie open, the slot is chosen in the aim.
  const text = await card.innerText();
  for (const part of [/три светящихся дротика/i, /одновременно/i, /силовым полем/i, /1?к4\s*\+\s*1/, /На больших уровнях/, /ячейк[^.]*выше 1\./i]) assert.match(text, part);
  assert.doesNotMatch(text, /Magic Missile|no translation/i);
  await page.screenshot({ path: resolve(out, mode + '.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'hidden' });
  return text;
}

async function backpack(page: Page) {
  await sheetTab(page, 'Вещи').tap();
  await page.getByRole('button', { name: 'Рюкзак', exact: true }).tap();
  const card = page.getByRole('dialog').last();
  const text = await card.innerText();
  assert.match(text, /Вместимость — 1 кубический фут объёма и 30 фунтов снаряжения/);
  assert.match(text, /К рюкзаку можно привязать снаружи спальный мешок/);
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'hidden' });
  return text;
}

async function deck(page: Page) {
  await page.getByRole('button', { name: /^Колода многих вещей/ }).tap();
  const card = page.getByRole('dialog').last();
  const text = await card.innerText();
  assert.equal(await card.locator('tbody tr:has(td)').count(), 22);
  assert.match(text, /Аватар смерти\.[\s\S]*Класс Доспеха 20\./);
  assert.match(text, /Жатвенная коса \(действие\)\.[\s\S]*7 \(1к8 \+ 3\) рубящего урона плюс 4 \(1к8\)/);
  assert.match(text, /Звезда\.[\s\S]*24\.[\s\S]*Солнце\.[\s\S]*50 000 опыта[\s\S]*Пустота\./);
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'hidden' });
  // Below the description the two editions offer different controls.
  const own = text.indexOf('Личная заметка');
  assert(own > 0);
  return text.slice(0, own);
}

function spellRules(card: string) {
  return card.match(/Вы создаёте три светящихся дротика[\s\S]*?выше 1\./)?.[0];
}

async function run() {
  const site = Fastify();
  await site.register(fastifyStatic, { root: personalBuild });
  const origin = await site.listen({ host: '127.0.0.1', port: 0 });
  let server: Awaited<ReturnType<typeof createApp>> | undefined;
  let browser: Browser | undefined;
  try {
    const host = server = await createApp({ root: tableBuild, db: ':memory:', port: 0, address: '127.0.0.1' });
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-proxy-server', '--disable-background-networking'] });
    const home = await browser.newPage({ viewport: { width: 390, height: 820 }, hasTouch: true, isMobile: true });
    await home.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await home.addInitScript(value => {
      localStorage.setItem('dnd-sheet-v1', JSON.stringify({
        state: { chars: { [value.id]: value }, currentId: value.id, seenHints: {}, history: [] },
        version: 0,
      }));
    }, hero);
    await home.goto(origin);
    await home.getByRole('button', { name: 'Меню', exact: true }).waitFor();
    await home.context().setOffline(true);
    const before = await magic(home, 'before-transfer');
    const itemBefore = await backpack(home);
    const deckBefore = await deck(home);
    await home.getByRole('button', { name: 'Меню', exact: true }).tap();
    const downloadAttempt = await home.evaluateHandle(() => URL.createObjectURL);
    await home.evaluate(() => {
      Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true });
      URL.createObjectURL = () => { throw new DOMException('Native error while saving', 'NotAllowedError'); };
    });
    const save = home.getByTestId(sheetId('hero-save'));
    await save.tap();
    const saveError = home.getByRole('alert').filter({ hasText: 'Не удалось скачать файл. Проверьте, разрешены ли загрузки в браузере.' });
    await saveError.waitFor();
    const saveMessage = await saveError.innerText();
    await home.evaluate(original => { URL.createObjectURL = original; }, downloadAttempt);
    await downloadAttempt.dispose();
    const wait = home.waitForEvent('download');
    await save.tap();
    const downloaded = await wait;
    const saved = JSON.parse(await readFile(await downloaded.path(), 'utf8'));
    assert.equal(saved.character.id, hero.id);
    // The file carries the hero whole, with the diary.
    assert.equal(saved.character.notes, hero.notes);
    await home.evaluate(() => {
      Reflect.get(globalThis, 'HTMLAnchorElement').prototype.click = () => {
        throw new DOMException('Native error while starting download', 'NotAllowedError');
      };
      File.prototype.arrayBuffer = async () => { throw new DOMException('Native error while reading', 'NotReadableError'); };
    });
    await save.tap();
    await saveError.waitFor();
    const replacementMessage = await saveError.innerText();
    await home.getByTestId(sheetId('hero-file')).setInputFiles(file('Мира.json', hero));
    const readError = home.getByRole('alert').filter({ hasText: 'Файл не открыт. Не удалось прочитать файл. Сохраните его на устройстве и выберите снова.' });
    await readError.waitFor();
    const readMessage = await readError.innerText();
    const gm = await browser.newPage();
    const tv = await browser.newPage();
    const game = await browser.newPage({ viewport: { width: 390, height: 820 }, hasTouch: true, isMobile: true });
    for (const page of [gm, tv, game]) {
      page.setDefaultTimeout(10_000);
      await page.route('**/*', route => new URL(route.request().url()).origin === host.origin ? route.continue() : route.abort());
    }
    const heard: string[] = [];
    game.on('websocket', socket => socket.on('framesent', ({ payload }) => heard.push(String(payload))));
    const table = hands(gm, { origin: host.origin });
    await gm.goto(host.launch());
    await tv.goto(host.origin + await tvPath(table));
    const code = await tv.getByTestId(testId('invite-code')).innerText();
    await game.goto(host.origin + '/sheet/?code=' + encodeURIComponent(code));
    await game.getByTestId(testId('game-file')).setInputFiles(file('Мира-игра.dnd.json', saved));
    await game.getByTestId(testId('game-preview')).waitFor();
    await game.setViewportSize({ width: 820, height: 390 });
    await game.getByTestId(testId('sheet-join')).tap();
    await atTable(game);
    assert(heard.length && !heard.some(frame => frame.includes(hero.notes)));
    await hud(game, 'sheet');
    const after = await magic(game, 'after-transfer');
    const itemAfter = await backpack(game);
    const deckAfter = await deck(game);
    const rules = spellRules(before);
    assert(rules);
    assert.equal(spellRules(after), rules);
    assert.equal(deckAfter, deckBefore);
    return { before, after, itemBefore, itemAfter, deck: deckAfter, saveMessage, replacementMessage, readMessage,
      hero: saved.character.id, url: new URL(game.url()).pathname };
  } finally {
    await browser?.close();
    await Promise.all([server?.app.close(), site.close()]);
  }
}

const result = await run();
const files = [
  ['personal', resolve(personalBuild, 'index.html')],
  ['game', resolve(tableBuild, 'sheet/index.html')],
  ['table', resolve(tableBuild, 'table.html')],
] as const;
const builds = Object.fromEntries(await Promise.all(files.map(async ([mode, file]) => [
  mode, { file, sha256: createHash('sha256').update(await readFile(file)).digest('hex') },
])));
await writeFile(resolve(out, 'result.json'), JSON.stringify({ ...result, builds }, null, 2) + '\n');
console.log('В обеих сборках совпали русские правила заклинания, расчёт 3 и 4 дротиков, описание рюкзака и полная колода после переноса героя.');
