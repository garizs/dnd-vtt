import { mkdtempSync, unlinkSync, writeFileSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '@vtt/shared';
import { createApp } from './app.ts';

async function start() {
  const root = mkdtempSync(join(tmpdir(), 'table-'));
  const page = join(root, 'table.html');
  writeFileSync(page, '<div id="root"></div>');
  const host = await createApp({ root, port: 0, db: ':memory:' });
  afterEachCleanup.push(async () => {
    await host.app.close();
    unlinkSync(page);
    rmdirSync(root);
  });
  return host;
}
const afterEachCleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const dispose of afterEachCleanup.splice(0)) await dispose(); });

it('health check answers', async () => {
  const { app } = await start();
  const res = await app.inject({ method: 'GET', url: '/api/health' });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ok: true, schema: SCHEMA_VERSION });
});

it('distinguishes a local launch from an ordinary visitor, even with a matching Host header', async () => {
  const { app, origin, gm, launch, waiting } = await start();
  const publicUrl = new URL(origin);
  const url = launch();
  const ticket = new URL(url).pathname.split('/').at(-1)!;
  const headers = { host: publicUrl.host, origin, authorization: 'Bearer ' + gm, 'x-table-launch': ticket };
  for (const [ip, local] of [['127.0.0.1', true], ['192.0.2.5', false]] as const) {
    const get = (path: string) => app.inject({ url: path, headers, remoteAddress: ip });
    expect((await get('/')).headers.location).toBe(local ? '/gm' : '/sheet/');
    for (const path of ['/gm', '/play', '/display', new URL(url).pathname]) {
      const result = await get(path);
      expect(result.statusCode).toBe(local || !path.includes('open') ? 200 : 404);
      expect(result.body.includes(gm) || result.body.includes(ticket)).toBe(false);
    }
    const early = await app.inject({ method: 'POST', url: '/api/table/desktop-ready', headers, remoteAddress: ip });
    expect(early.statusCode).toBe(403);
    expect(waiting(url)).toBe(true);
  }
});

it('рядом со столом стоит пробный: та же страница только на этом компьютере', async () => {
  const { app } = await start(), page = (url: string, remoteAddress = '127.0.0.1') => app.inject({ url, remoteAddress });
  expect(await page('/trial/gm')).toMatchObject({ statusCode: 200, body: '<div id="root"></div>' });
  expect([(await page('/trial/gm', '192.0.2.5')).statusCode, (await page('/trial/play')).statusCode]).toEqual([404, 404]);
});
