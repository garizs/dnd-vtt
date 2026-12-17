import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { FastifyInstance } from 'fastify';
import type { Page } from 'playwright';
import type { Response } from '@vtt/shared/table/protocol.ts';

// Match the number on the requesting phone, including when two players
// choose identical nicknames or display names.
export async function admitSheet(gm: Page, phone: Page) {
  const verification = await phone.getByTestId('return-verification').innerText();
  assert.match(verification, /^\d{6}$/);
  await gm.getByRole('button', { name: /^Пригласить/ }).click();
  const request = gm.getByTestId('lobby-request').filter({ hasText: verification });
  await request.getByTestId('lobby-accept').click();
  await request.waitFor({ state: 'detached' });
  await gm.keyboard.press('Escape');
}

// Performance probes deliberately have no GM window during preparation.
// Stop this temporary authenticated observer before the first measurement.
export async function admitProbe({ app, gm }: { app: FastifyInstance; gm: string }, phone: Page) {
  const verification = await phone.getByTestId('return-verification').innerText();
  const ws = await app.injectWS('/api/table');
  try {
    const frames: Response[] = [];
    ws.on('message', data => frames.push(JSON.parse(String(data))));
    ws.send(JSON.stringify({ type: 'login', key: gm }));
    await new Promise(resolve => setImmediate(resolve));
    const request = frames.find(frame => frame.type === 'view')?.view.lobby?.requests
      .find(row => row.verification === verification);
    assert(request);
    ws.send(JSON.stringify({ type: 'decide', request: request.request, accept: true }));
    await phone.getByTestId('sheet-connected').waitFor();
    assert(!frames.some(frame => frame.type === 'reject'));
  } finally {
    const closed = once(ws, 'close');
    ws.close();
    await closed;
  }
}
