// node packages/server/test/check-points.mjs [--real]
// Disposable loopback hosts only. Output is safe to keep as a measurement:
// no profile paths, credentials, complete snapshots or personal data.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, statSync, watch } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import sharp from 'sharp';
import { scratch } from '../../../tools/windows/scratch.mjs';
import { createApp } from '../src/app.ts';
import { copyInterval, GamePoints } from '../src/points.ts';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';

const real = process.argv.includes('--real');
const testInterval = real ? copyInterval : 1000;
const events = [];
const timeout = () => ({ signal: AbortSignal.timeout(10_000) });
const copy = { kind: 'copy' };

async function child(folder, accelerated) {
  if (accelerated) {
    // --real monitors the normal, unmodified four-minute interval. Only
    // the short regression run scales time for this one timer.
    const timer = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms !== copyInterval) return timer(fn, ms, ...args);
      process.send({ event: 'dirty', time: Date.now() });
      return timer(fn, testInterval, ...args);
    };
    const perform = GamePoints.prototype.perform;
    GamePoints.prototype.perform = async function(command) {
      process.send({ event: 'start', time: Date.now() });
      const result = await perform.call(this, command);
      process.send({ event: 'end', time: Date.now(), points: this.status().points });
      return result;
    };
  }
  const { app, origin, gm } = await createApp({
    root: join(folder, 'www'), db: join(folder, 'rehearsal.sqlite'), port: 0,
  });
  process.on('message', async command => {
    if (command === 'stop') {
      await app.close();
      process.disconnect();
    }
    if (command === 'cut') {
      // Intercept the first outgoing ACK after the real COMMIT. The parent
      // kills this host before a byte of that response can reach the client.
      for (const socket of app.websocketServer.clients) {
        const send = socket.send.bind(socket);
        socket.send = (data, ...args) => {
          if (JSON.parse(data).type !== 'ack') return send(data, ...args);
          process.send({ event: 'unanswered' });
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000);
        };
      }
      process.send({ event: 'armed' });
    }
  });
  process.send({ origin, gm });
}

function last(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    const row = db.prepare('SELECT * FROM journal ORDER BY id DESC LIMIT 1').get();
    return { version: row.id, action: row.action, data: JSON.parse(row.snapshot) };
  } finally { db.close(); }
}

async function wait(check, ms = 10_000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw Error('Истекло время ожидания ' + String(check));
    await pause(3);
  }
}

async function client(origin) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/table');
  await once(ws, 'open', timeout());
  let view;
  let replies = 0;
  const traffic = [];
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === 'view') view = message.view;
    if (['ack', 'reject'].includes(message.type)) replies++;
    traffic.push(message);
  };
  return {
    get view() { return view; },
    get me() { return view.tokens.find(t => t.id === view.self); },
    get replies() { return replies; },
    close: () => ws.close(),
    raw: cmd => ws.send(JSON.stringify(cmd)),
    async send(cmd, viewRequired = true) {
      const start = traffic.length;
      const response = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Нет ответа на ' + cmd.type)), 5000);
        let ack;
        function receive(event) {
          const message = JSON.parse(event.data);
          if (message.type === 'ack') ack = message;
          if (message.type !== 'reject' && !(ack && (!viewRequired || message.type === 'view'))) return;
          clearTimeout(timer);
          ws.removeEventListener('message', receive);
          if (message.type === 'reject') reject(Error(cmd.type + ': ' + message.reason));
          else resolve(ack);
        }
        ws.addEventListener('message', receive);
      });
      ws.send(JSON.stringify({ requestId: randomUUID(), ...cmd }));
      const ack = await response;
      assert(traffic.length > start);
      return ack;
    },
  };
}

function state(client) {
  const { campaign, locationId, activeId, turn, initiative, tokens, sheet, heroCards } = client.view;
  return structuredClone({ campaign, locationId, activeId, turn, initiative, tokens, sheet, heroCards });
}

function profile(n) {
  const checks = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
  return {
    version: 1, characterId: 'character-' + n, name: 'Маг ' + n, level: 3, ac: 14, speed: 30, initiative: 1,
    hp: { current: 17, max: 24, temp: 4 },
    slots: { max: [4, 3, 0, 0, 0, 0, 0, 0, 0], used: [1, 1, 0, 0, 0, 0, 0, 0, 0] },
    pact: null, resources: [{ id: 'gift', used: 0, max: 2, reset: 'long', unlimited: false }],
    checks, saves: checks, skills: {
      acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
      insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
      performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
    },
    attacksPerAction: 1, attacks: [], abilities: [], concentration: null, spells: [],
    inventory: [{ uid: 'item-' + n, baseId: null, magicId: null, custom: { name: 'Ключ', desc: 'У ворот' },
      qty: 2, equipped: false, attuned: false }],
    money: { gp: 18, cp: 4, sp: 3, ep: 0, pp: 0 }, xp: 170,
  };
}

async function scenario() {
  const root = scratch(tmpdir(), 'point-check-');
  const file = join(root, 'rehearsal.sqlite');
  mkdirSync(join(root, 'www'));
  const log = { node: process.version };
  const seats = [];
  let proc, stopped, gm, tv, players, origin, headers;
  function clients() { return [gm, tv, ...players]; }
  async function start(accelerated = false) {
    proc = fork(import.meta.filename, ['fixture', root, ...(accelerated ? ['monitor'] : []), ...(real ? ['--real'] : [])], {
      windowsHide: true, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    stopped = once(proc, 'exit');
    const [ready] = await once(proc, 'message', timeout());
    proc.on('message', message => events.push(message));
    origin = ready.origin;
    headers = { authorization: 'Bearer ' + ready.gm, 'if-match': '1' };
    gm = await client(origin);
    await gm.send({ type: 'login', key: ready.gm });
    tv = await client(origin);
    await tv.send({ type: 'login', key: gm.view.displayKey });
    players = [];
    for (let n = 0; n < 4; n++) {
      const player = await client(origin);
      players.push(player);
      if (!seats[n]) {
        const sheet = profile(n);
        const ack = await player.send({ type: 'join', name: sheet.name, speed: sheet.speed, profile: sheet,
          color: colors[n], code: gm.view.invite.slice(-4) });
        seats[n] = ack.key;
      } else await player.send({ type: 'login', key: seats[n] });
    }
    await wait(() => gm.view.online.length === 4);
  }
  async function finish() {
    for (const c of clients()) c.close();
    proc.send('stop');
    const [code] = await stopped;
    assert.equal(code, 0);
  }
  async function crash() {
    assert(proc.connected && proc.pid !== process.pid);
    assert(proc.kill('SIGKILL'));
    const [code, signal] = await stopped;
    assert(signal === 'SIGKILL' || (code !== 0 && code !== null));
    assert(statSync(file + '-wal').size > 32);
  }
  async function backups(cmd) {
    const res = await fetch(origin + '/api/table/campaigns/backups', cmd
      ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(cmd) }
      : { headers });
    const data = await res.json();
    assert(res.ok, data.message);
    return data;
  }

  try {
    await start();
    const first = players[0];
    const id = first.view.self;
    await gm.send({ type: 'turn', id });
    await first.send({ type: 'move', id, from: { x: first.me.x, y: first.me.y }, at: { x: 4, y: 4 }, turn: id });
    await first.send({ type: 'action', id, revision: first.me.actions.revision, initiativeRevision: first.view.initiative.revision,
      change: { kind: 'bonus' } });
    await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 2 } });
    await gm.send({ type: 'action', id, revision: first.me.actions.revision, initiativeRevision: first.view.initiative.revision,
      change: { kind: 'conditions', conditions: { restrained: true }, fearSource: null } });
    await gm.send({ type: 'reward', id, revision: 0, gp: 5, xp: 9 });
    await wait(() => first.view.sheet.xp === 179);
    for (const p of players) await p.send({ type: 'inventory', id: p.view.self, revision: p.view.sheet.revision,
      inventory: p.view.sheet.inventory.map(entry => ({ ...entry, qty: 1 })), money: p.view.sheet.money });
    await wait(() => gm.view.heroCards[id].revision === 2);
    const expected = clients().map(state);
    // This is the expected consequence of the final ACK. Do not wait for
    // a view, close a socket or perform a disk read before killing the host.
    for (const client of expected) {
      const slots = client.tokens.find(t => t.id === id)?.slots;
      if (slots) { slots.levels[0].current--; slots.revision++; }
    }
    const cmd = { type: 'slots', id, requestId: randomUUID(), revision: 0, change: { kind: 'spend', level: 1 } };
    await first.send(cmd, false);
    await crash();
    await start();
    assert.deepEqual(clients().map(state), expected);
    const confirmed = last(file);
    assert.equal(confirmed.action, 'slots');
    await players[0].send(cmd, false);
    assert.deepEqual(last(file), confirmed);
    const token = players[0].me;
    const sheet = players[0].view.sheet;
    log.confirmed = {
      version: confirmed.version, equalViews: clients().length, round: gm.view.initiative.round,
      orderLength: gm.view.initiative.order.length, sameTurn: gm.view.turn === id, cell: [token.x, token.y],
      movement: token.movement, health: token.health, actions: token.actions, slots: token.slots,
      qty: sheet.inventory[0].qty, gp: sheet.money.gp, xp: sheet.xp, heroVersion: sheet.revision, repeatedWrites: 0,
    };

    proc.send('cut');
    await wait(() => events.some(e => e.event === 'armed'));
    const before = players[0].replies;
    const lost = { type: 'roll', visibility: 'public', roll: { kind: 'physical', total: 13 }, requestId: randomUUID() };
    players[0].raw(lost);
    await wait(() => events.some(e => e.event === 'unanswered'));
    assert.equal(players[0].replies, before);
    await crash();
    await start();
    const written = last(file);
    assert.equal(written.version, confirmed.version + 1);
    assert.equal(written.action, 'roll');
    await players[0].send(lost, false);
    assert.deepEqual(last(file), written);
    log.cutBeforeReply = { committed: written.version, delivered: false, repeatedWrites: 0 };

    const firstCopy = await backups(copy);
    const pixels = { width: 2560, height: 1440, channels: 3 };
    const large = await sharp(randomBytes(pixels.width * pixels.height * pixels.channels), { raw: pixels }).png().toBuffer();
    const upload = await fetch(origin + '/api/table/maps', { method: 'POST',
      headers: { ...headers, 'content-type': 'application/octet-stream' }, body: large });
    assert(upload.ok);
    const asset = (await upload.json()).id;
    await gm.send({ type: 'calibrate', context: gm.view.locationId, asset, grid: { ...defaultGrid, cellPx: 160 },
      revision: gm.view.mapRevision });
    const watchFolder = watch(firstCopy.folder);
    const interrupted = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Нет промежуточного файла')), 10_000);
      watchFolder.on('change', (_event, path) => {
        if (!path?.endsWith('.partial')) return;
        clearTimeout(timer);
        watchFolder.close();
        crash().then(resolve, reject);
      });
    });
    const copying = backups(copy).catch(() => null);
    try { await interrupted; } finally { watchFolder.close(); }
    assert.equal(await copying, null);
    assert.equal(readdirSync(firstCopy.folder).filter(n => n.endsWith('.point')).length, 1);
    await start();
    const after = await backups();
    assert.deepEqual(after.points, firstCopy.points);
    const result = await backups(copy);
    assert.equal(result.points.length, 2);
    assert(!readdirSync(firstCopy.folder).some(n => n.endsWith('.partial')));
    const earlier = await backups({ kind: 'restore', id: after.points[0].id });
    assert.deepEqual(last(join(earlier.restored, 'rehearsal.sqlite')), written);
    log.interrupted = { sourceBytes: large.length, priorVersion: written.version,
      repairedVersion: result.points[0].version, partialsAfterRetry: 0, restoredPrior: true };
    await finish();

    events.length = 0;
    await start(true);
    const initial = await backups();
    assert(!initial.pending);
    const latencies = [];
    const duration = Date.now();
    // Each edit is an acknowledged WebSocket write, including fsync and a
    // fresh projection. Drive changes through two consecutive timer fires.
    while (events.filter(e => e.event === 'end').length < 2) {
      assert(Date.now() - duration < 2 * testInterval + 15_000);
      const stamp = Date.now();
      const started = performance.now();
      await gm.send({ type: 'edit', id: gm.view.tokens.find(t => t.kind === 'mob').id,
        speed: 30, color: colors[0], name: 'Страж ' + latencies.length }, false);
      latencies.push({ stamp, ms: performance.now() - started });
      // In the real-time run keep changing the game every second, then
      // measure dense traffic around each deadline without filling the disk.
      const distance = (Date.now() - duration) % testInterval;
      await pause(real && distance > 3000 && distance < testInterval - 3000 ? 1000 : 4);
    }
    const points = await backups();
    const starts = events.filter(e => e.event === 'start');
    const ends = events.filter(e => e.event === 'end');
    const writes = events.filter(e => e.event === 'dirty');
    assert.equal(points.points.length, initial.points.length + 2);
    const windows = starts.map((e, i) => ({
      afterFirstWriteMs: e.time - writes[i].time, durationMs: ends[i].time - e.time, version: ends[i].points[0].version,
    }));
    const during = ({ stamp }) => starts.some((e, i) => stamp >= e.time && stamp < ends[i].time);
    function metrics(samples) {
      const sorted = samples.map(row => row.ms).sort((a,b) => a-b);
      assert(sorted.length);
      const ms = fraction => Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2));
      return { count: sorted.length, p50: ms(.5), p95: ms(.95), max: ms(1) };
    }
    log.load = { productionIntervalMs: copyInterval, testedIntervalMs: testInterval, real, windows,
      elapsedMs: Date.now() - duration, bytesBefore: initial.bytes, bytesAfter: points.bytes,
      extraBytes: points.bytes - initial.bytes, withoutCopyMs: metrics(latencies.filter(v => !during(v))),
      whileCopyingMs: metrics(latencies.filter(during)) };
    assert(log.load.extraBytes < large.length);
    await gm.send({ type: 'finishSession' });
    await wait(() => events.filter(e => e.event === 'end').length >= 3);
    const final = await backups();
    assert.equal(last(file).action, 'finishSession');
    assert.equal(final.points[0].version, last(file).version);
    await pause(2100);
    assert.deepEqual((await backups()).points, final.points);
    log.finish = { version: final.points[0].version, idleMs: 2100, redundantPoints: 0 };
    await finish();
    assert(existsSync(file));
    console.log(JSON.stringify(log, null, 2));
  } finally {
    if (proc?.connected && proc.exitCode === null) proc.kill('SIGKILL');
  }
}

if (process.send && process.argv[2] === 'fixture') await child(process.argv[3], process.argv[4] === 'monitor');
else await scenario();
