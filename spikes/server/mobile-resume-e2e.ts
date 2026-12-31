/** node spikes/server/mobile-resume-e2e.ts [standalone sheet build] [--loopback] · §13 */
import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { on } from 'node:events';
import { resolve } from 'node:path';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { WebSocket } from 'ws';
import { registerTable } from '@vtt/server/table.ts';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';
import { DATA, ensureDir } from './paths.ts';
import { withOfflinePwa } from './pwa-fixture.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { heroNameField, heroTitle, openTable } from './sheet-page.ts';
import { atTable, battleHitPoints, heroMark, myTurn, until } from './hud.ts';

const dist = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname, '../../../work/pwa-release-dist');
await withOfflinePwa(dist, async ({ warm, cold, origin, url, address }) => {
  // Create the only save while the HTTPS site is still reachable.
  await warm.getByRole('button', { name: /Новый персонаж/ }).tap();
  await warm.getByRole('button', { name: /открыть обычный редактор/ }).tap();
  await heroNameField(warm).fill('Лада');
  await warm.getByRole('button', { name: 'Готово', exact: true }).first().tap();
  await heroTitle(warm, 'Лада').waitFor();
  const character = await warm.evaluate<string>('JSON.parse(localStorage.getItem("dnd-sheet-v1")).state.currentId');
  assert(character);
  const page = await cold();
  const sent: Command[] = [];
  const views: View[] = [];
  const errors: Error[] = [];
  let navigations = 0;
  // Dialogs of the sheet add steps to the browser history. Only a new document is a reload.
  page.on('domcontentloaded', () => navigations++);
  page.on('pageerror', e => errors.push(e));
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => sent.push(JSON.parse(String(payload))));
    socket.on('framereceived', ({ payload }) => {
      const msg: Response = JSON.parse(String(payload));
      if (msg.type === 'view') views.push(msg.view);
      if (msg.type === 'reject') errors.push(Error(msg.reason));
    });
  });

  const app = Fastify();
  await app.register(websocket);
  const sockets: WebSocket[] = [];
  app.websocketServer.on('connection', (socket, req) => {
    if (req.url === '/api/table' && req.headers.origin === origin) sockets.push(socket);
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let duringUpgrade: (() => void) | undefined;
  let attempts = 0;
  app.addHook('preValidation', async req => {
    if (!duringUpgrade || !req.ws || req.url !== '/api/table' || req.headers.origin !== origin) return;
    if (++attempts === 1) {
      duringUpgrade();
      await held;
    } else release();
  });
  const key = registerTable(app, ':memory:', () => table);
  const table = await app.listen({ host: address, port: 0 });
  const gm = await app.injectWS('/api/table');
  const send = (cmd: Command) => gm.send(JSON.stringify(cmd));
  try {
    const welcome = on(gm, 'message', { signal: AbortSignal.timeout(3000) });
    send({ type: 'login', key });
    let code: string | undefined;
    for await (const [raw] of welcome) {
      const frame: Response = JSON.parse(String(raw));
      if (frame.type === 'view') { code = frame.view.invite?.slice(-4); break; }
    }
    assert(code);
    await openTable(page);
    await page.getByTestId(testId('sheet-address')).fill(table);
    await page.getByTestId(testId('sheet-code')).fill(code);
    await battlePhone(page);
    await page.getByTestId(testId('sheet-join')).tap();
    await atTable(page);
    const id = views.at(-1)?.self;
    assert(id);
    send({ type: 'turn', id });
    await myTurn(page).waitFor();
    const hero = () => views.at(-1)?.tokens.find(t => t.id === id);
    const before = hero()?.actions;
    assert(before && !before.bonus);

    // Wait until the card has opened and the mark is reachable. Only the next, real tap
    // belongs to the recovery interval. A trial tap must not spend the bonus action.
    const bonus = await heroMark(page, 'bonus');
    await bonus.tap({ trial: true });
    const mark = await bonus.boundingBox();
    assert(mark);
    assert.deepEqual(sent.map(c => c.type), ['join']);
    // Lose all server replies to this one OPEN connection, including the
    // acknowledgement and committed view. The browser must retire it itself.
    const silent = sockets.at(-1)!;
    const lost: Response[] = [];
    silent.send = data => { lost.push(JSON.parse(String(data))); };
    assert.equal(silent.readyState, silent.OPEN);
    const start = performance.now();
    await page.touchscreen.tap(mark.x + mark.width / 2, mark.y + mark.height / 2);
    await until(() => hero()?.actions?.bonus, 'бонусное действие отмечено');
    const recovered = performance.now() - start;
    assert(recovered < 3000, 'Потеря подтверждения, мс ' + Math.ceil(recovered));
    assert(await myTurn(page).isVisible(), 'После повтора не виден конец хода');
    assert(lost.some(r => r.type === 'ack'));
    assert(lost.some(r => r.type === 'view' && r.view.tokens.some(t => t.id === id && t.actions?.bonus)));
    assert(hero()?.actions?.bonus && hero()?.actions?.revision === before.revision + 1);
    // The unanswered command goes out again with its identifier. The server
    // answers from the first attempt: the revision above has grown by one.
    assert.deepEqual(sent.map(c => c.type), ['join', 'action', 'login', 'action']);
    assert.deepEqual(sent[3], sent[1]);

    // The first upgrade after returning stalls. A GM edit made while it is
    // pending distinguishes the new live view from the on-screen checkpoint.
    const current = hero()!;
    const hp = current.health;
    assert(hp && hp.current > 1 && !hp.temp);
    duringUpgrade = () => send({ type: 'health', id, revision: current.healthRevision ?? 0,
      change: { kind: 'damage', amount: 1 } });
    await battleHitPoints(page, hp.current).waitFor();
    const resume = performance.now();
    await page.evaluate("window.dispatchEvent(new Event('online'))");
    await battleHitPoints(page, hp.current - 1).waitFor({ timeout: 3000 });
    await myTurn(page).waitFor({ timeout: 3000 });
    const elapsed = performance.now() - resume;
    assert(elapsed < 3000, 'Возврат после зависшего подключения превысил 3 с');
    assert(attempts >= 2 && hero()?.actions?.bonus);
    assert.equal(hero()?.health?.current, hp.current - 1);
    assert.deepEqual(hero()?.actions, current.actions);
    assert(views.every(v => v.self === id && v.sheet?.characterId === character));
    assert.deepEqual(sent.map(c => c.type), ['join', 'action', 'login', 'action', 'login']);
    assert.equal(navigations, 0);
    assert.equal(page.url(), url);
    assert.deepEqual(errors, []);
    console.log('HTTPS PWA · потеря ответа, мс', Math.ceil(recovered), '· повтор после зависшего подключения, мс', Math.ceil(elapsed));
  } finally {
    release();
    gm.terminate();
    await app.close();
  }
}, process.argv.includes('--loopback') ? ensureDir(resolve(DATA, 'pwa-loopback')) : undefined);
