/** Телефон вне боя, лёжа и стоя (веха 5, кусок 04): вход, мирная карта стоя, вопрос стола, нет связи, отдых и его итог,
 * начатый уровень после обновления страницы, выход из-за стола, гость без листа, возвращение по нику с листом.
 *
 *   node run/fight.mjs N look-phone-upright "зачем"
 *
 * Один герой с листом и один гость, врагов нет. Каждое дело ещё и проверяется: не вышло — строка «!!» и код 1.
 */
import { strict as assert } from 'node:assert';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { asGm, callToFight, curtain, live, makeCampaign, makeHero, makeLocation, network, openGuest, openHome, openPhone, openSheet, takeToGame, tapCell, until, wound, type Phone } from './hero-live.ts';
import { dice } from './hero-live-dice.ts';
import { find } from './find.ts';
import { shelf, type Size } from './look-measure.ts';
import { levelStep, openMenu, sheetTab, tableButton } from './sheet-page.ts';

const lying: readonly Size[] = [[844, 390], [568, 320]], upright: readonly Size[] = [[390, 844], [360, 740]], all = [...lying, ...upright];
const adds = '[data-mechanic=row-choice][aria-pressed=false]:not([aria-disabled=true])';

await live(async stand => {
  const { gm, tv, heroes: { mira } } = stand, album = shelf('телефон-вне-боя'), wrong: string[] = [];
  await gm.page.setViewportSize({ width: 1366, height: 768 });
  await makeCampaign(stand, 'Медный берег');
  await makeLocation(stand, { name: 'Привал у старой переправы', cols: 14, rows: 9, entry: [{ x: 1, y: 2 }, { x: 4, y: 4 }] }, true);
  await curtain(stand, false);
  const home = await openHome(stand, mira);
  await makeHero(home);
  const file = await takeToGame(stand, home);
  await home.page.close();
  stand.homes.splice(0);
  let phone: Phone = await openPhone(stand, mira);
  const size = ([width, height]: Size) => phone.page.setViewportSize({ width, height });
  const tall = () => size([390, 844]);
  const on = async (state: string, sizes: readonly Size[] = all) => { for (const one of sizes) { await size(one); await phone.page.waitForTimeout(200); await album.snap(phone.page, state); } };
  const step = async (what: string, run: () => Promise<unknown>) => {
    try { await run(); } catch (error) { wrong.push(what); album.failed(what, Object.values(phone.page.viewportSize()!).join('x'), error); await album.snap(phone.page, 'не вышло, ' + what).catch(() => {}); }
  };
  const map = () => find(phone.page, 'next-phone'), shut = () => phone.page.keyboard.press('Escape');
  const hero = () => gm.ear.view!.tokens.find(t => t.name === mira.name)!;

  // Вход.
  await on('01 вход, выбор листа');
  await step('02 возвращение по нику', async () => {
    await find(phone.page, 'game-return').tap();
    await find(phone.page, 'return-name').fill('Аня');
    await on('02 вход, возвращение по нику');
    await shut();
  });
  await step('05 проверка героя и вход', async () => {
    const { page } = phone;
    await find(page, 'game-file').setInputFiles(file.path);
    const preview = find(page, 'game-preview');
    await preview.waitFor();
    await find(preview, 'sheet-nickname').fill('Аня');
    await on('05 вход, предпросмотр файла');
    await tall();
    await find(preview, 'sheet-join').tap();
    await until('герой за столом', () => hero());
  });

  // Мирная карта стоя: ходит, видит эффекты, открывает лист и вещи.
  await step('06 мирная карта стоя', async () => {
    await map().waitFor();
    await phone.page.waitForTimeout(900);
    await on('06 после входа, мирная сцена');
    // Телефон повернули: герой на экране целиком, а не у срезанного края.
    for (const one of [[844, 390], [390, 844], [844, 390], [390, 844]] as const) {
      await size(one);
      await phone.page.waitForTimeout(700);
      const box = (await phone.page.locator('[data-part=token-body]').filter({ visible: true }).first().boundingBox())!;
      assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= one[0] && box.y + box.height <= one[1], 'После поворота ' + one.join('x') + ' герой срезан: ' + JSON.stringify(box));
    }
    await album.snap(phone.page, '06а после поворота телефона');
    const { x, y } = hero(), to = { x: x + 1, y: y + 2 };
    await tapCell(phone, to);
    await until('герой пришёл', () => hero().x === to.x && hero().y === to.y);
    await asGm(stand, async line => {
      for (const what of [{ known: 'bless' }, { known: 'mage-armor' }, { condition: 'poisoned' }, { condition: 'deafened' }, { condition: 'prone' }, { exhaustion: 2 }])
        await line.try({ type: 'effect', change: { kind: 'add', targets: [hero().id], what } } as Command);
    });
    await phone.page.waitForTimeout(700);
    await on('13 мирная сцена, эффекты на герое');
    await tall();
    await phone.page.getByRole('button', { name: 'Действия', exact: true }).tap();
    await phone.page.waitForTimeout(500);
    await on('13а мирная сцена, действия');
    await tall();
    await phone.page.locator('[data-cancel]:visible').or(phone.page.getByRole('button', { name: /^(?:Назад|Закрыть|Отмена)$/ })).first().tap();
    await asGm(stand, async line => { for (const { uid, key } of hero().effects ?? []) if (!/exhaustion/.test(key ?? uid)) await line.try({ type: 'effect', change: { kind: 'end', uids: [uid] } } as Command); });
  });

  // Вопрос стола: телефон в руке стоя, ответить можно, не поворачивая.
  await step('14 вопрос стола стоя', async () => {
    await tall();
    await asGm(stand, async line => void await line.send({ type: 'askCheck', ids: [hero().id], skill: 'perception', dc: null, secret: false } as Command));
    await until('вопрос на телефоне', () => phone.ear.view!.prompts?.length);
    await phone.page.waitForTimeout(600);
    await on('14 вопрос стола на карте, стоя и лёжа');
    await tall();
    await phone.page.locator('[data-main]:visible').first().tap();
    await phone.page.waitForTimeout(1100);
    await on('15 ответ на вопрос, бросок');
    await until('вопрос закрыт', () => !gm.ear.view!.prompts?.length);
  });
  await step('17 нет связи', async () => {
    await network(phone, false);
    await phone.page.waitForTimeout(6000);
    await on('17 нет связи');
    await network(phone, true);
    await until('связь вернулась', async () => await phone.page.locator('[data-offline]').count() === 0);
  });

  // Отдых: приглашение, выбор и итог, который говорит всё, что вернулось.
  const phase = () => tv.ear.view?.rest?.phase, next = async () => { const b = phone.page.getByRole('button', { name: 'Дальше', exact: true }); if (await b.isVisible()) await b.tap(); };
  const rest = async (kind: 'short' | 'long') => {
    await gm.page.locator('[data-part=rest-open]').click();
    await gm.page.locator('[data-part=rest-offer][data-id=' + kind + ']').click();
    await until('отдых предложен', () => phone.ear.view!.rest);
    await phone.page.waitForTimeout(700);
    await tall();
    await phone.page.locator('[data-part=rest-join]').first().tap();
    await until('группа отдыхает', () => phase() === 'rest');
    await phone.page.waitForTimeout(700);
  };
  await step('21 короткий отдых', async () => {
    await wound(stand, mira, 14);
    await rest('short');
    dice({ 6: [5] });
    await phone.page.locator('[data-id=d6]:visible').first().tap();
    await until('кость брошена', () => phone.ear.view!.rest?.dice?.length);
    await phone.page.waitForTimeout(1000);
    await on('22 короткий отдых, кость брошена');
    await tall();
    await phone.page.locator('[data-part=rest-done]:visible').first().tap();
    await phone.page.waitForTimeout(900);
    await on('23 короткий отдых, итог');
    await until('отдых окончен', () => !phase() || phase() === 'over', 30_000);
    await tall();
    await next();
    await tv.page.waitForTimeout(3000);
  });
  await step('25 долгий отдых', async () => {
    await rest('long');
    await on('25 долгий отдых, выбор');
    await tall();
    await phone.page.locator('[data-part=rest-done]:visible').first().tap();
    const over = phone.page.getByRole('dialog').filter({ hasText: 'окончен' });
    await over.waitFor();
    await on('26 долгий отдых, итог');
    const said = await over.innerText();
    for (const word of ['Кости хитов к6 +', 'Истощение 2 → 1']) assert(said.includes(word), 'В итоге нет «' + word + '»: ' + said.replace(/\n+/g, ' · '));
    await tall();
    await next();
    await tv.page.waitForTimeout(3000);
  });

  // Новый уровень: страница обновилась посреди выбора.
  const news = phone.page.locator('[data-part=level-news]'), card = phone.page.getByRole('dialog').last();
  const forth = card.getByRole('button', { name: /^(?:Далее|К итогам|Повысить уровень)$/ });
  await step('30 новый уровень', async () => {
    await gm.page.keyboard.press('Escape');
    await gm.page.locator('[data-part=level-open]').click();
    await gm.page.locator('[data-part=level-grant]').first().click();
    await news.waitFor();
    await on('30 новый уровень, объявление');
    await tall();
    await phone.page.locator('[data-part=level-raise]').tap();
    await levelStep(phone.page).waitFor();
    await on('32 новый уровень, шаг level');
    await tall();
    await forth.tap();
    await card.locator(adds).first().tap();
    await phone.page.waitForTimeout(300);
    assert(/Выбрано 1 из 2/.test(await card.innerText()), 'Первое заклинание не выбрано');
    await phone.page.reload();
    await card.filter({ hasText: 'Выбрано 1 из 2' }).waitFor();
    await on('33 новый уровень после обновления страницы');
    await tall();
    await card.locator(adds).first().tap();
    await forth.tap();
    await levelStep(phone.page).waitFor();
    await on('36 новый уровень, шаг review');
    await tall();
    await forth.tap();
    await until('уровень взят', () => phone.ear.view!.sheet?.level === 6);
    await phone.page.waitForTimeout(700);
    await on('37 новый уровень взят', upright);
  });

  // Выход: подтверждение встаёт на место кнопки.
  await step('09 окно «Стол»', async () => {
    await openSheet(phone);
    await openMenu(phone.page);
    await tableButton(phone.page).tap();
    await find(phone.page, 'sheet-session').waitFor();
    await on('09 окно Стол');
    await size([844, 390]);
    await find(phone.page, 'sheet-disconnect').tap();
    await find(phone.page, 'sheet-exit').waitFor();
    const box = (await find(phone.page, 'sheet-exit').boundingBox())!;
    await on('09а выход из-за стола');
    assert(box.y >= 0 && box.y + box.height <= 390, 'Кнопка «Выйти» за краем: ' + Math.round(box.y + box.height));
    await shut();
    await shut();
  });

  // Гость без листа: та же мирная карта, «Отдых» в ряду с кубиками и не лежит на герое.
  const player = phone;
  await step('70 гость на мирной карте', async () => {
    phone = await openGuest(stand, 'Аделаида Серебрянорукая-Холмс');
    await tall();
    await map().waitFor();
    await phone.page.waitForTimeout(900);
    await on('70 гость, мирная карта');
    await tall();
    await phone.page.locator('[data-part=rest-ask]').tap();
    await phone.page.waitForTimeout(500);
    await on('71 гость просит отдых', upright);
    await shut();
  });
  const guest = phone;
  phone = player;

  // Сбор на бой: стоя телефон говорит, зачем его повернуть.
  await step('50 сбор на бой', async () => {
    await tall();
    await makeLocation(stand, { name: 'Засада у брода', cols: 14, rows: 9, entry: [{ x: 1, y: 2 }, { x: 4, y: 4 }], enemies: [['goblin', { x: 11, y: 4 }]] });
    await callToFight(stand, 'Засада у брода');
    await phone.page.waitForTimeout(1200);
    await on('50 сбор на бой, вызов');
    phone = guest;
    await on('72 гость, сбор на бой', upright);
    phone = player;
  });

  // Герой с листом вернулся по нику со страницы без листа: телефон сам открывает лист.
  await step('60 возвращение по нику со страницы без листа', async () => {
    phone = await openPhone(stand, mira, 'Другой телефон, Мира');
    const { page } = phone;
    await tall();
    await page.goto(stand.origin + '/j/' + gm.ear.view!.invite!.slice(-4));
    await find(page, 'return-name').fill('Аня');
    await on('60 быстрый вход, ник');
    await tall();
    await find(page, 'return-confirm').tap();
    await page.waitForURL('**/sheet/**');
    await sheetTab(page, 'Магия').or(page.getByRole('button', { name: 'Открыть лист', exact: true })).first().waitFor();
    await page.waitForTimeout(900);
    await on('61 вернулся по нику, лист', upright);
  });

  console.log('Снимки: ' + album.folder);
  assert.deepEqual(wrong, [], 'Не вышло: ' + wrong.join('; '));
}, { audit: false });
