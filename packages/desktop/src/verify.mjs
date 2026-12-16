import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { openTable } from './server.mjs';

// This command only runs on a new temporary database. Secrets stay in-process.
async function checkTable(db, restart) {
  const { app, gm, origin } = await openTable(db, 0);
  let socket;
  try {
    if (!restart) {
      for (const path of ['/gm', '/play', '/display', '/sheet', '/sheet/?code=1234']) {
        const html = await fetch(origin + path);
        assert.equal(html.status, 200);
        const body = await html.text();
        assert(body.includes('id="root"') && !body.includes(gm));
        if (path.startsWith('/sheet')) assert(new URL(html.url).pathname === '/sheet/');
        for (const [, resource] of body.matchAll(/(?:src|href)="([^"]+)"/g)) {
          const url = new URL(resource, html.url);
          assert.equal(url.origin, origin);
          const res = await fetch(url);
          assert.equal(res.status, 200, resource);
          await res.arrayBuffer();
        }
      }
      for (const path of ['/rehearsal.sqlite', '/.data/rehearsal.sqlite', '/server/table.ts', '/node_modules/sharp/package.json']) {
        assert.equal((await fetch(origin + path)).status, 404);
      }
      const notices = await fetch(origin + '/NOTICE.txt');
      assert((await notices.text()).includes('System Reference Document 5.1'));
      const image = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#4f8762' } }).png().toBuffer();
      const result = await fetch(origin + '/api/table/maps', {
        method: 'POST', headers: { authorization: 'Bearer ' + gm, 'content-type': 'application/octet-stream' }, body: image,
      });
      assert.equal(result.status, 200);
      assert.equal((await result.json()).width, 640);
    }
    await new Promise((ok, fail) => {
      const timeout = setTimeout(() => fail(Error('WebSocket timeout')), 8000);
      socket = new WebSocket(origin.replace('http:', 'ws:') + '/api/table');
      socket.onerror = () => fail(Error('WebSocket error'));
      const send = command => socket.send(JSON.stringify(command));
      socket.onopen = () => send({ type: 'login', key: gm });
      let changed = false;
      socket.onmessage = ({ data }) => {
        const { type, view } = JSON.parse(data);
        if (type === 'ack') return;
        if (type !== 'view' || !view.displayKey) return fail(Error('GM session failed'));
        if (restart || changed) {
          clearTimeout(timeout);
          if (!view.curtain) return fail(Error('Failed to persist the curtain'));
          return ok();
        }
        changed = true;
        send({ type: 'curtain', closed: true });
      };
    });
  } finally {
    socket?.close();
    await app.close();
  }
}

export async function verify(file) {
  await checkTable(file, false);
  await checkTable(file, true);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert(db.prepare('SELECT count(*) n FROM journal').get().n >= 2);
  } finally {
    db.close();
  }
  console.log('OK: /sheet /gm /display /play, WebSocket, sharp, SQLite, restart');
}
