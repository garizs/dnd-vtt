/** node spikes/server/repeat-e2e.ts — обрыв посреди команды на телефоне и у мастера, герой на нуле хитов.
 * Клиент собирает Vite на ходу, готовая сборка не нужна. */
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import { createServer } from 'vite';
import { registerTable } from '@vtt/server/table.ts';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { figure } from './find.ts';
import { until } from './hero-live.ts';
import { chooseFigure, handTurn, hands, passTurn } from './master.ts';
import { clickAt } from './prep-hand-live.ts';
import { atTable, guestAct, guestSpent, guestTile, myTurn } from './hud.ts';
import { args, DATA, ensureDir } from './paths.ts';

const out = ensureDir(resolve(String(args().out ?? resolve(DATA, 'repeat-e2e'))));
const app = Fastify();
await app.register(websocket);
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const web = await createServer({
  root: resolve(import.meta.dirname, '../../packages/web'), configFile: false, logLevel: 'error', appType: 'mpa',
  cacheDir: resolve(out, 'vite'),
  server: { host: '127.0.0.1', port: 0, hmr: false, proxy: { '/api': { target: origin, ws: true } } },
  plugins: [{
    name: 'table-pages',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (/^\/(?:gm|play|display)$/.test(req.url ?? '')) req.url = '/table.html';
        next();
      });
    },
  }],
});
await web.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors: Error[] = [];

/** Один обрыв на ближайшую игровую команду: кадр не дошёл до стола либо ответ не дошёл до экрана. */
type Loss = 'request' | 'reply';
async function open(path: string, options: Parameters<typeof browser.newPage>[0]) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e));
  const sent: (Command & { requestId?: string })[] = [];
  const views: View[] = [];
  let loss: Loss | undefined;
  await page.routeWebSocket(/\/api\/table$/, ws => {
    const server = ws.connectToServer();
    let cut = false;
    ws.onMessage(message => {
      const cmd: Command = JSON.parse(String(message));
      sent.push(cmd);
      if (cmd.type !== 'login' && loss) {
        cut = true;
        const lost = loss;
        loss = undefined;
        if (lost === 'request') { void ws.close(); void server.close(); return; }
      }
      server.send(message);
    });
    server.onMessage(message => {
      // The table has committed. Neither the ack nor the new view arrives.
      if (cut) { void ws.close(); void server.close(); return; }
      const response: Response = JSON.parse(String(message));
      if (response.type === 'view') views.push(response.view);
      if (response.type === 'reject') errors.push(Error(response.reason));
      ws.send(message);
    });
  });
  // Сокет здесь подставной, и страница о нём не сообщает: последнее, что прислал стол, берём там же, где рвём связь.
  const stand = hands(page, { origin, key });
  Object.defineProperty(stand.gm.ear, 'view', { get: () => views.at(-1), set() {} });
  await page.goto(web.resolvedUrls!.local[0] + path);
  return { page, stand, sent, lose: (kind: Loss) => { loss = kind; }, latest: () => views.at(-1)! };
}
const capture = (page: Page, name: string) => page.screenshot({ path: resolve(out, name + '.png'), animations: 'disabled' });

try {
  const gm = await open('gm#' + key, { viewport: { width: 1366, height: 768 } });
  await gm.page.getByTestId(testId('next-gm')).waitFor();
  const code = gm.latest().invite!.slice(-4);
  const phone = await open('play', { ...devices['Pixel 7'], viewport: { width: 844, height: 390 }, deviceScaleFactor: 1 });
  await phone.page.getByTestId(testId('return-code')).fill(code);
  await phone.page.getByTestId(testId('figure-form-name')).fill('Лия');
  await phone.page.getByTestId(testId('figure-form-speed')).fill('30');
  await phone.page.getByTestId(testId('figure-form-save')).tap();
  await atTable(phone.page);
  const hero = phone.latest().self!, part = (name: string) => gm.page.locator(`[data-part=${name}]`);
  await handTurn(gm.stand, 'Лия');
  await myTurn(phone.page).waitFor();

  // Игрок: одна команда до сервера не дошла, у другой потерян ответ.
  const own = () => gm.latest().tokens.find(t => t.id === hero)!;
  for (const [kind, button, spent] of [['request', 'bonus', () => own().actions!.bonus],
    ['reply', 'action', () => own().actions!.action === 'used']] as const) {
    const revision = own().actions!.revision;
    phone.lose(kind);
    await guestAct(phone.page, button);
    await guestSpent(phone.page, button, true);
    assert(spent());
    assert.equal(own().actions!.revision, revision + 1, 'Команда выполнена дважды');
    const copies = phone.sent.filter(c => c.requestId && c.requestId === phone.sent.findLast(c => c.type === 'action')!.requestId);
    assert.equal(copies.length, 2);
    assert.deepEqual(copies[0], copies[1]);
  }

  // Мастер ставит моба посреди боя: ответ потерян либо команда не дошла, моб всё равно один.
  for (const [kind, cell] of [['reply', { x: 9, y: 6 }], ['request', { x: 11, y: 6 }]] as const) {
    const add = part('add-mob'), here = () => gm.latest().tokens.filter(t => t.x === cell.x && t.y === cell.y);
    await add.click();
    const search = part('add-list').locator('input').first();
    await search.fill('Волк');
    await part('add-list').locator('[data-id=wolf]').waitFor();
    await search.press('Enter');
    await add.and(gm.page.locator('[aria-pressed=true]')).waitFor();
    gm.lose(kind);
    await clickAt(gm.stand.gm, gm.page.getByTestId(testId('next-gm')), cell);
    await until('моб на столе', () => here().length);
    await add.and(gm.page.locator('[aria-pressed=false]')).waitFor();
    assert.equal(here().length, 1);
    await figure(phone.page, { id: here()[0]!.id }).waitFor();
  }
  const added = gm.sent.filter(c => c.type === 'add');
  assert.deepEqual([added.length, new Set(added.map(c => c.requestId)).size], [4, 2]);

  // Герой на нуле: телефон объясняет, почему кнопок нет, стол бросает один спасбросок за ход.
  await (await chooseFigure(gm.stand, 'Лия')).locator('[data-part=exact]').click();
  await part('exact-max').fill('20');
  await part('exact-current').fill('0');
  await part('exact-save').click();
  await until('Лия на нуле', () => own().health?.current === 0);
  await guestTile(phone.page, 'action').waitFor({ state: 'detached' });
  await capture(phone.page, 'down-phone');
  // В бою спасбросок один, в начале хода, и бросает его стол (PHB 2014 с. 197).
  assert.equal(own().deathRoll, undefined);
  for (let n = 0; n < 6 && own().deathRoll === undefined; n++) await passTurn(gm.stand);
  assert(own().deathRoll! >= 1 && gm.latest().turn === hero, 'Спасбросок не в начале своего хода');
  if (own().deathRoll !== 20) assert.equal(await part('death-save').count(), 0, 'Второй спасбросок в тот же ход');
  await capture(gm.page, 'down-gm');

  assert.deepEqual(errors, []);
  console.log('Обрывы до стола и после него: повтор с тем же номером, без потерь и двойников. Снимки в', out);
} finally {
  await browser.close();
  await web.close();
  await app.close();
}
