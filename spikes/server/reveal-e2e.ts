/** Four Chromium clients and a second GM window. All creature data is synthetic. */
import { strict as assert } from 'node:assert';
import { setTimeout as pause } from 'node:timers/promises';
import sharp from 'sharp';
import { cols, rows, type Token } from '@vtt/shared/table/protocol.ts';
import type { Enemy } from '@vtt/shared/table/reveal.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';

const name = 'Кварцевый шептун';
const note = 'Тайник под пятой плитой';
const kind = 'Облачное отражение';
const texts = {
  defenses: 'Лунный свет снимает защиту',
  features: 'Запоминает голоса',
  conditions: 'Окутан инеем',
};
const attack = { name: 'Янтарный звон', hit: 7, damage: '2d4+3', reach: 15 };

await rehearseTable('reveal-e2e', async ({
  gm, tv, phone, sheet, master, display, guest, owner, mira, leader, capture,
}) => {
  const pages = [phone, sheet, tv];
  const audience = [guest, owner, display];
  for (const page of pages) {
    await page.getByTitle('Ивар · C6').waitFor();
    if (page !== tv) await page.getByRole('button', { name: 'Вся карта' }).tap();
  }
  const counts = () => audience.map(client => client.received.length);
  const before = counts();
  const board = gm.locator('.board');
  const box = await board.boundingBox();
  assert(box);
  await board.click({ position: { x: box.width * 7.5 / cols, y: box.height * 3.5 / rows } });
  await gm.getByRole('button', { name: 'Добавить существо · H4' }).click();
  await gm.getByTestId('bestiary-manual').click();
  const editor = gm.locator('form.editor');
  const image = await sharp({ create: { width: 128, height: 128, channels: 3, background: '#62568c' } }).png().toBuffer();
  await editor.locator('.portraitRow input[type=file]').setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: image });
  await editor.locator('canvas').waitFor();
  await editor.getByLabel('Имя', { exact: true }).fill(name);
  await editor.getByLabel('Скорость').fill('35');
  await editor.locator('summary').click();
  await editor.getByLabel('Максимум хитов').fill('40');
  await editor.getByLabel('КД', { exact: true }).fill('18');
  await editor.getByLabel('Заметка мастера').fill(note);
  await editor.getByTestId('creature-toggle').click();
  await editor.getByTestId('creature-type').fill(kind);
  await editor.getByTestId('creature-fly').fill('55');
  await editor.getByTestId('creature-add-attack').click();
  for (const [field, value] of Object.entries(attack)) {
    await editor.getByTestId('creature-attack-' + field).fill(String(value));
  }
  assert(await editor.getByLabel('Скрыть от игроков').isChecked());
  await editor.getByText('Поставить на карту · H4').click();
  await gm.getByTitle(name + ' · H4').waitFor();
  const mob = master.latest().tokens.find(t => t.name === name);
  assert(mob?.hidden && mob.portrait && mob.stats?.note === note);
  const { id, color, portrait } = mob;
  const row = gm.locator('.list .row').filter({ hasText: name });
  const field = (key: string) => gm.getByTestId('reveal-' + key);
  async function press(key: string, on = true) {
    const control = field(key);
    assert.equal(await control.getAttribute('aria-pressed'), String(!on), key);
    await control.click();
    await control.and(gm.locator('[aria-pressed="' + on + '"]')).waitFor();
  }
  await field('toggle').click();
  await press('name', false);
  await press('portrait', false);
  assert.equal(await field('health-hidden').getAttribute('aria-pressed'), 'true');
  await field('texts').click();
  for (const [key, value] of Object.entries(texts)) await field('input-' + key).fill(value);
  await capture(gm, 'gm-texts-1366');
  await field('save').click();
  await field('save').waitFor({ state: 'hidden' });
  // The editor closes on ACK. The saved description arrives in the following
  // private view, which may be dispatched on a later browser task.
  const token = (page: typeof gm) => page.locator('.board [data-id="' + id + '"]');
  await token(gm).locator('.token-summary').filter({ hasText: texts.conditions }).waitFor({ state: 'attached' });
  assert.deepEqual(master.latest().tokens.find(t => t.id === id)?.dossier, texts);
  await gm.getByTestId('speed-open').click();
  await gm.getByTestId('condition-restrained').check();
  await gm.getByTestId('condition-exhaustion').selectOption('2');
  await gm.getByTestId('condition-fear').selectOption(leader.id);
  await gm.getByTestId('speed-save').click();
  await gm.getByTestId('speed-save').waitFor({ state: 'detached' });
  const conditions = 'Опутан · Истощение · Испуг · ' + texts.conditions;
  await token(gm).locator('.token-summary').filter({ hasText: conditions }).waitFor({ state: 'attached' });
  await token(gm).locator('.token-locked').waitFor();
  await token(gm).locator('.token-health[data-mode=exact]').waitFor();
  await token(gm).hover();
  await token(gm).locator('.token-summary').filter({ hasText: 'Состояния скрыты · Хиты скрыты' }).waitFor();
  await capture(gm, 'gm-private-1366');
  for (const page of [gm, ...pages]) {
    const ownHP = page.locator('.board [data-id="' + mira + '"] .token-health');
    if (page === sheet || page === gm) await ownHP.waitFor();
    else assert.equal(await ownHP.count(), 0);
  }
  assert.deepEqual(counts(), before, 'Editing a hidden creature notified a public client');

  const cursors = [...before];
  // Inspect every frame since the last transition, including image frames that
  // precede a view. An eventual correct re-render cannot mask an earlier leak.
  async function check(expected: Token | undefined, clients = audience) {
    await Promise.all(clients.map(async client => {
      const index = audience.indexOf(client);
      const cursor = cursors[index]!;
      const deadline = Date.now() + 5000;
      while (!client.received.slice(cursor).some(f => f.type === 'view') && Date.now() < deadline) await pause(15);
      const frames = client.received.slice(cursor);
      assert(frames.some(f => f.type === 'view'), 'Missing public update on ' + ['phone', 'sheet', 'TV'][index]);
      for (const frame of frames) {
        if (frame.type === 'image') assert(expected?.portrait && frame.hash === expected.portrait);
        else if (frame.type === 'view') assert.deepEqual(frame.view.tokens.find(t => t.id === id), expected);
      }
      const privateValues = [note, kind, '"reveal"', '"dossier"', '"stats"', '"creature"', '"revealRevision"'];
      if (!expected) privateValues.push(id);
      if (expected?.name !== name) privateValues.push(name);
      if (!expected?.portrait) privateValues.push(portrait);
      if (!expected?.enemy?.attacks) privateValues.push(attack.name, attack.damage);
      for (const key of ['defenses', 'features', 'conditions'] as const) {
        if (!expected?.enemy?.[key]) privateValues.push(texts[key]);
      }
      const wire = JSON.stringify(frames);
      assert(privateValues.every(secret => !wire.includes(secret)), 'Restricted field in public traffic');
      cursors[index] = client.received.length;
    }));
  }
  const shown: Token = { id, color, x: 7, y: 3, name: '???', kind: 'mob', portrait: null,
    figure: { size: 'medium', side: 'enemy', facing: 0 } };
  const enemy: Enemy = {};
  const card = (page: typeof gm) => page.getByTestId(page === tv ? 'enemy-tv' : 'enemy-card')
    .and(page.locator('[data-enemy-id="' + id + '"]'));
  async function reveal(key: string, on = true) {
    await press(key, on);
    if (Object.keys(enemy).length) shown.enemy = enemy;
    else delete shown.enemy;
    await check(shown);
    assert.deepEqual(master.latest().preview?.tokens.find(t => t.id === id), shown);
  }
  async function damage(amount: number, current: number) {
    const hp = row.getByTestId('health-button');
    await hp.click();
    await gm.getByTestId('health-amount').fill(String(amount));
    await gm.getByTestId('health-apply').click();
    await hp.filter({ hasText: current + '/40' }).waitFor();
  }
  await row.getByTitle('Показать', { exact: true }).click();
  await check(shown);
  // A second GM window already has the private JPEG. It must use the public
  // preview, including while the first window changes disclosure settings.
  const login = master.sent.find(c => c.type === 'login');
  assert(login);
  const reviewer = await gm.context().browser()!.newPage({ viewport: { width: 1366, height: 768 } });
  reviewer.setDefaultTimeout(8000);
  await reviewer.goto(new URL('/gm#' + login.key, gm.url()).href);
  await reviewer.locator('.list .row[data-token-id="' + id + '"] .person').click();
  await reviewer.getByTestId('presentation-open').click();
  const show = reviewer.getByTestId('presentation-editor');
  const preview = show.getByTestId('presentation-preview-image');
  const submit = show.getByTestId('presentation-submit');
  await show.waitFor();
  assert.equal(await preview.count(), 0);
  assert(await submit.isDisabled());
  assert.equal(await show.getByText(name, { exact: true }).count(), 0);
  for (const page of pages) {
    await page.getByTitle('??? · H4').waitFor();
    assert.equal(await token(page).locator('img').count(), 0);
    assert.equal(await token(page).locator('.condition-ring, .token-health, .token-locked').count(), 0);
    assert.equal(await page.getByTestId('reveal-toggle').count(), 0);
    if (page === tv) continue;
    await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(page, 7, 3);
    await card(page).waitFor();
    assert.equal(await card(page).getByTestId('enemy-hp').count(), 0);
  }
  enemy.hp = { mode: 'status', value: 'whole' };
  await reveal('health-status');
  await damage(9, 31);
  enemy.hp.value = 'wounded';
  await check(shown);
  await gm.getByTestId('defeat').click();
  shown.defeated = true;
  enemy.hp.value = 'defeated';
  await check(shown);
  await gm.getByTestId('defeat').click();
  delete shown.defeated;
  enemy.hp.value = 'wounded';
  await check(shown);
  await gm.getByText('Передать ход', { exact: true }).click();
  await check(shown);
  await tv.getByTestId('enemy-strip').waitFor();
  for (const page of pages) {
    await card(page).getByTestId('enemy-hp').filter({ hasText: /ранен/i }).waitFor();
    assert.equal(await token(page).locator('.token-health').count(), 0);
  }
  await capture(tv, 'tv-wounded-1920');
  enemy.hp = { mode: 'bar', percent: 80 };
  await reveal('health-bar');
  for (const page of pages) {
    const bar = card(page).getByRole('meter');
    await bar.waitFor();
    assert.equal(await bar.getAttribute('aria-valuenow'), '80');
    const fill = token(page).locator('.token-health[data-mode=bar] > span');
    await fill.waitFor();
    assert.equal(await fill.evaluate(el => el.style.width), '80%');
    assert.equal(await fill.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el.parentElement!).position), 'absolute');
    assert.doesNotMatch((await token(page).getAttribute('aria-description'))!, /31\/40|Испуг|Опутан/);
  }
  await capture(tv, 'tv-coarse-bar-1920');
  // The GM has exact HP and knows the cause of fear. Its embedded broadcast
  // frame must use only the coarse health projection, just like the real TV.
  await gm.getByTestId('broadcast-preview').click();
  const frame = gm.getByTestId('broadcast-preview-frame').contentFrame();
  const piece = frame.locator('.board [data-id="' + id + '"]');
  await piece.locator('.token-health[data-mode=bar]').waitFor();
  assert.equal(await piece.getAttribute('aria-description'), await token(tv).getAttribute('aria-description'));
  assert.equal(await frame.locator('.board .token-locked, .board .token-summary, .board .condition-ring').count(), 0);
  assert.equal(await frame.locator('.board .token-health').count(), 1);
  await gm.keyboard.press('Escape');
  await gm.getByTestId('broadcast-dialog').waitFor({ state: 'detached' });
  const bar = counts();
  // 31/40 and 30/40 have the same coarse bar. No private damage notification.
  await damage(1, 30);
  assert.deepEqual(counts(), bar);
  enemy.hp = { mode: 'exact', current: 30, max: 40 };
  await reveal('health-exact');
  for (const page of pages) {
    await card(page).getByTestId('enemy-hp').filter({ hasText: /30\s*\/\s*40/ }).waitFor();
    const fill = token(page).locator('.token-health[data-mode=exact] > span');
    await fill.waitFor();
    assert.equal(await fill.evaluate(el => el.style.width), '75%');
  }

  shown.portrait = portrait;
  await reveal('portrait');
  await show.getByTestId('presentation-portraits').getByRole('button', { name: '???', exact: true }).click();
  await preview.waitFor();
  assert(await submit.isEnabled());
  for (const client of audience) {
    assert.equal(client.received.filter(f => f.type === 'image' && f.hash === portrait).length, 1);
  }
  for (const page of pages) await token(page).locator('img[src^="data:image/"]').waitFor();
  shown.name = name;
  await reveal('name');
  enemy.ac = 18;
  await reveal('ac');
  enemy.defenses = texts.defenses;
  await reveal('defenses');
  enemy.conditions = conditions;
  await reveal('conditions');
  await token(gm).locator('.token-locked').waitFor({ state: 'detached' });
  enemy.speeds = { walk: 35, fly: 55 };
  await reveal('speeds');
  enemy.features = texts.features;
  await reveal('features');
  enemy.attacks = [attack];
  await reveal('attacks');
  for (const page of pages) {
    await page.getByTitle(name + ' · H4').waitFor();
    await token(page).locator('.condition-ring[data-condition=effect]').waitFor();
    assert((await token(page).getAttribute('aria-description'))?.includes(conditions));
    const detail = card(page);
    await detail.getByTestId('enemy-ac').filter({ hasText: '18' }).waitFor();
    await detail.getByTestId('enemy-speeds').filter({ hasText: '55' }).waitFor();
    await detail.getByTestId('enemy-attacks').filter({ hasText: attack.name }).waitFor();
    for (const [key, value] of Object.entries(texts)) await detail.getByTestId('enemy-' + key).filter({ hasText: value }).waitFor();
    await capture(page, page === tv ? 'tv-all-1920' : page === sheet ? 'sheet-all-800' : 'phone-all-800');
  }
  await capture(gm, 'gm-reveal-1366');
  for (const key of ['attacks', 'conditions', 'features', 'speeds', 'ac', 'defenses'] as const) {
    delete enemy[key];
    await reveal(key, false);
    for (const page of pages) await card(page).getByTestId('enemy-' + key).waitFor({ state: 'detached' });
  }
  delete enemy.hp;
  await reveal('health-hidden');
  await token(gm).locator('.token-locked').waitFor();
  for (const page of pages) {
    await token(page).locator('.token-health, .condition-ring').waitFor({ state: 'detached' });
    assert.doesNotMatch((await token(page).getAttribute('aria-description'))!, /Опутан|Испуг|инеем|Хиты/);
  }
  shown.name = '???';
  await reveal('name', false);
  shown.portrait = null;
  await reveal('portrait', false);
  await show.getByText(/портрет больше недоступен/).waitFor();
  assert.equal(await preview.count(), 0);
  assert(await submit.isDisabled());
  await reviewer.keyboard.press('Escape');
  await show.waitFor({ state: 'detached' });
  for (const page of pages) {
    await page.getByTitle('??? · H4').waitFor();
    await token(page).locator('img').waitFor({ state: 'detached' });
    await card(page).getByText('???', { exact: true }).waitFor();
    assert.equal(await card(page).locator('img').count(), 0);
    assert.equal(await card(page).getByTestId('enemy-hp').count(), 0);
    assert(!(await page.locator('body').innerText()).includes(name));
  }
  // Neither a changed secret dossier nor a hidden HP change should prompt
  // the audience to infer that the GM just edited the figure.
  const privateEdit = counts();
  await field('texts').click();
  await field('input-defenses').fill('Туманный барьер');
  await field('save').click();
  await field('save').waitFor({ state: 'hidden' });
  await damage(2, 28);
  assert.deepEqual(counts(), privateEdit);
  // A fresh TV connection must not receive the previously released image.
  await tv.reload();
  await tv.getByTitle('??? · H4').waitFor();
  await check(shown, [display]);
  await row.getByTitle('Скрыть', { exact: true }).click();
  await check(undefined);
  for (const page of pages) {
    await token(page).waitFor({ state: 'detached' });
    await card(page).waitFor({ state: 'detached' });
  }
  await row.getByTitle('Показать', { exact: true }).waitFor();
  const privateMob = master.latest().tokens.find(t => t.id === id);
  assert(privateMob?.hidden, 'Hidden creature missing in the GM view');
  assert.equal(privateMob.stats?.note, note);
  assert.equal(privateMob.portrait, portrait);
  assert.deepEqual(privateMob.dossier, { ...texts, defenses: 'Туманный барьер' });
  for (const client of audience) assert(!JSON.stringify(client.received).includes('Туманный барьер'));

  // A file remains a valid, deliberate handout. A caption edit in another
  // window must not silently turn the old handout back into a fresh upload.
  const letter = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#d9be99' } }).png().toBuffer();
  await gm.getByTestId('presentation-open').click();
  await gm.getByTestId('presentation-file').setInputFiles({ name: 'letter.png', mimeType: 'image/png', buffer: letter });
  await gm.getByTestId('presentation-submit').click();
  await tv.getByTestId('presentation-image').waitFor();
  await reviewer.getByTestId('presentation-status').waitFor();
  await reviewer.getByTestId('presentation-open').click();
  await preview.waitFor();
  await show.getByTestId('presentation-caption').fill('Письмо');
  assert(await submit.isEnabled());
  await gm.getByTestId('presentation-clear').click();
  await show.getByText(/Показ на ТВ изменился/).waitFor();
  assert.equal(await preview.count(), 0);
  assert(await submit.isDisabled());
  await reviewer.close();
});
console.log('Выборочное раскрытие, закрытие и скрытие проверены у ГМ, на телефоне, в листе и на ТВ.');
