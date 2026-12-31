/** Built table, isolated campaign, synthetic addresses and a loopback-only HTTP/WS proxy. */
import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Locator, type Page, type WebSocket } from 'playwright';
import sharp from 'sharp';
import type { Response, View } from '@vtt/shared/table/protocol.ts';
import { registerTable } from '@vtt/server/table.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { find } from './find.ts';
import { until } from './hero-live.ts';

const jsQR: typeof import('jsqr').default = createRequire(import.meta.url)('jsqr');
const ethernet = 'http://192.168.87.20:8080';
const wifi = 'http://192.168.87.21:8080';
const addresses = [{ origin: ethernet, label: 'Ethernet (стенд)' }, { origin: wifi, label: 'Wi-Fi (стенд)' }];
const allowed = new Set(addresses.map(a => new URL(a.origin).host));
const api = '/api/table/readiness';
const screens = ensureDir(resolve(DATA, 'readiness-e2e'));
const app = Fastify({
  rewriteUrl(req) {
    const target = req.url!;
    if (target.startsWith('/')) return target;
    const url = new URL(target);
    return allowed.has(url.host) ? url.pathname + url.search : '/unknown-address';
  },
});
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket);
const key = registerTable(app, ':memory:', () => addresses);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });

// Chromium uses CONNECT for WebSockets even over plain HTTP. Both simulated
// adapters terminate at this exact same ephemeral server, never at the named host.
app.server.on('connect', (request, client, head) => {
  if (!allowed.has(request.url!)) return client.destroy();
  const local = connect(Number(new URL(origin).port), '127.0.0.1', () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head.length) local.write(head);
    local.pipe(client).pipe(local);
  });
  local.on('error', () => client.destroy());
  client.on('error', () => local.destroy());
  client.on('close', () => local.destroy());
  local.on('close', () => client.destroy());
});

async function scan(image: Locator) {
  const { data, info } = await sharp(await image.screenshot()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const code = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  assert(code, 'QR не читается на скриншоте');
  return code.data;
}

async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), name);
  if (name.endsWith('-1366')) {
    // Окно входа лежит поверх «Подготовки».
    const dialog = page.getByRole('dialog').last();
    assert(await dialog.evaluate(el => el.scrollHeight <= el.clientHeight + 1), name + ' clips a control');
  }
  await page.screenshot({ path: resolve(screens, name + '.png'), animations: 'disabled' });
}

function watchTable(page: Page) {
  const views: View[] = [];
  const frames: Response[] = [];
  page.on('websocket', ws => ws.on('framereceived', ({ payload }) => {
    const frame: Response = JSON.parse(payload.toString());
    frames.push(frame);
    if (frame.type === 'view') views.push(frame.view);
  }));
  return { frames, latest: () => views.at(-1)! };
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--disable-background-networking'],
});
try {
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const phone = await browser.newPage({
    ...devices['Pixel 7'], viewport: { width: 360, height: 800 }, deviceScaleFactor: 1, proxy: { server: origin },
  });
  const errors: Error[] = [];
  for (const page of [gm, tv, phone]) {
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error));
  }
  const master = watchTable(gm);
  const display = watchTable(tv);
  const sockets: { ws: WebSocket; incoming: string[]; outgoing: string[] }[] = [];
  const requests: string[] = [];
  phone.on('request', request => requests.push(request.url()));
  phone.on('websocket', ws => {
    const traffic = { ws, incoming: [] as string[], outgoing: [] as string[] };
    ws.on('framereceived', ({ payload }) => traffic.incoming.push(payload.toString()));
    ws.on('framesent', ({ payload }) => traffic.outgoing.push(payload.toString()));
    sockets.push(traffic);
  });
  await gm.goto(origin + '/gm#' + key);
  await tv.goto(origin + '/display#' + await until('ключ ТВ', () => master.latest()?.displayKey));
  const code = await tv.getByTestId(testId('invite-code')).innerText();
  assert.match(code, /^\d{4}$/);
  const initialTokens = master.latest().tokens;
  // «Проверка перед игрой» лежит поверх страницы «Игроки», и выбор сети есть на обеих.
  const chooser = gm.getByTestId(testId('invite-addresses')).last();
  const check = gm.getByTestId(testId('readiness'));
  const start = phone.getByTestId(testId('rtt-start'));
  const result = (page: Page, status: string) => find(page, 'rtt-result', { status });
  const again = gm.getByTestId(testId('readiness-repeat'));

  async function invitation(address: string, onMaster = true) {
    for (const page of onMaster ? [gm, tv] : [tv]) {
      await page.getByTestId(testId('invite-address')).filter({ hasText: address }).waitFor();
      const sheet = existsSync(resolve(WEB_DIST, 'sheet/index.html'));
      assert.equal(await scan(page.getByTestId(testId('invite-qr'))), address + (sheet ? '/sheet/?code=' : '/j/') + code);
    }
    assert.equal(await chooser.inputValue(), address);
    assert.equal(master.latest().playUrl, address + '/play');
    assert.equal(await tv.getByTestId(testId('invite-addresses')).count(), 0);
  }
  async function changeProbe(action: () => Promise<unknown>, address: string, previous?: string) {
    const issued = gm.waitForResponse(r => r.url() === origin + api && r.request().method() === 'POST');
    const dropped = previous && deletion(previous);
    await action();
    const report = await (await issued).json();
    assert.match(report.id, /^[a-f0-9]{32}$/);
    assert.deepEqual(report.problems, []);
    if (dropped) await dropped;
    const url = await scan(check.getByTestId(testId('readiness-qr')));
    assert.equal(url, address + '/check/' + report.id);
    assert(!JSON.stringify(display.frames).includes(report.id));
    return url;
  }
  async function deletion(url: string) {
    const id = new URL(url).pathname.split('/').at(-1);
    const removed = await gm.waitForResponse(r => r.url() === origin + api + '/' + id && r.request().method() === 'DELETE');
    assert.equal(removed.status(), 204);
    assert.equal((await app.inject(new URL(url).pathname)).statusCode, 404);
  }
  async function visit(url: string) {
    const response = await phone.goto(url);
    assert.equal(response?.status(), 200);
    assert.equal(phone.url(), url);
    assert.equal(response.headers()['cache-control'], 'no-store');
    assert.equal(response.headers()['referrer-policy'], 'no-referrer');
    const html = await response.text();
    for (const secret of [key, master.latest().displayKey!, master.latest().invite!, 'Вожак', wifi, ...addresses.map(a => a.label)]) {
      assert(!html.includes(secret), 'На телефоне появились данные стола');
    }
    await start.waitFor();
    await gm.getByTestId(testId('link-ok')).waitFor();
    const basic = sockets.at(-1)!;
    assert.equal(basic.ws.url(), url.replace('http:', 'ws:') + '/socket');
    assert.deepEqual(basic.incoming, ['ok']);
    assert.deepEqual(basic.outgoing, []);
    await closed();
  }
  async function measure() {
    const first = phone.waitForEvent('websocket').then(socket => socket.waitForEvent('framesent'));
    await start.tap();
    await first;
    await result(phone, 'running').waitFor();
    return sockets.at(-1)!;
  }
  async function closed() {
    await Promise.all(sockets.map(({ ws }) => ws.isClosed() ? undefined : ws.waitForEvent('close')));
    assert.equal(app.websocketServer.clients.size, 2, 'Должны остаться только мастер и ТВ');
  }

  await gm.getByTestId(testId('invite-open')).click();
  assert.deepEqual(master.latest().addresses, addresses);
  await invitation(ethernet);
  await chooser.selectOption(wifi);
  await invitation(wifi);
  await capture(gm, 'invite-1366');
  const first = await changeProbe(() => gm.getByTestId(testId('readiness-open')).click(), wifi);
  const active = await changeProbe(() => chooser.selectOption(ethernet), ethernet, first);
  await invitation(ethernet, false);
  await capture(gm, 'probe-1366');
  const before = [master.frames.length, display.frames.length];
  await visit(active);
  const run = await measure();
  await result(phone, 'complete').waitFor();
  await result(gm, 'complete').waitFor();
  await closed();
  const echoes = Array.from({ length: 20 }, (_, i) => String(i + 1));
  assert.deepEqual(run.incoming.slice(0, -1), echoes);
  assert.deepEqual(run.outgoing, echoes);
  const stats = JSON.parse(run.incoming.at(-1)!);
  assert.deepEqual(stats, { status: 'complete', sent: 20, received: 20, median: stats.median, p95: stats.p95 });
  assert(Number.isFinite(stats.median) && Number.isFinite(stats.p95) && stats.median >= 0 && stats.p95 >= stats.median);
  for (const page of [phone, gm]) {
    const complete = result(page, 'complete');
    assert.match(await complete.getByTestId(testId('rtt-count')).innerText(), /20 из 20/);
    for (const metric of ['median', 'p95'] as const) {
      const value = await complete.getByTestId(testId(`rtt-${metric}`)).innerText();
      assert.equal(value, stats[metric].toLocaleString('ru', { maximumFractionDigits: 1 }) + ' мс');
    }
  }
  await capture(phone, 'results-360');
  await capture(gm, 'results-1366');

  // Restart from the GM during the second run, then lose the phone partway through a fresh one.
  const interrupted = await measure();
  const next = await changeProbe(() => again.click(), ethernet, active);
  await closed();
  assert(interrupted.outgoing.length > 0 && interrupted.outgoing.length < 20);
  await visit(next);
  await measure();
  await phone.goto('about:blank');
  await result(gm, 'partial').waitFor();
  // After navigation Chromium drops the old document's WebSocket instrumentation.
  // The server and the GM must still observe that the phone has gone away.
  assert.equal(app.websocketServer.clients.size, 2);
  await capture(gm, 'interrupted-1366');
  const deleted = deletion(next);
  await gm.keyboard.press('Escape');
  await deleted;
  await invitation(ethernet);

  assert.deepEqual(requests, [active, next]);
  assert.deepEqual([master.frames.length, display.frames.length], before);
  assert.deepEqual(master.latest().online, []);
  assert.deepEqual(master.latest().tokens, initialTokens);
  for (const frame of display.frames) {
    const wire = JSON.stringify(frame);
    for (const address of addresses) {
      assert(!wire.includes(address.label));
      if (frame.type === 'view' && !frame.view.invite?.startsWith(address.origin)) assert(!wire.includes(address.origin));
    }
    assert(!wire.includes('Вожак') && !wire.includes(key));
  }
  assert.deepEqual(errors, []);
  console.log('Проверены два адреса, приглашение на ТВ, временные QR, 20 проб, повтор и обрыв без входа в игру.');
} finally {
  await browser.close();
  await app.close();
}
