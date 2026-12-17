import { strict as assert } from 'node:assert';
import type { LibrarySummary } from '@vtt/shared/table/library.ts';
import { cols, coord, rows } from '@vtt/shared/table/protocol.ts';
import { rehearseTable } from './party-fixture.ts';

// The custom creature, note, attack and dice modifiers are synthetic test data.
const name = 'Янтарник';
const variant = 'Синий янтарник';
const group = 'Засада над ручьём';
const note = 'Звонок в скворечнике';
const spark = 'Лиловая искра';
const damage = '2d4+3';
const hit = '1d20+7';

await rehearseTable('bestiary-e2e', async ({
  gm, tv, phone, sheet, master, display, guest, owner, roster, capture,
}) => {
  const pages = [sheet, phone, tv];
  const viewers = [owner, guest, display];
  const api = '/api/table/library';
  const unexpected: string[] = [];
  for (const page of pages) {
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith(api)) unexpected.push(path);
    });
    await page.getByTitle('Ивар · C6').waitFor();
    if (page !== tv) {
      await page.getByRole('button', { name: 'Вся карта' }).tap();
      await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    }
  }
  const before = viewers.map(client => client.received.length);
  const board = gm.locator('.board');
  const catalog = (key: string) => gm.getByTestId('bestiary-' + key);
  const editor = gm.locator('form.editor');
  const field = (key: string) => editor.getByTestId('creature-' + key);
  const attack = (key: string) => field('attack-' + key).first();
  const hp = editor.getByLabel('Максимум хитов');
  const firstName = editor.getByLabel('Имя', { exact: true });
  const goblin = catalog('row').and(gm.locator('[data-english="Goblin"]'));
  const close = () => gm.keyboard.press('Escape');
  async function at(x: number, y: number) {
    const box = await board.boundingBox();
    assert(box);
    return { x: box.width * (x + .5) / cols, y: box.height * (y + .5) / rows };
  }
  async function search(query: string, english: string, russian: string) {
    const request = gm.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === api + '/srd/monsters' && url.searchParams.get('q') === query;
    });
    await catalog('search').fill(query);
    assert((await request).ok());
    const first = catalog('row').first();
    await first.getByText(russian, { exact: true }).waitFor();
    assert.equal(await first.getAttribute('data-english'), english, 'Exact names should precede substring matches');
  }
  async function source(checkBadReply = false) {
    if (checkBadReply) await gm.route('**/api/table/library/srd/monsters/goblin', route =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '<html>Unexpected response</html>' }), { times: 1 });
    await goblin.click();
    if (checkBadReply) {
      await catalog('card').getByRole('alert').getByText('Не удалось прочитать ответ бестиария. Откройте его ещё раз.').waitFor();
      await catalog('card').getByRole('button', { name: 'Повторить' }).click();
    }
    const text = catalog('card').getByTestId('srd-stat-block');
    await text.getByText('Действия', { exact: true }).waitFor();
    assert.equal(await catalog('card').locator('[lang=en]').count(), 0);
    return text.innerText();
  }
  // Goblin, SRD 5.1 (2014) p. 315. Initiative uses Dexterity, PHB 2014 p. 189.
  async function checkEditor(custom: boolean) {
    await editor.waitFor();
    assert.equal(await firstName.inputValue(), custom ? name : 'Гоблин');
    assert.equal(await editor.getByLabel('Скорость').inputValue(), '30');
    assert(await editor.getByLabel('Скрыть от игроков').isChecked());
    await editor.locator('summary').click();
    assert.equal(await hp.inputValue(), custom ? '23' : '7');
    assert.equal(await editor.getByLabel('КД', { exact: true }).inputValue(), '15');
    assert.equal(await editor.getByLabel('Досягаемость').inputValue(), '5');
    assert.equal(await editor.getByLabel('Заметка мастера').inputValue(), custom ? note : '');
    await field('toggle').click();
    assert.equal(await field('size').inputValue(), 'small');
    assert.equal(await field('initiative').inputValue(), custom ? '6' : '2');
    assert.equal(await field('darkvision').inputValue(), '60');
    assert.equal(await field('attack-name').count(), 2);
    assert.equal(await attack('name').inputValue(), custom ? spark : 'Скимитар');
    assert.equal(await attack('hit').inputValue(), custom ? '7' : '4');
    assert.equal(await attack('damage').inputValue(), custom ? damage : '1d6+2');
  }
  async function saveCopy(title: string, previous?: LibrarySummary) {
    await editor.getByTestId('library-save').click();
    const form = gm.getByTestId('library-form');
    assert.equal(await form.getByLabel('Название в библиотеке').inputValue(), title);
    if (!previous) assert.equal(await form.getByTestId('library-update').count(), 0);
    const path = previous ? api + '/' + previous.id : api;
    const [response] = await Promise.all([
      gm.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === (previous ? 'PUT' : 'POST')),
      form.getByTestId(previous ? 'library-update' : 'library-create').click(),
    ]);
    assert(response.ok());
    const saved: LibrarySummary = await response.json();
    assert(saved.kind === 'mob' && saved.name === title && saved.creature?.srd === 'goblin');
    if (previous) {
      assert.equal(response.request().headers()['if-match'], String(previous.updatedAt));
      assert.equal(saved.id, previous.id);
      assert(saved.updatedAt > previous.updatedAt);
    }
    await form.waitFor({ state: 'detached' });
    return saved;
  }

  await catalog('open').click();
  await search('гОбЛиН', 'Goblin', 'Гоблин');
  await search('Багбир', 'Bugbear', 'Медвежатник');
  await search('Goblin', 'Goblin', 'Гоблин');
  await catalog('type').selectOption('Гуманоид');
  await catalog('size').selectOption('Маленький');
  await catalog('cr').selectOption('1/4');
  assert.equal(await catalog('row').count(), 1);
  await capture(gm, 'gm-search-1366');
  const original = await source(true);
  assert.match(original, /Маленький гуманоид \(гоблиноид\)/);
  assert.match(original, /Класс Доспеха 15\b[\s\S]*Хиты 7 \(2к6\)/);
  assert.match(original, /Ловкий побег[\s\S]*«Отход» или «Засада»[\s\S]*Скимитар[\s\S]*Короткий лук/);
  await capture(gm, 'gm-srd-1366');
  await catalog('back').click();
  await goblin.dragTo(board, { targetPosition: await at(7, 3) });
  await checkEditor(false);
  await firstName.fill(name);
  await hp.fill('23');
  await editor.getByLabel('Заметка мастера').fill(note);
  await field('initiative').fill('6');
  await attack('name').fill(spark);
  await attack('hit').fill('7');
  await attack('damage').fill(damage);
  await editor.getByLabel('Количество').fill('2');
  assert(await field('add-attack').evaluate(button =>
    button.parentElement!.clientHeight >= button.getBoundingClientRect().height), 'Clipped attack editor header');
  await capture(gm, 'gm-copy-1366');
  const personal = await saveCopy(name);
  assert.deepEqual(master.latest().tokens, roster, 'Saving a template must not place any tokens');
  await editor.getByText('Поставить на карту · H4').click();
  await gm.getByTitle(name + ' 1 · H4').waitFor();
  const copies = master.latest().tokens.filter(t => t.name.startsWith(name));
  assert.deepEqual(copies.map(t => t.name), [name + ' 1', name + ' 2']);
  assert.equal(new Set(copies.map(coord)).size, 2);
  for (const copy of copies) {
    assert(copy.hidden && copy.health?.max === 23 && copy.health.current === 23);
    assert.equal(copy.stats?.note, note);
    const traits = copy.stats?.creature;
    assert(traits?.srd === 'goblin' && traits.initiative === 6);
    assert.deepEqual(traits.attacks[0], { name: spark, hit: 7, damage, reach: 5 });
  }

  // The reference text stays separate from the values used at the table.
  const card = gm.getByTestId('creature-card');
  // Both panels have attack controls. A shared flex rule once compressed
  // their GM card labels to a single letter per line at 1366 × 768.
  assert(await card.getByText('Вручную · ГМ').evaluate(el => el.clientWidth >= 70 && el.clientHeight <= 40),
    'The private attack heading must fit its column');
  await card.getByTestId('creature-open').click();
  const sourceText = gm.getByTestId('creature-source');
  await sourceText.getByText('Действия', { exact: true }).waitFor();
  assert.equal(await sourceText.getByTestId('srd-stat-block').innerText(), original);
  await gm.getByRole('dialog').getByText('+6', { exact: true }).waitFor();
  await capture(gm, 'gm-reference-1366');
  await close();
  await sourceText.waitFor({ state: 'detached' });
  async function roll(kind: 'hit' | 'damage', formula: string) {
    await card.getByTestId('creature-' + kind + '-0').click();
    const result = card.getByTestId('creature-result');
    await result.filter({ hasText: kind === 'hit' ? 'Атака' : 'Урон' }).waitFor();
    const command = master.sent.at(-1);
    assert(command?.type === 'roll' && command.visibility === 'gm');
    assert.deepEqual(command.roll, { kind: 'digital', formula, mode: 'normal' });
    const latest = master.latest().rolls?.[0];
    assert(latest?.kind === 'digital' && latest.visibility === 'gm');
    assert.equal(latest.formula, formula);
    assert.equal(Number(await result.getByTestId('creature-total').innerText()), latest.total);
    assert((await result.getAttribute('title'))?.includes(formula.replaceAll('d', 'к')));
    return latest.id;
  }
  const rolls = [await roll('hit', hit), await roll('damage', damage)];
  assert.notEqual(rolls[0], rolls[1]);
  await capture(gm, 'gm-private-roll-1366');

  // Update the same private record. Neither the figures already in play
  // nor the SRD should change.
  await catalog('open').click();
  await catalog('personal').click();
  await catalog('row').getByText(name, { exact: true }).waitFor();
  assert.equal(await catalog('row').getAttribute('data-id'), personal.id);
  await catalog('row').getByText(name, { exact: true }).click();
  await checkEditor(true);
  assert.equal(await editor.getByLabel('Количество').inputValue(), '1');
  // A second window of the same GM holds an old version while the first
  // saves twice. The browser copies sessionStorage into a same-origin popup.
  const [stale] = await Promise.all([gm.waitForEvent('popup'), gm.evaluate('void window.open("/gm")')]);
  const popupErrors: Error[] = [];
  stale.on('pageerror', error => popupErrors.push(error));
  stale.setDefaultTimeout(8000);
  await stale.getByTestId('bestiary-open').click();
  await stale.getByTestId('bestiary-personal').click();
  await stale.getByTestId('bestiary-row').getByText(name, { exact: true }).click();
  await stale.getByTestId('library-save').click();
  await stale.getByTestId('library-update').waitFor();
  await firstName.fill(variant);
  const renamed = await saveCopy(variant, personal);
  await hp.fill('31');
  const revised = await saveCopy(variant, renamed);
  assert.equal(revised.hp, 31);
  const [conflict] = await Promise.all([
    stale.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === api + '/' + personal.id),
    stale.getByTestId('library-update').click(),
  ]);
  assert.equal(conflict.status(), 409);
  assert.equal(conflict.request().headers()['if-match'], String(personal.updatedAt));
  await stale.getByTestId('library-form').getByRole('alert').filter({ hasText: 'Запись изменилась' }).waitFor();
  await capture(stale, 'gm-conflict-1366');
  await stale.close();
  assert.deepEqual(popupErrors, []);
  await close();
  await editor.waitFor({ state: 'detached' });
  await catalog('open').click();
  await catalog('personal').click();
  await catalog('row').getByText(variant, { exact: true }).waitFor();
  assert.equal(await catalog('row').count(), 1);
  assert.equal(await catalog('row').getAttribute('data-id'), personal.id);
  await catalog('row').getByText(/Хиты 31/).waitFor();
  await capture(gm, 'gm-personal-1366');
  await catalog('close').click();
  await close();
  await board.click({ position: await at(10, 7) });
  await board.locator('.spot').getByText('K8').waitFor();
  await catalog('open').click();
  await search('Гоблин', 'Goblin', 'Гоблин');
  assert.equal(await source(), original);
  await catalog('choose').click();
  await checkEditor(false);
  await editor.getByText('Поставить на карту · K8').click();
  await gm.getByTitle('Гоблин · K8').waitFor();
  const standard = master.latest().tokens.find(t => t.name === 'Гоблин');
  assert(standard?.hidden && standard.health?.current === 7 && standard.stats?.creature?.initiative === 2);
  assert.deepEqual(master.latest().tokens.filter(t => t.name.startsWith(name)), copies);
  assert.deepEqual(viewers.map(client => client.received.length), before, 'A private action notified a public client');
  for (const client of viewers) {
    const wire = JSON.stringify(client.received);
    assert(!wire.includes(name) && copies.every(t => !wire.includes(t.id)));
  }

  // Reveal just the numbered pair. The source token stays hidden.
  await close();
  await gm.getByRole('button', { name: 'Группы', exact: true }).click();
  const dialog = gm.getByRole('dialog');
  await dialog.getByLabel('Название группы').fill(group);
  for (const copy of copies) await dialog.getByRole('checkbox', { name: new RegExp(copy.name) }).check();
  await dialog.getByRole('button', { name: 'Показать', exact: true }).click();
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  for (const page of pages) {
    for (const copy of copies) await page.getByTitle(copy.name + ' · ' + coord(copy)).waitFor();
    assert.equal(await page.getByTestId('bestiary-open').count(), 0);
    assert.equal(await page.getByTestId('creature-card').count(), 0);
  }
  // A public figure's rolls are still private, even after a display reconnect.
  const revealed = viewers.map(client => client.received.length);
  await gm.getByTitle(name + ' 1 · H4').click();
  rolls.push(await roll('hit', hit));
  assert.deepEqual(viewers.map(client => client.received.length), revealed);
  await tv.reload();
  await tv.getByTitle(name + ' 1 · H4').waitFor();
  await capture(tv, 'tv-reveal-1920');
  await capture(sheet, 'sheet-reveal-360');
  await capture(phone, 'phone-reveal-360');
  const secrets: string[] = [note, group, variant, personal.id, standard.id, standard.name, spark, hit, damage, ...rolls];
  for (const client of viewers) {
    const wire = JSON.stringify(client.received);
    for (const secret of secrets) {
      assert(!wire.includes(secret), 'Leaked ' + secret);
    }
    assert.doesNotMatch(wire, /goblin|Маленький гуманоид|Класс Доспеха|Ловкий побег|Скимитар|"creature"|"attacks"|"darkvision"|"stats"|"rolls"/i);
    for (const copy of copies) {
      const shown = client.latest().tokens.find(t => t.id === copy.id);
      assert(shown && shown.name === copy.name);
      assert(!shown.health && !shown.stats && !shown.movement && shown.reach == null);
    }
  }
  assert.deepEqual(unexpected, []);
});
console.log('Бестиарий, личные копии, закрытые броски и показ группы проверены на четырёх экранах.');
