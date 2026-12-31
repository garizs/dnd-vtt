/** Лист дома «как есть» (веха 5, Э-3 и Э-7): все вкладки и окна на разных героях, в настоящей собранной странице.
 *
 *   node spikes/server/look-sheet.ts [герой|мастер]     без стола: статичная сборка листа из .work/stand/<код>/home
 *
 * LOOK_ONLY='вкладка Бой|состояния' оставляет только состояния, чьё имя подходит под это выражение. LOOK_NAME даёт героям другое имя.
 * Сборку делает любой запуск живой сцены (run/fight.mjs). Другую папку называет LOOK_SHEET_BUILD.
 */
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { extname, join, resolve, sep } from 'node:path';
import { chromium, type Page } from 'playwright';
import sharp from 'sharp';
import { heroOf } from './battle-table.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { openSheet } from './sheet-heroes.ts';
import { shelf, type Size } from './look-measure.ts';
import { sheetId } from './sheet-page.ts';

const root = resolve(import.meta.dirname, '../../..'), main = root.replace(/\/\.work\/lanes\/\d+$/, '');
const shelfOfBuilds = join(main, '.work/stand');
const build = process.env.LOOK_SHEET_BUILD ?? readdirSync(shelfOfBuilds).map(d => join(shelfOfBuilds, d, 'home')).filter(d => existsSync(join(d, 'index.html'))).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]!;
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.md': 'text/plain' };
async function publish() {
  const base = '/dnd-sheet/';
  const server = createServer((request, answer) => {
    const path = decodeURIComponent(new URL(request.url!, 'http://home').pathname), file = resolve(build, path.slice(base.length) || 'index.html');
    if (!path.startsWith(base) || !file.startsWith(build + sep) || !existsSync(file)) return void answer.writeHead(404).end();
    answer.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, address: 'http://127.0.0.1:' + (server.address() as { port: number }).port + base };
}

const face = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#5d4a33"/><circle cx="200" cy="200" r="90" fill="#e8bf9d"/><path d="M80 500c0-120 50-180 120-180s120 60 120 180z" fill="#2c3440"/></svg>')).png().toBuffer();
const sizes: readonly Size[] = [[390, 844], [360, 740], [1366, 768], [1920, 1080]];
/** Листать и снимать картинки ниже первого экрана только на этих двух, замеры идут на всех четырёх. */
const pictured = (w: number) => w === 390 || w === 1366;
const album = shelf('лист');
const all6 = { str: 14, dex: 14, con: 14, int: 12, wis: 12, cha: 12 };
const heroes: Record<string, LiveHero> = {
  'маг12': heroOf('look-w', 'Аделаида Златопольская-Воронцова', [['wizard', 'evocation', 12]], { base: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, asi: { int: 2, con: 2, dex: 2 }, items: ['quarterstaff', 'dagger'],
    spells: ['fire-bolt', 'ray-of-frost', 'mage-hand', 'light', 'magic-missile', 'shield', 'mage-armor', 'misty-step', 'scorching-ray', 'fireball', 'counterspell', 'haste', 'polymorph', 'wall-of-fire', 'hold-monster', 'cone-of-cold', 'chain-lightning', 'disintegrate'] }),
  'варвар7': heroOf('look-b', 'Бронн', [['barbarian', 'totem-warrior', 7]], { base: { str: 16, dex: 14, con: 16, int: 8, wis: 12, cha: 8 }, asi: { str: 2 }, items: ['greataxe', 'javelin', 'handaxe'] }),
  'изобретатель9': heroOf('look-a', 'Тиль Шестерёнка', [['artificer', 'battle-smith', 9]], { base: { str: 10, dex: 14, con: 14, int: 16, wis: 12, cha: 8 }, asi: { int: 2, con: 2 }, items: ['warhammer', 'scale-mail', 'shield', 'crossbow-light'],
    spells: ['mending', 'guidance', 'cure-wounds', 'faerie-fire', 'heat-metal', 'revivify'] }),
  'мульти12': heroOf('look-m', 'Юн', [['paladin', 'vengeance', 6], ['warlock', 'hexblade', 4], ['fighter', 'battle-master', 2]], { base: { str: 15, dex: 10, con: 14, int: 8, wis: 10, cha: 16 }, more: { asi: { 'paladin:4': { kind: 'asi', abilities: { cha: 2 } }, 'warlock:4': { kind: 'asi', abilities: { cha: 2 } } } }, items: ['longsword', 'shield', 'chain-mail', 'javelin'],
    spells: ['bless', 'shield-of-faith', 'thunderous-smite', 'cure-wounds', 'find-steed'] }),
  'уровень1': heroOf('look-1', 'Ия', [['cleric', 'life', 1]], { items: ['mace', 'scale-mail', 'shield'], spells: ['sacred-flame', 'guidance', 'light', 'bless', 'cure-wounds', 'healing-word'] }),
};

const { server, address } = await publish();
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const only = process.argv[2];

async function open(size: Size, hero?: LiveHero) {
  const phone = size[0] < 700;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  await page.goto(address);
  if (hero) await load(page, hero);
  return { context, page };
}
async function load(page: Page, hero: LiveHero) {
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Открыть файл/ }).first().click();
  await (await picker).setFiles({ name: hero.key + '.json', mimeType: 'application/json', buffer: Buffer.from(hero.text) });
  await page.getByRole('button', { name: 'Меню', exact: true }).waitFor();
  const hide = page.getByRole('button', { name: 'Скрыть', exact: true });
  if (await hide.first().isVisible()) await hide.first().click();
}
/** Снова страница героя, без открытых окон. */
async function home(page: Page, tab?: string) {
  await page.goto(address);
  await page.waitForTimeout(250);
  const menu = page.getByRole('button', { name: 'Меню', exact: true });
  if (!await menu.isVisible()) await page.getByRole('button', { name: /ур\. \d+|· (Волшебник|Варвар|Изобретатель|Паладин|Жрец)/ }).first().click();
  await menu.waitFor();
  if (tab) await page.getByRole('navigation').getByRole('button', { name: tab, exact: true }).click();
  await page.waitForTimeout(250);
  const hint = page.getByRole('button', { name: 'Скрыть', exact: true }).first();
  if (await hint.isVisible()) await hint.click();
}
/** Первый экран и то, что ниже: страница или окно листается вниз. */
async function scrolled(page: Page, state: string, size: Size) {
  const move = (n: number) => page.evaluate<boolean>(`(n => {
    const modal = [...document.querySelectorAll('dialog')].filter(d => d.matches(':modal')).pop();
    const list = modal ? [modal, ...modal.querySelectorAll('*')] : [document.scrollingElement, ...document.querySelectorAll('body *')];
    const box = list.filter(e => e.scrollHeight > e.clientHeight + 40 && e.clientHeight > innerHeight * .35 && (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY)))
      .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0];
    if (!box) return false;
    const to = Math.min(box.scrollHeight - box.clientHeight, n * Math.round(box.clientHeight * .75)), was = box.scrollTop;
    box.scrollTop = to;
    return n === 0 || box.scrollTop > was + 20;
  })(${n})`);
  await move(0);
  await album.snap(page, state, undefined, true);
  for (let n = 1; n < 6 && await move(n); n++) await album.snap(page, `${state}, ниже ${n}`, undefined, pictured(size[0]) && n < 3);
}
const wanted = new RegExp(process.env.LOOK_ONLY || '');
async function step(state: string, size: Size, run: () => Promise<unknown>) {
  if (!wanted.test(state) && !state.endsWith('загрузка файла')) return;
  try { await run(); } catch (error) { album.failed(state, size.join('x'), error); }
}

/** От первой до последней страницы окна нового уровня, ничего не подтверждая. */
async function levelUp(page: Page, who: string, size: Size, feat = false) {
  await home(page);
  await page.getByRole('button', { name: 'Меню', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Повысить уровень/ }).click();
  const card = page.getByRole('dialog').last(), on = () => card.getByRole('button', { name: /^(?:Далее|К итогам|Повысить уровень)$/ });
  await on().waitFor();
  for (let i = 0; i < 8; i++) {
    const kind = await page.locator('[data-step]').count() ? await page.locator('[data-step]').getAttribute('data-step') : 'spells';
    if (kind === 'asi' && feat) {
      await card.getByRole('button', { name: 'Черта', exact: true }).or(card.getByRole('radio', { name: 'Черта', exact: true })).first().click();
      await scrolled(page, `${who} новый уровень, черты`, size);
      await card.getByRole('combobox', { name: 'Выберите черту', exact: true }).selectOption('alert');
    }
    await scrolled(page, `${who} новый уровень, ${i + 1} ${kind}`, size);
    if (kind === 'review') return;
    let tried = 0;
    for (let k = 0; k < 14 && !await on().isEnabled(); k++) {
      const sub = card.getByRole('combobox', { name: 'Подкласс', exact: true });
      if (await sub.count() && !await sub.inputValue()) { await sub.selectOption({ index: 1 }); continue; }
      if (kind === 'spells') { await card.locator('[data-mechanic=row-choice][aria-pressed=false]:not([aria-disabled=true])').first().click(); continue; }
      await card.locator('input:is([type=radio],[type=checkbox]):enabled:not(:checked), button[aria-pressed=false]:enabled').nth(tried++).click();
    }
    await on().click();
    await page.waitForTimeout(400);
  }
}

// Выборы, что не названы выше, добирает сам лист: с недоделанным героем нет ни нового уровня, ни полной страницы.
{
  const sheet = await openSheet(false);
  const { fillChoices } = await sheet.load<{ fillChoices(c: object, s: object): void }>('/src/rules/quickBuild.ts');
  const { derive } = await sheet.load<{ derive(c: object): object }>('/src/rules/derive.ts');
  const { blankCharacter } = await sheet.load<{ blankCharacter(): object }>('/src/rules/character.ts');
  for (const hero of Object.values(heroes)) {
    const c = { ...blankCharacter(), ...JSON.parse(hero.text) };
    for (let n = 0; n < 3; n++) fillChoices(c, derive(c));
    if (process.env.LOOK_NAME) Object.assign(c, { name: process.env.LOOK_NAME });
    hero.text = JSON.stringify(c);
  }
  await sheet.close();
}
const wide = process.argv[3];

// «бой»: личный бой листа от инициативы до конца хода.
if (only === 'бой') {
  for (const size of [sizes[0]!, sizes[2]!]) for (const who of ['мульти12', 'маг12', 'варвар7']) {
    const { context, page } = await open(size, heroes[who]);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    const modal = () => page.getByRole('dialog').last(), shot = async (state: string) => { await page.waitForTimeout(500); await scrolled(page, `${who} бой ${state}`, size); };
    /** Карточка броска: «Бросить», потом «Попадание» и что стол спросит дальше, пока окно не закроется. */
    const roll = async (state: string) => {
      for (let n = 1; n <= 5 && await page.getByRole('dialog').count(); n++) {
        const go = modal().getByRole('button', { name: /^(Бросить|Попадание|Бросить урон|Применить|Готово|Пропустить)/ }).first();
        if (!await go.count()) break;
        await go.click();
        await page.waitForTimeout(1800);
        if (await page.getByRole('dialog').count()) await shot(`${state}, окно ${n + 1}`);
      }
      if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape');
      await shot(`${state}, после окон`);
    };
    await step(`${who} бой начало`, size, async () => {
      await page.getByRole('navigation').getByRole('button', { name: 'Бой', exact: true }).click();
      await page.getByRole('button', { name: /^Инициатива/ }).first().click();
      await modal().waitFor();
      await shot('1 инициатива, бросок');
      await modal().getByRole('button', { name: 'Бросить', exact: true }).click();
      await page.waitForTimeout(1500);
      // Вопросы перед боем (у варвара про толчок и подъём): снять и ответить «Нет».
      for (let n = 0; n < 4 && await modal().getByRole('button', { name: 'Нет', exact: true }).count(); n++) {
        await shot(`1а вопрос перед боем${n ? ' ' + (n + 1) : ''}`);
        await modal().getByRole('button', { name: 'Нет', exact: true }).click();
        await page.waitForTimeout(900);
      }
      if (!await page.getByRole('button', { name: 'Закончить ход' }).isVisible()) {
        console.log(who, 'после «Бросить» боя нет. Окно:', await page.evaluate<string>(`document.querySelector('dialog:modal')?.innerText ?? 'нет'`), 'Ошибки:', errors.join(' | ').slice(0, 600));
        await shot('2 после броска инициативы');
      }
      await page.getByRole('button', { name: 'Закончить ход' }).waitFor();
      await shot('2 атаки и умения');
    });
    await step(`${who} бой удар`, size, async () => {
      await page.locator('[data-mechanic=row][data-kind=weapon]').first().getByRole('button').first().click();
      await modal().waitFor();
      await shot('3 удар, карточка');
      if (await modal().getByRole('button', { name: 'Нет', exact: true }).count()) {
        await modal().getByRole('button', { name: 'Нет', exact: true }).click();
        await page.waitForTimeout(900);
        if (await page.getByRole('dialog').count()) await shot('3а удар, после ответа «Нет»');
        else await page.locator('[data-mechanic=row][data-kind=weapon]').first().getByRole('button').first().click();
      }
      await roll('4 удар');
    });
    if (who !== 'варвар7') await step(`${who} бой заклинание`, size, async () => {
      // Одна строка на заклинание, ячейку выбирают в его окне.
      const row = page.getByRole('button', { name: who === 'маг12' ? /^Волшебная стрела/ : /^Благословение/ }).first();
      // Действие уже потрачено ударом: ход начинается заново.
      await page.getByRole('button', { name: 'Закончить ход' }).click();
      await page.getByRole('button', { name: 'Следующий ход' }).click();
      await page.waitForTimeout(600);
      await row.scrollIntoViewIfNeeded();
      await album.snap(page, `${who} бой 5 заклинание, одна строка`);
      await row.click();
      await modal().waitFor();
      await shot('5а заклинание, выбор ячейки');
      await modal().getByRole('group').getByRole('button').nth(who === 'маг12' ? 2 : 1).click();
      await shot('5б заклинание, ячейка выбрана');
      await modal().getByRole('button', { name: 'Применить' }).click();
      await page.waitForTimeout(500);
      await shot('6 заклинание, цель');
      const self = modal().getByRole('button', { name: /^(Юн|Аделаида)/ }).first();
      await self.click();
      await page.waitForTimeout(400);
      // Дротики раскладывают по одному: все пять (ячейка 3, PHB RU с. 209) в себя.
      if (who === 'маг12') for (let n = 1; n < 5; n++) { await self.click(); await page.waitForTimeout(150); }
      await page.waitForTimeout(500);
      const pass = modal().getByRole('button', { name: /^(Выбрать|Готово|Применить|Сотворить)/ }).first();
      if (await page.getByRole('dialog').count()) {
        await shot('7 заклинание, цель выбрана');
        if (await pass.count() && await pass.isEnabled()) { await pass.click(); await page.waitForTimeout(1200); }
      }
      await roll('8 заклинание');
      console.log(who, 'после заклинания:', (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 420));
    });
    await step(`${who} бой конец хода`, size, async () => {
      for (let i = 0; i < 2 && await page.getByRole('dialog').count(); i++) await page.keyboard.press('Escape');
      const next = page.getByRole('button', { name: 'Следующий ход' });
      if (await next.isVisible()) { await next.click(); await page.waitForTimeout(600); }
      await shot('9 мой ход перед «Закончить ход»');
      await page.getByRole('button', { name: 'Закончить ход' }).click();
      await page.getByRole('button', { name: 'Следующий ход' }).waitFor();
      await shot('10 после «Закончить ход»');
    });
    await context.close();
  }
  await browser.close();
  server.close();
  process.exit(0);
}
// «классы»: мастер создания другими классами, все шаги, только 390×844.
if (only === 'классы') {
  for (const [klass, short] of [['Жрец', 'жрец'], ['Следопыт', 'следопыт'], ['Колдун', 'колдун']] as const) {
    const size = sizes[0]!, { context, page } = await open(size);
    await step(`создание ${short}`, size, async () => {
      await page.getByRole('button', { name: '+ Новый персонаж', exact: true }).click();
      await page.waitForTimeout(400);
      for (let i = 0; i < 16; i++) {
        const title = (await page.getByRole('heading', { level: 1 }).first().innerText()).replace(/[^\p{L}\p{N} ,!:-]/gu, '').slice(0, 40).replace(':', ',');
        if (i === 0) await page.getByRole('button', { name: new RegExp('^' + klass) }).first().click();
        await scrolled(page, `создание ${short} ${String(i + 1).padStart(2, '0')} ${title}`, size);
        const next = page.getByRole('button', { name: /^(Далее|Взять и дальше)/ }).first();
        if (!await next.isVisible()) break;
        await next.click();
        await page.waitForTimeout(400);
      }
    });
    await context.close();
    console.log(`создание ${short} снято`);
  }
  await browser.close();
  server.close();
  process.exit(0);
}


for (const size of sizes.filter(([w]) => !wide || String(w) === wide)) {
  for (const [who, hero] of Object.entries(heroes)) {
    if (only && only !== 'все' && who !== only) continue;
    const t0 = Date.now(), { context, page } = await open(size).then(async opened => { await step(`${who} загрузка файла`, size, () => load(opened.page, hero)); return opened; });
    for (const tab of ['Лист', 'Бой', 'Магия', 'Вещи', 'Умения', 'Лор', 'Заметки']) {
      await step(`${who} вкладка ${tab}`, size, async () => {
        await home(page);
        const button = page.getByRole('navigation').getByRole('button', { name: tab, exact: true });
        if (tab === 'Магия' && !await button.count()) return;
        await button.click();
        await page.waitForTimeout(350);
        await scrolled(page, `${who} вкладка ${tab}`, size);
      });
    }
    /** Окно: с чистой страницы открыть и снять. */
    const win = (name: string, tab: string | undefined, act: () => Promise<unknown>) => step(`${who} ${name}`, size, async () => {
      await home(page, tab);
      await act();
      await page.waitForTimeout(450);
      await scrolled(page, `${who} ${name}`, size);
    });
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
    const inDialog = (name: string | RegExp) => page.getByRole('dialog').last().getByRole('button', { name, exact: typeof name === 'string' }).first();
    const menu = () => button('Меню').click();
    if (who === 'мульти12') {
      await win('меню героя', undefined, menu);
      await win('правка героя', undefined, async () => { await menu(); await inDialog(/^Редактировать/).click(); });
      await win('оформление', undefined, async () => { await menu(); await inDialog(/^Оформление/).click(); });
      await win('удаление, подтверждение', undefined, async () => { await menu(); await inDialog(/^Удалить персонажа/).click(); });
      await win('окно стола', undefined, async () => { await menu(); await inDialog(/^Открыть стол/).click(); });
      await win('кубы', undefined, () => button('Кубы').click());
      await win('режим к20', undefined, () => button(/^к20/).click());
      await win('разбор числа', undefined, () => button('Разбор · Сила').click());
      await win('хиты', 'Бой', () => button(/^Хиты \d+ из/).click());
      await win('состояния', 'Бой', () => button('Состояния').click());
      await win('все запасы', 'Бой', () => button(/^Все запасы/).click());
      await win('отдых', 'Бой', () => button('Отдых').click());
      await win('отдых короткий', 'Бой', async () => { await button('Отдых').click(); await inDialog(/Короткий/).click(); });
      await win('отдых долгий', 'Бой', async () => { await button('Отдых').click(); await inDialog(/Долгий/).click(); });
      await win('деньги и опыт', 'Вещи', () => button('Опыт и деньги').click());
      await win('добавить вещь', 'Вещи', () => button(/^\+ Добавить/).click());
      await win('карточка вещи', 'Вещи', () => page.locator('[data-gear-uid]').filter({ hasText: 'Длинный меч' }).getByRole('button').first().click());
      await win('карточка умения', 'Умения', () => button(/^Божественная кара|^Боевой стиль|^Наложение рук/).click());
      await win('список героев', undefined, () => button('К списку').click());
      // Файл и прежние версии: тот же герой приходит файлом ещё раз.
      await step(`${who} файл`, size, async () => {
        await home(page);
        await button('К списку').click();
        const picker = page.waitForEvent('filechooser');
        await button(/^Открыть файл/).click();
        const newer = { ...JSON.parse(hero.text), updatedAt: 1_790_000_100_000, money: { cp: 0, sp: 0, ep: 0, gp: 500, pp: 0 } };
        await (await picker).setFiles({ name: 'yun.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(newer)) });
        await page.getByTestId(sheetId('hero-file-card')).or(page.getByRole('dialog')).first().waitFor();
        await scrolled(page, `${who} файл того же героя`, size);
        await page.getByTestId(sheetId('hero-replace')).click();
        await page.waitForTimeout(700);
        await scrolled(page, `${who} после замены`, size);
        await home(page);
        await button('Меню').click();
        const earlier = page.getByTestId(sheetId('earlier-heroes'));
        await earlier.locator('summary').click();
        await earlier.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        await album.snap(page, `${who} прежние версии`);
      });
    }
    if (who === 'маг12') {
      await win('карточка заклинания', 'Магия', async () => { await button(/^III уровень/).click(); await button(/^Огненный шар/).click(); });
      await win('подготовка', 'Магия', () => button('Подготовка').click());
      await win('набор, сохранить', 'Магия', () => button('Сохранить подготовку как набор').click());
      await win('набор, открыть', 'Магия', async () => {
        await button('Сохранить подготовку как набор').click();
        const field = page.getByRole('dialog').last().getByRole('textbox').first();
        if (await field.isVisible()) await field.fill('Дорога');
        await inDialog(/^(Сохранить|Готово)/).click();
        await button(/^Открыть набор/).click();
      });
      await win('добавить заклинания', 'Магия', () => button('Добавить заклинания').click());
      await win('отдых долгий', 'Бой', async () => { await button('Отдых').click(); await inDialog(/Долгий/).click(); });
      await win('нужно доделать', undefined, () => page.locator('summary').filter({ hasText: 'Нужно доделать' }).first().click());
    }
    if (who === 'варвар7') await step(`${who} новый уровень`, size, () => levelUp(page, who, size, true));
    if (who === 'уровень1') await step(`${who} новый уровень`, size, () => levelUp(page, who, size));
    await context.close();
    console.log(`${size.join('x')} ${who}: ${Math.round((Date.now() - t0) / 1000)} с`);
  }
  // Мастер создания: с пустого листа до конца, с портретом на шаге внешности.
  if (!only || only === 'все' || only === 'мастер') {
    const { context, page } = await open(size);
    await step('создание героя', size, async () => {
      await album.snap(page, 'пустой список героев');
      await page.getByRole('button', { name: '+ Новый персонаж', exact: true }).click();
      await page.waitForTimeout(400);
      for (let i = 0; i < 16; i++) {
        const title = (await page.getByRole('heading', { level: 1 }).first().innerText()).replace(/[^\p{L}\p{N} ,!:-]/gu, '').slice(0, 40).replace(':', ',');
        if (i === 0) await page.getByRole('button', { name: /^Волшебник/ }).first().click();
        if (/Внешность/.test(title)) {
          const picker = page.waitForEvent('filechooser');
          await page.getByRole('button', { name: 'Загрузить портрет', exact: true }).click();
          await (await picker).setFiles({ name: 'face.png', mimeType: 'image/png', buffer: face });
          await page.waitForTimeout(600);
          const use = page.getByRole('dialog').getByRole('button', { name: /Готово|Сохранить|Выбрать/ });
          if (await use.count()) { await album.snap(page, 'создание, портрет, обрезка'); await use.first().click(); await page.waitForTimeout(400); }
          await page.getByRole('textbox').first().fill('Велемира Долгоруковская');
        }
        await scrolled(page, `создание ${String(i + 1).padStart(2, '0')} ${title}`, size);
        const next = page.getByRole('button', { name: /^Далее/ }).first();
        if (!await next.isVisible()) break;
        await next.click();
        await page.waitForTimeout(400);
      }
    });
    await context.close();
    console.log(`${size.join('x')} мастер создания снят`);
  }
}
await browser.close();
server.close();
console.log('Снимки: ' + album.folder);
