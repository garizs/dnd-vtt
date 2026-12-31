import { scratch } from './scratch.mjs';
// Exercise the packaged launcher's real configuration in a disposable profile.
// All requests go to loopback. The public sheet URL is only an Origin header.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const require = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'));
const { pki, md } = createRequire(require.resolve('acme-client'))('node-forge');
const WebSocket = createRequire(require.resolve('@fastify/websocket'))('ws');
const host = '127.0.0.1';
const origin = 'https://garizs.github.io';
const out = resolve(import.meta.dirname, '../../../work/windows');
const cwd = scratch(out, 'https-');
const dir = join(cwd, 'DndVtt', 'https');
mkdirSync(dir, { recursive: true });

function credentials() {
  const keys = pki.rsa.generateKeyPair(2048);
  const leaf = pki.createCertificate();
  leaf.publicKey = keys.publicKey;
  leaf.serialNumber = '01';
  leaf.validity.notBefore = new Date(Date.now() - 60_000);
  leaf.validity.notAfter = new Date(Date.now() + 600_000);
  leaf.setSubject([{ name: 'commonName', value: host }]);
  leaf.setIssuer(leaf.subject.attributes);
  leaf.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 7, ip: host }] }]);
  leaf.sign(keys.privateKey, md.sha256.create());
  return { cert: pki.certificateToPem(leaf), key: pki.privateKeyToPem(keys.privateKey) };
}

const temporary = createServer();
temporary.listen(0, host);
await once(temporary, 'listening');
const { port } = temporary.address();
await new Promise(resolve => temporary.close(resolve));
const { cert, key } = credentials();
const tls = { ca: cert, rejectUnauthorized: true };

function get(path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    request({ ...tls, host, port, path, headers, method, agent: false, signal: AbortSignal.timeout(5000) }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', data => { body += data; });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject).end();
  });
}

async function playerSocket() {
  const ws = new WebSocket('wss://' + host + ':' + port + '/api/table', { ...tls, origin, handshakeTimeout: 5000 });
  const wait = event => once(ws, event, { signal: AbortSignal.timeout(5000) });
  const frames = [];
  ws.on('message', data => frames.push(JSON.parse(String(data))));
  try {
    await wait('open');
    for (const command of [
      { type: 'login' },
      { type: 'join', name: 'Проверка', color: '#68dcca', speed: 30 },
      { type: 'qr', show: false },
    ]) {
      const reply = wait('message');
      ws.send(JSON.stringify(command));
      await reply;
    }
    const closed = wait('close');
    ws.close();
    await closed;
    assert.equal(frames.length, 3);
    assert(frames.every(frame => frame.type === 'reject' && !frame.view && !frame.key));
    assert.deepEqual(frames.map(frame => frame.reason), ['invalid', 'invalid', 'access']);
  } finally {
    ws.terminate();
  }
}

async function verify(local, pid) {
  // The table listens in a child process of the program.
  const pids = [String(pid), ...execFileSync(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}').ProcessId`],
    { windowsHide: true, encoding: 'utf8', timeout: 20_000 }).trim().split(/\s+/)];
  // Inspect only their listeners. No LAN adapter or remote probe is needed.
  const output = execFileSync(join(process.env.SystemRoot, 'System32', 'netstat.exe'), ['-ano'],
    { windowsHide: true, encoding: 'utf8', timeout: 5000 });
  const listeners = output.split('\n').map(line => line.trim().split(/\s+/))
    .filter(row => row[0] === 'TCP' && pids.includes(row.at(-1)) && ['0.0.0.0:0', '[::]:0'].includes(row[2]))
    .map(row => row[1]);
  assert(listeners.includes(local.host), 'Нет локального HTTP для мастера');
  assert(listeners.every(endpoint => endpoint === local.host || endpoint.endsWith(':' + port)),
    'Открытый HTTP доступен за пределами этого компьютера');
  const gm = await fetch(local, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  assert.equal(gm.headers.get('location'), '/gm');
  assert.equal((await get('/')).headers.location, '/sheet/');
  const sheet = await get('/sheet/');
  assert.equal(sheet.status, 200);
  assert(sheet.body.includes('id="root"'), 'Не получена страница листа');
  assert.equal((await get('/sheet/', { host })).status, 421, 'Сервер принял чужой Host');
  const tile = '/api/table/tiles/' + 'a'.repeat(64) + '/0/0/0';
  const preflight = await get(tile, {
    origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization',
  }, 'OPTIONS');
  assert.equal(preflight.status, 204);
  assert(preflight.headers['access-control-allow-origin'] === origin);
  assert.equal(preflight.headers['access-control-allow-methods'], 'GET');
  assert.equal(preflight.headers['access-control-allow-headers'], 'Authorization');
  assert.equal(preflight.headers['access-control-allow-credentials'], undefined);
  const denied = await get(tile, { origin });
  assert.equal(denied.status, 404);
  assert.equal(denied.body, '');
  assert.equal((await get('/api/table/library', { origin })).status, 403);
  await playerSocket();
}

async function launch(name, pem, valid) {
  writeFileSync(join(dir, 'table.json'), JSON.stringify({ host: name, port }));
  writeFileSync(join(dir, 'privkey.pem'), pem);
  const child = spawn(join(out, 'DndVtt-win-x64.exe'), ['--port', '0', '--no-browser'], {
    cwd, windowsHide: true, timeout: 45000, stdio: ['pipe', 'pipe', 'pipe'],
    env: { LOCALAPPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
      SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32') },
  });
  const finished = once(child, 'close');
  let errors = '', started = false;
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const local = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (!local) continue;
      started = true;
      assert(valid, 'При ошибке HTTPS стол запустился по HTTP');
      await verify(new URL(local), child.pid);
      child.stdin.end();
    }
    const [code] = await finished;
    assert.equal(code, valid ? 0 : 1, 'Неожиданный результат запуска EXE');
    assert.equal(started, valid);
    if (!valid) assert(errors.includes('https/table.json'), 'Ошибка запуска не связана с настройками HTTPS');
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await finished;
  }
}

writeFileSync(join(dir, 'fullchain.pem'), cert);
try {
  // A valid table address, but not one covered by the IP-only certificate.
  await launch('localhost', key, false);
  await launch(host, 'invalid PEM', false);
  await launch(host, key, true);
  console.log('OK: isolated EXE, HTTPS sheet, CORS, WSS, anonymous denials, Host, SAN, damaged key, loopback HTTP');
} finally {
  unlinkSync(join(dir, 'privkey.pem'));
  unlinkSync(join(dir, 'fullchain.pem'));
}
