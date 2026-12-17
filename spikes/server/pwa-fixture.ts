/** Standalone HTTPS sheet rehearsal. No GitHub requests or real browser profiles. */
import { strict as assert } from 'node:assert';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { chromium, type BrowserContext, type CDPSession, type Page } from 'playwright';
import type { WebSocket } from 'ws';
import { lanAddresses } from '@vtt/server/lan.ts';
import { DATA, ensureDir } from './paths.ts';

const site = 'garizs.github.io';
const origin = 'https://' + site;
const prefix = '/dnd-sheet/';
const url = origin + prefix;
type Permission = 'granted' | 'denied';
type OfflineSheet = {
  origin: string; url: string; address: string; warm: Page;
  cold: (setting?: Permission, observe?: (page: Page) => void | Promise<void>) => Promise<Page>;
  permission: (setting: Permission) => Promise<void>;
};

export function testCertificate(ip?: string) {
  // Use the PKI library already shipped with the lab's ACME client. No CA
  // installation, certificate files, ACME requests or persistent private keys.
  const fromHere = createRequire(import.meta.url);
  const { pki, md } = createRequire(fromHere.resolve('acme-client'))('node-forge');
  const keys = pki.rsa.generateKeyPair(2048);
  const crt = pki.createCertificate();
  crt.publicKey = keys.publicKey;
  crt.serialNumber = '01';
  crt.validity.notBefore = new Date(Date.now() - 60_000);
  crt.validity.notAfter = new Date(Date.now() + 3_600_000);
  crt.setSubject([{ name: 'commonName', value: ip ?? site }]);
  crt.setIssuer(crt.subject.attributes);
  crt.setExtensions([{ name: 'subjectAltName', altNames: [ip ? { type: 7, ip } : { type: 2, value: site }] }]);
  crt.sign(keys.privateKey, md.sha256.create());
  const cert: string = pki.certificateToPem(crt);
  const key: string = pki.privateKeyToPem(keys.privateKey);
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  return { cert, key, pin: createHash('sha256').update(spki).digest('base64') };
}

/** Serve a production sheet build locally as its public HTTPS origin. Stop
 * that server before re-opening Chromium. The VTT remains reachable over LAN.
 * Emulates WAN loss in this isolated browser, not a physical phone or network. */
export async function withOfflinePwa<T>(
  dist: string, run: (test: OfflineSheet) => Promise<T>, loopbackDir?: string,
): Promise<T> {
  // The portable EXE test owns a disposable directory and needs no LAN adapter.
  const address = loopbackDir ? '127.0.0.1' : lanAddresses()[0]?.ip;
  assert(address, 'Нужен доступный локальный IPv4 для проверки отдельной PWA.');
  const { cert, key, pin } = testCertificate();
  const app = Fastify({ https: { cert, key } });
  await app.register(fastifyStatic, { root: resolve(dist), prefix, cacheControl: false });
  const profiles = await realpath(loopbackDir ?? ensureDir(join(DATA, 'pwa-tests')));
  const profile = await mkdtemp(join(profiles, 'chromium-'));
  let context: BrowserContext | undefined;
  let session: CDPSession;
  async function permission(setting: Permission) {
    const name = loopbackDir ? 'loopback-network' : 'local-network';
    await session.send('Browser.setPermission', { permission: { name }, setting, origin });
  }
  try {
    const host = '127.0.0.1';
    await app.listen({ host, port: 0 });
    const listening = app.server.address();
    assert(listening && typeof listening !== 'string');
    const endpoint = host + ':' + listening.port;
    async function launch(setting?: Permission, observe?: (page: Page) => void | Promise<void>) {
      context = await chromium.launchPersistentContext(profile, {
        executablePath: process.env.CHROMIUM_PATH, headless: true, hasTouch: true, isMobile: true,
        viewport: { width: 360, height: 800 },
        args: [
          '--no-proxy-server', '--disable-background-networking',
          '--host-resolver-rules=MAP ' + site + ' ' + endpoint + ', EXCLUDE ' + address + ', MAP * ~NOTFOUND',
          // Keep Chromium's mixed content, Local Network Access and CORS checks active.
          '--ip-address-space-overrides=' + endpoint + '=public',
          '--ignore-certificate-errors-spki-list=' + pin,
        ],
      });
      const page = context.pages()[0] ?? await context.newPage();
      page.setDefaultTimeout(10_000);
      session = await context.newCDPSession(page);
      if (setting) await permission(setting);
      let publicOrigin = false;
      session.on('Network.responseReceivedExtraInfo', e => {
        if (e.resourceIPAddressSpace === 'Public') publicOrigin = true;
      });
      await session.send('Network.enable');
      await observe?.(page);
      const response = await page.goto(url, { waitUntil: 'load' });
      assert(response && response.ok() && page.url() === url, 'Лист не открылся по своему исходному адресу.');
      assert(await page.evaluate('isSecureContext'));
      if (!setting) {
        assert(publicOrigin, 'Chromium не распознал публичный адрес листа.');
        // A Promise in a string predicate can be truthy before installation.
        // Wait for the scope, then observe an actual activation before closing.
        const scope = await page.evaluate(`new Promise((done, fail) => {
          const timeout = setTimeout(() => fail(Error('Не завершилась установка офлайн-листа.')), 15000);
          navigator.serviceWorker.ready.then(registration => {
            const worker = registration.active;
            const ready = () => {
              if (worker.state !== 'activated') return;
              clearTimeout(timeout);
              worker.removeEventListener('statechange', ready);
              done(registration.scope);
            };
            worker.addEventListener('statechange', ready);
            ready();
          }).catch(fail);
        })`);
        assert.equal(scope, url);
      } else assert(response.fromServiceWorker(), 'Холодный запуск не обслужен service worker.');
      return page;
    }
    const warm = await launch();
    async function cold(setting: Permission = 'granted', observe?: (page: Page) => void | Promise<void>) {
      await context!.close();
      if (app.server.listening) await app.close();
      return launch(setting, observe);
    }
    return await run({ address, origin, url, warm, cold, permission });
  } finally {
    await context?.close();
    if (app.server.listening) await app.close();
    // Only the above mkdtemp profile. Never point this helper at a user profile.
    if (dirname(await realpath(profile)) === profiles) {
      await rm(profile, { recursive: true, maxRetries: 4, retryDelay: 250 });
    }
  }
}

/** Call after registering @fastify/websocket on the synthetic campaign.
 * Drops only sheet sockets, leaving the GM, TV and HTTP tile server online. */
export function sheetConnectionControl(app: FastifyInstance) {
  const sockets = new Set<WebSocket>();
  let blocked = false;
  app.websocketServer.on('connection', (socket, request) => {
    if (request.url !== '/api/table' || request.headers.origin !== origin) return;
    if (blocked) return socket.terminate();
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  return {
    count: () => sockets.size,
    disconnect() {
      blocked = true;
      for (const socket of sockets) socket.terminate();
    },
    resume() { blocked = false; },
  };
}
