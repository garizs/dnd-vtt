/** Playwright WebKit transport check, independent of the Chromium PWA cache test.
 * A synthetic page stands in for the public origin. The endpoints, WSS frames,
 * CORS preflight and WebP bytes come from an actual disposable HTTPS table.
 * Test TLS trust is scoped to this context. This cannot certify iOS, a production
 * certificate chain, local DNS without WAN, or a Home Screen installation. */
import { assertBattleMap, battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { resolve } from 'node:path';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { webkit, type Browser } from 'playwright';
import sharp from 'sharp';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid, exampleSpeed, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { lanAddresses } from '@vtt/server/lan.ts';
import { testCertificate } from './pwa-fixture.ts';
import { registerTable } from '@vtt/server/table.ts';

const origin = 'https://garizs.github.io';
const pageUrl = origin + '/dnd-sheet/';
// Synthetic transport fixture, deliberately independent of the user's saves.
const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
const profile: HeroProfile = {
  version: 1, characterId: 'lan-webkit', name: 'Лия', level: 3, ac: 14, speed: exampleSpeed, initiative: 1,
  hp: { current: 17, max: 21, temp: 0 }, slots: { max: Array(9).fill(0), used: Array(9).fill(0) },
  pact: null, resources: [], checks: stats, saves: stats, skills: {
    acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
    insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
    performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
  },
  attacksPerAction: 1, attacks: [], abilities: [], spells: [], concentration: null,
};

// Keep the seat key in the disposable browser, never in the URL or test logs.
const document = `<!doctype html><meta charset="utf-8"><button>Войти</button><img alt="Карта">
<script>
  const button = document.querySelector('button');
  button.onclick = () => {
    const { table, join } = window.input;
    const key = localStorage.getItem('player');
    const socket = new WebSocket(table.replace('https:', 'wss:') + '/api/table');
    socket.onopen = () => socket.send(JSON.stringify(key ? { type: 'login', key } : join));
    socket.onerror = () => { window.result = { error: 'WSS' }; };
    socket.onmessage = async event => {
      const frame = JSON.parse(event.data);
      if (frame.type === 'reject') window.result = { error: 'rejected' };
      if (frame.type === 'ack' && frame.key) localStorage.setItem('player', frame.key);
      if (frame.type !== 'view') return;
      try {
        const v = frame.view;
        const url = table + '/api/table/tiles/' + v.art.id + '/0/0/0';
        const response = await fetch(url, {
          credentials: 'omit', redirect: 'error', cache: 'no-store',
          headers: { Authorization: 'Bearer ' + localStorage.getItem('player') }
        });
        if (!response.ok) throw Error();
        const blob = await response.blob();
        const image = document.querySelector('img');
        image.src = URL.createObjectURL(blob);
        await image.decode();
        URL.revokeObjectURL(image.src);
        const token = v.tokens.find(t => t.id === v.self);
        window.result = {
          secure: isSecureContext, me: v.self, character: v.sheet.characterId, hp: token.health.current,
          resumed: !!key, mime: blob.type, width: image.naturalWidth,
          privateFields: !!(v.displayKey || v.invite || v.campaign || v.tokens.some(t => t.stats))
        };
      } catch { window.result = { error: 'tile or profile' }; }
      finally { socket.close(); }
    };
  };
</script>`;

// Optional: load the actual standalone build while retaining the original
// origin. Service workers stay off here so all application files are local.
// installed-e2e.ts separately checks Chromium's real offline cache.
async function verifyUi(browser: Browser, dist: string, table: string, code: string, damage: () => Promise<void>) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true, serviceWorkers: 'block', hasTouch: true, viewport: { width: 390, height: 844 },
  });
  try {
    await context.route(origin + '/**', route => {
      const href = new URL(route.request().url());
      if (!href.pathname.startsWith('/dnd-sheet/')) return route.abort();
      const name = href.pathname.slice('/dnd-sheet/'.length) || 'index.html';
      if (!/^(?:assets\/)?[a-z0-9_-]+\.[a-z0-9]+$/i.test(name)) return route.abort();
      return route.fulfill({ path: resolve(dist, name) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(pageUrl);
    // One-time provision of an existing synthetic sheet. PHB 2014 pp. 29, 112–114.
    const mage = {
      v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
      classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
      base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
      hp: { current: 17 }, notes: 'Local only',
    };
    const picker = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /Загрузить героя/ }).tap();
    await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mage)) });
    await page.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
    await page.getByRole('button', { name: 'Скрыть', exact: true }).tap();
    const fight = () => page.locator('.bottomnav').getByText('Бой', { exact: true }).tap();
    const localHero = `(() => {
      const state = JSON.parse(localStorage.getItem('dnd-sheet-v1')).state;
      return state.chars[state.currentId];
    })()`;
    const original = await page.evaluate<{ id: string; hp: { current: number } }>(localHero);
    assert(original.id && original.hp.current === 17);
    async function verifySave() {
      await page.waitForFunction(localHero + '.hp.current === 14');
      const updated = await page.evaluate<{ id: string; notes: string }>(localHero);
      assert(updated.id === original.id && updated.notes === mage.notes);
    }
    async function checkMap() {
      await page.getByTestId('sheet-connected').waitFor();
      const map = page.getByTestId('table-map');
      await map.getByTitle('Мира · C6').waitFor();
      const tile = map.locator('.tile-layer img[src^="blob:"]').first();
      await tile.waitFor();
      assert(await tile.evaluate(async node => {
        const img = node as { decode(): Promise<void>; naturalWidth: number };
        await img.decode();
        return img.naturalWidth > 1;
      }));
      assert.equal(page.url(), pageUrl);
    }
    await page.getByTestId('sheet-open-session').tap();
    await page.getByRole('dialog', { name: 'Подключиться к столу' }).waitFor();
    await page.getByTestId('sheet-address').fill(table);
    await page.getByTestId('sheet-code').fill(code);
    await battlePhone(page);
    await page.getByTestId('sheet-join').tap();
    await checkMap();
    await page.getByTestId('sheet-session').waitFor({ state: 'hidden' });
    await assertBattleMap(page);
    await damage();
    await verifySave();
    await page.reload();
    await fight();
    await checkMap();
    await verifySave();
    console.log('Отдельная сборка листа · вход из шапки, переход в «Бой», карта, хиты того же героя и переподключение проверены.');
  } finally { await context.close(); }
}

const host = process.argv.includes('--loopback') ? '127.0.0.1' : lanAddresses()[0]?.ip;
assert(host, 'Нужен локальный IPv4 для проверки WebKit.');
const { cert, key } = testCertificate(host);
const app = Fastify({ https: { cert, key } }) as unknown as FastifyInstance;
await app.register(websocket);
const traffic: string[] = [];
app.addHook('onRequest', async req => {
  if (req.headers.origin === origin) traffic.push(req.ws ? 'WS' : req.method);
});
let table = '';
const gmKey = registerTable(app, ':memory:', () => table);
const browser = await webkit.launch({ headless: true });
try {
  table = await app.listen({ host, port: 0 });
  assert(table.startsWith('https://'));
  const gm = await app.injectWS('/api/table');
  let view: View | undefined;
  gm.on('message', bytes => {
    const frame: Response = JSON.parse(String(bytes));
    if (frame.type === 'view') view = frame.view;
  });
  async function send(cmd: Command) {
    const result = once(gm, 'message');
    gm.send(JSON.stringify(cmd));
    assert(JSON.parse(String((await result)[0])).type === 'ack');
    await new Promise(resolve => setImmediate(resolve));
    assert(view);
    return view;
  }
  try {
    const start = await send({ type: 'login', key: gmKey });
    const grid = { ...defaultGrid, cellPx: 40 };
    const payload = await sharp({ create: {
      width: grid.cols * 40, height: grid.rows * 40, channels: 3, background: '#123456',
    } }).png().toBuffer();
    const upload = await app.inject({
      method: 'POST', url: '/api/table/maps', payload,
      headers: { authorization: 'Bearer ' + gmKey, 'content-type': 'application/octet-stream' },
    });
    assert.equal(upload.statusCode, 200);
    await send({ type: 'calibrate', context: start.locationId, asset: upload.json().id, revision: start.mapRevision!, grid });
    const join: Command = {
      type: 'join', code: start.invite!.slice(-4), color: colors[0], name: profile.name, speed: profile.speed, profile,
    };
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    // Only this origin is fulfilled by Playwright. All table traffic stays native.
    await context.route(origin + '/**', route => route.fulfill({ contentType: 'text/html', body: document }));
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    async function readSeat(resumed: boolean) {
      await page.goto(pageUrl);
      await page.evaluate(input => { Object.assign(globalThis, { input }); }, { table, join });
      await page.getByRole('button').click();
      await page.waitForFunction('!!window.result');
      const result = await page.evaluate<{ me?: string; error?: string }>('window.result');
      assert(!result.error, result.error);
      assert.equal(page.url(), pageUrl);
      assert(result.me);
      assert.deepEqual(result, {
        secure: true, me: result.me, character: profile.characterId, hp: profile.hp.current, resumed,
        mime: 'image/webp', width: grid.cols * grid.cellPx, privateFields: false,
      });
      return result.me;
    }
    const id = await readSeat(false);
    assert.equal(await readSeat(true), id);
    assert.equal(traffic.filter(t => t === 'WS').length, 2);
    assert.equal(traffic.filter(t => t === 'GET').length, 2);
    assert(traffic.includes('OPTIONS'));
    await context.close();
    console.log('WebKit', browser.version(), '· HTTPS, WSS, профиль, повторный вход, CORS и WebP проверены с тестовым сертификатом.');
    if (process.argv[2]) await verifyUi(browser, process.argv[2], table, join.code, async () => {
      const hero = view?.tokens.find(t => t.kind === 'hero' && t.name === 'Мира');
      assert(hero && hero.health?.current === 17);
      await send({ type: 'health', id: hero.id, revision: hero.healthRevision ?? 0, change: { kind: 'damage', amount: 3 } });
    });
  } finally { gm.terminate(); }
} finally {
  await browser.close();
  await app.close();
}
