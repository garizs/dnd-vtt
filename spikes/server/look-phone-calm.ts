/** Телефон вне боя «как есть» (веха 5, Э-2): вход, ожидание, мирная сцена, вопрос стола, занавес, нет связи, отдых, новый уровень, сбор на бой.
 *
 *   node run/fight.mjs N look-phone-calm "съёмка было"
 *
 * Один герой, врагов нет, боя нет. Каждое состояние снимается лёжа и стоя, замеры в замеры.tsv рядом (look-measure.ts).
 */
import type { Command } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { asGm, callToFight, curtain, live, makeCampaign, makeHero, makeLocation, network, openHome, openPhone, takeToGame, tapCell, until, wound, type Phone } from './hero-live.ts';
import { dice } from './hero-live-dice.ts';
import { find } from './find.ts';
import { heroBadge, levelStep, openMenu, sheetTab, tableButton } from './sheet-page.ts';
import { shelf, type Size } from './look-measure.ts';

const lying: readonly Size[] = [[844, 390], [568, 320]], upright: readonly Size[] = [[390, 844], [360, 740]];
const all = [...lying, ...upright];
const adds = '[data-mechanic=row-choice][aria-pressed=false]:not([aria-disabled=true])';

await live(async stand => {
  const { gm, tv, heroes: { mira } } = stand, album = shelf('телефон-вне-боя');
  await gm.page.setViewportSize({ width: 1366, height: 768 });
  await makeCampaign(stand, 'Медный берег');
  await makeLocation(stand, { name: 'Привал у старой переправы', cols: 14, rows: 9, entry: [{ x: 1, y: 2 }, { x: 4, y: 4 }] }, true);
  await curtain(stand, false);
  const home = await openHome(stand, mira);
  await makeHero(home);
  const file = await takeToGame(stand, home);
  await home.page.close();
  stand.homes.splice(0);
  const phone: Phone = await openPhone(stand, mira), { page } = phone;

  /** Снять то, что сейчас на экране, на каждом размере. open открывает заново после смены размера, shut закрывает. */
  const on = async (state: string, sizes: readonly Size[] = all, open?: () => Promise<unknown>, shut?: () => Promise<unknown>) => {
    for (const size of sizes) {
      const at = size.join('x');
      try {
        await page.setViewportSize({ width: size[0], height: size[1] });
        await page.waitForTimeout(350);
        if (open) await open();
        await album.snap(page, state);
      } catch (error) { album.failed(state, at, error); }
      if (shut) await shut().catch(() => {});
    }
  };
  /** Шаг дороги: не вышел — записать и идти дальше. */
  const step = async (what: string, run: () => Promise<unknown>) => {
    try { await run(); return true; } catch (error) { album.failed(what, page.viewportSize()!.width + 'x' + page.viewportSize()!.height, error); return false; }
  };
  const size = (width: number, height: number) => page.setViewportSize({ width, height });
  const escape = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(250); };
  const close = async () => { const b = page.getByRole('button', { name: 'Закрыть', exact: true }).last(); if (await b.isVisible()) await b.tap(); else await escape(); await page.waitForTimeout(200); };

  // Вход.
  await on('01 вход, выбор листа');
  await step('02 вход, возвращение по нику', async () => {
    await find(page, 'game-return').tap();
    await find(page, 'return-name').fill('Аня');
    await on('02 вход, возвращение по нику');
    await close();
  });
  await step('03 вход, взять свободного героя', async () => {
    await find(page, 'game-borrow').tap();
    await page.waitForTimeout(600);
    await on('03 вход, взять свободного героя');
    const back = find(page, 'return-back');
    if (await back.isVisible()) await back.tap(); else await close();
  });
  await step('04 гость без листа', async () => {
    const guest = await page.context().browser()!.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await guest.goto(stand.origin + '/play');
    await find(guest, 'return-code').fill(gm.ear.view!.invite!.slice(-4));
    await find(guest, 'figure-form-name').fill('Рем');
    await find(guest, 'figure-form-speed').fill('30');
    for (const one of all) await album.snap(guest, '04 гость без листа, форма', one);
    await guest.close();
  });
  await size(390, 844);
  await step('05 вход, предпросмотр файла', async () => {
    await find(page, 'game-file').setInputFiles(file.path);
    const preview = find(page, 'game-preview');
    await preview.waitFor();
    await find(preview, 'sheet-nickname').fill('Аня');
    await on('05 вход, предпросмотр файла');
    await size(390, 844);
    await find(preview, 'sheet-join').tap();
    await until('герой за столом', () => gm.ear.view!.tokens.some(({ name }) => name === mira.name));
  });
  await page.waitForTimeout(1500);

  // Сразу после входа: стоя и лёжа, как есть.
  await on('06 после входа, мирная сцена');

  // Лист за столом стоя и его меню «Стол».
  const sheet = async () => {
    await size(390, 844);
    const menu = page.getByRole('button', { name: 'Меню', exact: true }), open = page.getByRole('button', { name: 'Открыть лист', exact: true });
    await menu.or(open).first().waitFor();
    if (!await menu.isVisible()) await open.tap();
    await menu.waitFor();
  };
  if (await step('07 лист за столом', sheet)) {
    await on('07 мирная сцена, лист за столом', upright);
    await step('08 меню героя за столом', async () => {
      await on('08 меню героя за столом', upright, () => openMenu(page), close);
    });
    await step('09 окно «Стол»', async () => {
      await on('09 окно Стол', upright, async () => { await openMenu(page); await tableButton(page).tap(); await find(page, 'sheet-session').waitFor(); }, close);
    });
  }

  // Карта мирной сцены лёжа.
  const map = async () => {
    await size(844, 390);
    const tab = sheetTab(page, 'Бой');
    if (await tab.isVisible()) await tab.tap();
    const field = find(page, 'next-phone'), enter = page.getByTestId(testId('sheet-score-enter')).or(page.getByTestId(testId('sheet-enter')));
    await field.or(enter).first().waitFor();
    if (!await field.isVisible()) await enter.first().tap();
    await field.waitFor();
    await page.waitForTimeout(700);
  };
  const mapped = await step('10 карта мирной сцены', map);
  if (mapped) {
    await on('10 мирная сцена, карта', lying);
    await step('11 ход по мирной сцене', async () => {
      const me = () => gm.ear.view!.tokens.find(t => t.name === mira.name)!;
      await size(844, 390);
      if (me().x === undefined) throw Error('героя нет на карте');
      await tapCell(phone, { x: me().x + 2, y: me().y });
      await page.waitForTimeout(600);
      await on('11 мирная сцена, касание клетки', lying);
    });
    await step('12 окно героя на карте', async () => {
      await on('12 мирная сцена, окно героя', lying, async () => { await heroBadge(find(page, 'next-phone')).tap(); await page.waitForTimeout(500); }, close);
    });
    await step('13 эффекты на карте', async () => {
      await asGm(stand, async line => {
        const id = line.view.tokens.find(t => t.name === mira.name)!.id;
        for (const what of [{ known: 'bless' }, { known: 'mage-armor' }, { condition: 'poisoned' }, { exhaustion: 2 }])
          await line.try({ type: 'effect', change: { kind: 'add', targets: [id], what } } as Command);
      });
      await size(844, 390);
      await page.waitForTimeout(500);
      await on('13 мирная сцена, эффекты на герое', all);
      await asGm(stand, async line => { for (let n = 0; n < 2; n++) for (const { uid } of line.view.tokens.find(t => t.name === mira.name)?.effects ?? []) await line.try({ type: 'effect', change: { kind: 'end', uids: [uid] } } as Command); });
    });
  }

  // Вопрос стола: лёжа на карте, стоя и в листе.
  const ask = () => asGm(stand, async line => void await line.send({ type: 'askCheck', ids: [line.view.tokens.find(t => t.name === mira.name)!.id], skill: 'perception', dc: null, secret: false } as Command));
  const asked = () => !!gm.ear.view!.prompts?.length;
  // Кнопка ответа: на карте большая [data-main], в листе плашка с названием проверки (не «Разбор» рядом с навыком).
  const tapAnswer = async () => {
    const main = page.locator('[data-main]:visible').or(page.locator('button:not([data-button=icon]):visible').filter({ hasText: /^Внимательность$/ })).first();
    await main.tap({ timeout: 4000 });
  };
  await step('14 вопрос стола', async () => {
    await map();
    await ask();
    await until('вопрос на телефоне', () => phone.ear.view!.prompts?.length);
    await page.waitForTimeout(600);
    await on('14 вопрос стола на карте, стоя и лёжа');
    await size(844, 390);
    await tapAnswer();
    await page.waitForTimeout(900);
    await on('15 ответ на вопрос, бросок', lying);
    await page.waitForTimeout(3000);
    if (asked()) throw Error('вопрос остался без ответа после касания');
  });
  await step('15а вопрос стола в листе', async () => {
    if (await step('лист', sheet)) {
      if (!asked()) await ask();
      await page.waitForTimeout(800);
      await on('16а вопрос стола в листе', upright);
      await size(390, 844);
      await tapAnswer();
      await page.waitForTimeout(900);
      await on('16б после касания плашки проверки в листе', all);
      await page.waitForTimeout(3000);
    }
  });
  if (asked()) await step('вопрос остался, ответ с карты', async () => { await map(); await tapAnswer(); await page.waitForTimeout(3000); if (asked()) throw Error('вопрос так и не закрыт'); });
  for (let i = 0; i < 2 && await page.getByRole('dialog').count(); i++) await close();
  await step('лист перед занавесом', sheet);

  // Занавес и нет связи.
  await step('16 занавес', async () => {
    await curtain(stand, true);
    await page.waitForTimeout(900);
    await on('16 занавес закрыт');
    await curtain(stand, false);
  });
  await step('17 нет связи', async () => {
    await size(844, 390);
    await network(phone, false);
    await page.waitForTimeout(6500);
    await on('17 нет связи', all);
  });
  await network(phone, true).catch(error => album.failed('связь вернулась', '-', error));
  await page.waitForTimeout(1200);

  // Отдых.
  await step('ранить героя', () => wound(stand, mira, 14));
  const rest = (kind: 'short' | 'long') => async () => {
    await gm.page.locator('[data-part=rest-open]').click();
    await gm.page.locator('[data-part=rest-offer][data-id=' + kind + ']').click();
    await until('отдых предложен', () => phone.ear.view!.rest);
    await page.waitForTimeout(900);
  };
  const phase = () => tv.ear.view?.rest?.phase;
  await size(390, 844);
  await step('20 короткий отдых', async () => {
    await rest('short')();
    await on('20 короткий отдых, приглашение');
    await size(390, 844);
    await page.locator('[data-part=rest-join]').first().tap();
    await until('группа отдыхает', () => phase() === 'rest');
    await page.waitForTimeout(900);
    await on('21 короткий отдых, кости хитов');
    await size(390, 844);
    dice({ 6: [5] });
    await page.locator('[data-id=d6]:visible').first().tap();
    await until('кость брошена', () => phone.ear.view!.rest?.dice?.length);
    await page.waitForTimeout(1200);
    await on('22 короткий отдых, кость брошена');
    await size(390, 844);
    await page.locator('[data-part=rest-done]:visible').first().tap();
    await page.waitForTimeout(1000);
    await on('23 короткий отдых, итог');
    await until('отдых окончен', () => !phase() || phase() === 'over', 30_000);
  });
  const next = async () => { const b = page.getByRole('button', { name: 'Дальше', exact: true }); if (await b.isVisible()) await b.tap(); };
  await size(390, 844);
  await next();
  await tv.page.waitForTimeout(3500);
  await step('24 долгий отдых', async () => {
    await rest('long')();
    await on('24 долгий отдых, приглашение');
    await size(390, 844);
    await page.locator('[data-part=rest-join]').first().tap();
    await until('группа отдыхает', () => phase() === 'rest');
    await page.waitForTimeout(900);
    await on('25 долгий отдых, выбор');
    await size(390, 844);
    await page.locator('[data-part=rest-done]:visible').first().tap();
    await page.waitForTimeout(1500);
    await on('26 долгий отдых, итог');
  });
  await size(390, 844);
  await next();
  await tv.page.waitForTimeout(3500);

  // Новый уровень.
  const news = page.locator('[data-part=level-news]'), mark = page.getByRole('button', { name: /^Открыть новый уровень/ }).or(page.locator('[data-part=level]')), raising = page.getByRole('dialog').filter({ has: levelStep(page) });
  await step('30 новый уровень', async () => {
    await size(390, 844);
    for (let i = 0; i < 3 && await page.getByRole('dialog').count(); i++) await close();
    await gm.page.keyboard.press('Escape');
    await gm.page.locator('[data-part=level-open]').click();
    await gm.page.locator('[data-part=level-grant]').first().click();
    await news.waitFor();
    await on('30 новый уровень, объявление');
    await size(390, 844);
    await page.locator('[data-part=level-later]').tap();
    await page.waitForTimeout(600);
    await on('31 новый уровень отложен, метка');
    await size(390, 844);
    if (await mark.first().isVisible()) await mark.first().tap(); else await page.locator('[data-part=level-raise]').tap();
    const card = page.getByRole('dialog').last();
    await card.waitFor();
    if (await page.locator('[data-part=level-raise]').isVisible()) await page.locator('[data-part=level-raise]').tap();
    const on_ = () => card.getByRole('button', { name: /^(?:Далее|К итогам|Повысить уровень)$/ });
    let n = 32, reloaded = false;
    for (let i = 0; i < 9 && await on_().count(); i++) {
      const kind = await levelStep(page).count() ? await levelStep(page).getAttribute('data-step') : 'spells';
      await on(`${n++} новый уровень, шаг ${kind}`);
      await size(390, 844);
      if (!reloaded) {
        reloaded = true;
        await page.reload();
        await page.waitForTimeout(2500);
        await on(`${n++} новый уровень после обновления страницы`, [[390, 844], [844, 390]]);
        await size(390, 844);
        if (!await raising.count()) {
          const again = page.locator('[data-part=level-raise]').or(mark).first();
          await again.tap();
          await page.waitForTimeout(800);
          if (await page.locator('[data-part=level-raise]').isVisible()) await page.locator('[data-part=level-raise]').tap();
          await card.waitFor();
        }
      }
      let tried = 0, picked = false;
      for (let k = 0; k < 8 && !await on_().isEnabled(); k++) {
        picked = true;
        const sub = card.getByRole('combobox', { name: 'Подкласс', exact: true });
        if (await sub.count() && !await sub.inputValue()) { await sub.selectOption({ index: 1 }); continue; }
        if (kind === 'spells') { await card.locator(adds).first().tap(); continue; }
        await card.locator('input:is([type=radio],[type=checkbox]):enabled:not(:checked), button[aria-pressed=false]:enabled').nth(tried++).tap();
      }
      if (picked) { await on(`${n++} новый уровень, шаг ${kind}, выбрано`, [[390, 844], [844, 390]]); await size(390, 844); }
      await on_().tap();
      await page.waitForTimeout(700);
      if (kind === 'review') break;
    }
    await page.waitForTimeout(900);
    await on(`${n} новый уровень взят`);
  });

  // Сбор на бой: стол зовёт, телефон отвечает. Бой не начинается.
  await step('50 сбор на бой', async () => {
    await size(390, 844);
    for (let i = 0; i < 3 && await page.getByRole('dialog').count(); i++) await close();
    await makeLocation(stand, { name: 'Засада у брода', cols: 14, rows: 9, entry: [{ x: 1, y: 2 }, { x: 4, y: 4 }], enemies: [['goblin', { x: 11, y: 4 }]] });
    await callToFight(stand, 'Засада у брода');
    await page.waitForTimeout(1200);
    await on('50 сбор на бой, вызов');
    await map();
    await tapCell(phone, { x: 2, y: 3 }).catch(() => {});
    await page.waitForTimeout(600);
    await on('51 сбор на бой, место на карте', lying);
  });
  console.log('Снимки: ' + album.folder);
}, { audit: false });
