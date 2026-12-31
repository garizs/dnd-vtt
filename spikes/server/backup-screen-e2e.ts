// node spikes/server/backup-screen-e2e.ts [--web-dist packages/web/dist] [--shots <папка>]
// Сохранения глазами ГМа: сохранить с названием, вернуться и передумать, отдельная кампания, вторая папка, другой компьютер.
import assert from 'node:assert/strict';
import { globSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '@vtt/server';
import { testId, type TestId } from '@vtt/shared/table/test-ids.ts';
import { find, shows } from './find.ts';
import { args, DATA, ensureDir } from './paths.ts';
import { Seat } from './seat.ts';

const flags = args();
const root = typeof flags['web-dist'] === 'string' ? resolve(flags['web-dist']) : resolve(import.meta.dirname, '../../packages/web/dist');
const shots = ensureDir(typeof flags.shots === 'string' ? resolve(flags.shots) : join(DATA, 'backup-screen'));
const temporary = mkdtempDisposableSync(join(tmpdir(), 'vtt-saves-'));
const second = join(temporary.path, 'Вторая папка');
const errors: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const size = { width: 1366, height: 768 }, hero = 'Мира', name = 'Перед драконом';

async function until(what: string, ready: () => boolean | undefined) {
  for (const end = Date.now() + 20_000; !ready(); await new Promise(done => setTimeout(done, 50))) assert(Date.now() < end, what);
}
/** Стол на своей базе и окно ГМа, открытое одноразовым адресом программы. */
async function open(folder: string) {
  const table = await createApp({ db: join(ensureDir(join(temporary.path, folder)), 'rehearsal.sqlite'), root, port: 0 });
  const gm = await browser.newPage({ viewport: size, locale: 'ru-RU' });
  gm.setDefaultTimeout(8000);
  gm.on('pageerror', error => errors.push(error.name));
  const ticket = table.launch();
  await gm.goto(ticket);
  const at = (id: TestId) => gm.getByTestId(testId(id));
  return {
    table, gm, ticket, at,
    /** Снимок без разъехавшегося окна. */
    async shot(file: string) {
      const window = gm.getByRole('dialog').last();
      if (await window.count()) assert(await window.evaluate(el => el.scrollWidth - el.clientWidth) <= 1, file);
      assert(await gm.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), file);
      await gm.screenshot({ path: join(shots, file + '.png'), animations: 'disabled' });
    },
    async close() {
      await gm.close();
      await table.app.close();
    },
  };
}

try {
  const home = await open('Стол'), { table, gm, at } = home;
  const master = new Seat(table.origin), player = new Seat(table.origin);
  try {
    // Пустая программа спрашивает про другой компьютер один раз.
    await at('campaign-folder').waitFor();
    await home.shot('fresh');
    await gm.getByRole('button', { name: 'Начать новую' }).click();

    await master.send({ type: 'login', key: table.gm });
    const seat = await player.send({ type: 'join', code: master.view.invite!.slice(-4), name: hero, speed: 30, color: '#68dcca' });
    const id = player.view.self!, me = (view = player.view) => view.tokens.find(token => token.id === id);
    const hp = () => me()?.health?.current;
    await master.send({ type: 'health', id, revision: me(master.view)!.healthRevision ?? 0, change: { kind: 'set', max: 24, current: 24, temp: 0 } });
    await master.send({ type: 'turn', id });
    assert.equal(master.view.initiative?.round, 1);

    // Отметка → «Сохранить» с названием → строка в списке, посреди хода игрока.
    await shows(gm, 'saves-open', /^\d\d:\d\d$/).waitFor({ timeout: 30_000 });
    await at('saves-open').click();
    await at('saves-name').fill(name);
    await at('saves-now').click();
    await shows(gm, 'saves-status', 'Сохранено').waitFor();
    const own = find(gm, 'saves-row', { kind: 'own' }).filter({ hasText: name }).filter({ hasText: hero + ' 24/24' });
    await own.click();
    await at('saves-return').waitFor();
    await home.shot('copy');

    // Игра ушла вперёд, и окно говорит, что изменится.
    await master.send({ type: 'health', id, revision: me(master.view)!.healthRevision!, change: { kind: 'damage', amount: 12 } });
    while (master.view.initiative!.round === 1) await master.send({ type: 'advance', id: master.view.turn!, revision: master.view.initiative!.revision });
    await until('Игрок не увидел урон', () => hp() === 12);
    await at('saves-return').click();
    const question = gm.getByRole('dialog').filter({ has: at('saves-confirm') });
    await question.filter({ hasText: 'Будет раунд 1' }).filter({ hasText: hero + ': 12 → 24 из 24' }).waitFor();
    await home.shot('restore');
    await at('saves-confirm').click();
    await until('Игра не вернулась', () => hp() === 24 && player.view.initiative?.round === 1);
    await at('saves-window').waitFor({ state: 'detached' });

    // Передумали: прежняя игра лежит в «Перед возвратом».
    await at('saves-open').click();
    await find(gm, 'saves-row', { kind: 'return' }).filter({ hasText: 'Перед возвратом' }).click();
    await at('saves-return').click();
    await at('saves-confirm').click();
    await until('Возврат не отменился', () => hp() === 12 && player.view.initiative?.round === 2);
    assert.equal(player.view.self, id);

    // Отдельная кампания из той же точки, нынешняя цела.
    await at('saves-window').waitFor({ state: 'detached' });
    await at('saves-open').click();
    await own.click();
    await at('saves-apart').click();
    await until('В отдельной кампании не та точка', () => me(master.view)?.health?.current === 24 && master.view.campaign?.id !== 'home');
    const apart = master.view.campaign!;
    assert.match(apart.name, /^Первая кампания · /);
    await at('saves-window').waitFor({ state: 'detached' });
    // Список кампаний открывается из «Стола», посреди боя тоже.
    await gm.locator('[data-part=table-menu]').click();
    await gm.locator('[data-part=table-list]').filter({ hasText: apart.name }).waitFor();
    await gm.locator('[data-part=table-campaigns]').click();
    await shows(gm, 'campaign-select', 'Первая кампания').click();
    await at('campaign-confirm').click();
    await until('Прежняя кампания изменилась', () => hp() === 12 && player.view.initiative?.round === 2);

    // Вторая папка получает всё, что есть: обе кампании.
    await at('saves-open').click();
    const place = gm.locator('details').filter({ has: at('saves-second') });
    await place.locator('summary').click();
    await at('saves-second').fill(second);
    await at('saves-second').press('Enter');
    await place.filter({ hasText: second }).filter({ hasText: 'Всё скопировано' }).waitFor({ timeout: 30_000 });
    await at('saves-second').scrollIntoViewIfNeeded();
    await home.shot('second');
    for (const game of ['home', apart.id]) assert(globSync(join(second, '*', '*', game, '*.point')).length, 'Нет копий ' + game);
    await gm.keyboard.press('Escape');

    // Сохранения и пути есть только в окне ГМа. Использованный адрес входа никого не пускает.
    const stranger = await browser.newPage();
    for (const path of [table.origin + '/gm', home.ticket, table.origin + '/display']) {
      await stranger.goto(path);
      await stranger.locator('#root > *').first().waitFor({ state: 'attached' });
      assert.equal(await stranger.getByTestId(testId('saves-open')).count(), 0);
      assert(!(await stranger.locator('body').innerText()).includes(temporary.path));
    }
    for (const key of ['', seat.type === 'ack' && seat.key]) {
      const answer = await stranger.request.get(table.origin + '/api/table/saves?game=home', key ? { headers: { authorization: 'Bearer ' + key } } : {});
      assert([401, 403].includes(answer.status()));
      assert(!(await answer.text()).includes(temporary.path));
    }
    await stranger.close();
  } catch (error) {
    await gm.screenshot({ path: join(shots, 'failure.png') });
    throw error;
  } finally {
    master.close();
    player.close();
    await home.close();
  }

  // Другой компьютер: у него есть только вторая папка.
  const other = await open('Другой компьютер');
  try {
    await other.at('campaign-folder').fill(second);
    await other.at('campaign-folder').press('Enter');
    const found = other.at('campaign-found');
    await found.nth(1).waitFor();
    assert.equal(await found.count(), 2);
    await other.shot('found');
    await other.gm.getByRole('button', { name: 'Открыть: Первая кампания', exact: true }).click();
    // Бой не закончен: кампания открывается сразу посреди него.
    await other.gm.locator('[data-part=round][role=img]').waitFor();
    const master = new Seat(other.table.origin);
    try {
      await master.send({ type: 'login', key: other.table.gm });
      const { tokens, initiative, campaign } = master.view;
      assert.match(campaign!.name, /^Первая кампания/);
      assert.equal(tokens.find(token => token.name === hero)?.health?.current, 12);
      assert.equal(initiative?.round, 2);
    } finally { master.close(); }
    await other.shot('moved');
  } catch (error) {
    await other.gm.screenshot({ path: join(shots, 'failure.png') });
    throw error;
  } finally { await other.close(); }

  assert.deepEqual(errors, []);
  const evidence = { viewport: size, saved: name, returned: true, undone: true, isolated: true, secondFolder: true, movedByFolder: true, deniedAnonymous: true, errors };
  writeFileSync(join(shots, 'screen.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence));
} finally {
  await browser.close();
  temporary.remove();
}
