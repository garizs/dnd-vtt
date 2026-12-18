/** node spikes/server/mobile-resume-e2e.ts [standalone sheet build] · §13 */
import { battlePhone } from './battle-phone.ts';
import { hud } from './hud.ts';
import { strict as assert } from 'node:assert';
import { on } from 'node:events';
import { resolve } from 'node:path';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import type { WebSocket } from 'ws';
import { registerTable } from '@vtt/server/table.ts';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';
import { withOfflinePwa } from './pwa-fixture.ts';

const dist = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname, '../../../work/pwa-release-dist');
await withOfflinePwa(dist, async ({ warm, cold, origin, url, address }) => {
  // Create the only save while the HTTPS site is still reachable.
  await warm.getByRole('button', { name: /Новый персонаж/ }).tap();
  await warm.getByRole('button', { name: /открыть обычный редактор/ }).tap();
  await warm.locator('label:has-text("Имя персонажа") + input').fill('Лада');
  await warm.getByRole('button', { name: 'Готово', exact: true }).first().tap();
  await warm.locator('.topbar').getByText('Лада', { exact: true }).waitFor();
  const character = await warm.evaluate<string>('JSON.parse(localStorage.getItem("dnd-sheet-v1")).state.currentId');
  assert(character);
  const page = await cold();
  const sent: Command[] = [];
  const views: View[] = [];
  const errors: Error[] = [];
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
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
    await page.getByTestId('sheet-open-session').tap();
    await page.getByTestId('sheet-address').fill(table);
    await page.getByTestId('sheet-code').fill(code);
    await battlePhone(page);
    await page.getByTestId('sheet-join').tap();
    await page.getByTestId('sheet-connected').waitFor();
    const id = views.at(-1)?.self;
    assert(id);
    send({ type: 'turn', id });
    await hud(page, 'turn');
    const turn = page.locator('.session-turn');
    const bonus = turn.getByText('Бонус', { exact: true });
    const ready = turn.locator('button:enabled').filter({ hasText: /^Действие$/ });
    await ready.waitFor();
    const hero = () => views.at(-1)?.tokens.find(t => t.id === id);
    const before = hero()?.actions;
    assert(before && !before.bonus);

    // Lose all server replies to this one OPEN connection, including the
    // acknowledgement and committed view. The browser must retire it itself.
    const silent = sockets.at(-1)!;
    const lost: Response[] = [];
    silent.send = data => { lost.push(JSON.parse(String(data))); };
    assert.equal(silent.readyState, silent.OPEN);
    const start = performance.now();
    await bonus.tap();
    const spent = turn.getByText('Бонус ✓', { exact: true });
    await spent.waitFor({ timeout: 3000 });
    const recovered = performance.now() - start;
    assert(recovered < 3000 && await ready.isVisible() && await spent.isDisabled());
    assert(lost.some(r => r.type === 'ack'));
    assert(lost.some(r => r.type === 'view' && r.view.tokens.some(t => t.id === id && t.actions?.bonus)));
    assert(hero()?.actions?.bonus && hero()?.actions?.revision === before.revision + 1);
    assert.deepEqual(sent.map(c => c.type), ['join', 'action', 'login']);

    // The first upgrade after returning stalls. A GM edit made while it is
    // pending distinguishes the new live view from the on-screen checkpoint.
    const current = hero()!;
    const hp = current.health;
    assert(hp && hp.current > 1 && !hp.temp);
    duringUpgrade = () => send({ type: 'health', id, revision: current.healthRevision ?? 0,
      change: { kind: 'damage', amount: 1 } });
    // The turn drawer covers the HP button. Observe the live update on the map.
    await hud(page, 'map');
    const health = page.getByTestId('hud-hp');
    await health.getByText(String(hp.current), { exact: true }).waitFor();
    const resume = performance.now();
    await page.evaluate("window.dispatchEvent(new Event('online'))");
    await health.getByText(String(hp.current - 1), { exact: true }).waitFor({ timeout: 3000 });
    await hud(page, 'turn');
    await ready.waitFor({ timeout: 3000 });
    const elapsed = performance.now() - resume;
    assert(elapsed < 3000, 'Возврат после зависшего подключения превысил 3 с');
    assert(attempts >= 2 && await spent.isDisabled());
    assert.equal(hero()?.health?.current, hp.current - 1);
    assert.deepEqual(hero()?.actions, current.actions);
    assert(views.every(v => v.self === id && v.sheet?.characterId === character));
    assert.deepEqual(sent.map(c => c.type), ['join', 'action', 'login', 'login']);
    assert.equal(navigations, 0);
    assert.equal(page.url(), url);
    assert.deepEqual(errors, []);
    console.log('HTTPS PWA · потеря ответа, мс', Math.ceil(recovered), '· повтор после зависшего подключения, мс', Math.ceil(elapsed));
  } finally {
    release();
    gm.terminate();
    await app.close();
  }
});
