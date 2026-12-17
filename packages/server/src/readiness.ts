import { randomBytes } from 'node:crypto';
import { statfsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import type { Campaign } from './locations.ts';

type Room = { db: DatabaseSync; campaign: Campaign };

export function assetsReady({ db, campaign }: Room) {
  const images = db.prepare('SELECT length(data) AS size FROM images WHERE hash=?');
  const maps = db.prepare('SELECT length(source) AS size FROM map_sources WHERE id=?');
  const problems = new Set<string>();
  let count = 0;
  const seen = new Set<string>();
  function image(id: string | null, label: string, map = false) {
    if (!id || seen.has(id)) return;
    count++;
    if (!(map ? maps : images).get(id)?.size) problems.add(label);
    else seen.add(id);
  }
  if (campaign.presentation) image(campaign.presentation.image, 'Текущая раздатка');
  for (const scene of campaign.scenes) {
    image(scene.map, 'Фон · ' + scene.name);
    if (scene.asset) image(scene.asset, 'Карта · ' + scene.name, true);
    for (const token of scene.tokens) image(token.portrait, 'Портрет · ' + token.name);
  }
  let freeMiB: number | null = null;
  const path = db.location();
  if (path) {
    const { bavail, bsize } = statfsSync(path);
    freeMiB = Math.floor(bavail * bsize / 1048576);
  }
  return { freeMiB, files: count, problems: [...problems] };
}

const attempts = 20;
const timeout = 1000;
const interval = 100;
type Timing = {
  status: 'running' | 'complete' | 'partial';
  sent: number; received: number; median: number | null; p95: number | null;
};
type Probe = {
  expires: number; expiry: NodeJS.Timeout; page: boolean; socket: boolean;
  timing?: Timing; stop?: () => void;
};

// One monotonic clock on the PC, from sending an application frame to
// receiving the browser's reply. Lost replies are counted, never timed as 0.
export function roundTripStats(samples: number[]) {
  if (!samples.length) return { median: null, p95: null };
  const sorted = samples.toSorted((a, b) => a - b);
  const n = sorted.length;
  const ms = (value: number) => Math.round(value * 10) / 10;
  const median = ms((sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2);
  return { median, p95: ms(sorted[Math.ceil(.95 * n) - 1]!) };
}

function measure(p: Probe, socket: WebSocket) {
  const timing: Timing = { status: 'running', sent: 0, received: 0, median: null, p95: null };
  p.timing = timing;
  const samples: number[] = [];
  let timer: NodeJS.Timeout;
  let started = 0;
  let expected = '';
  function finish(deliver = false) {
    if (timing.status !== 'running') return;
    clearTimeout(timer);
    delete p.stop;
    timing.status = samples.length === attempts ? 'complete' : 'partial';
    Object.assign(timing, roundTripStats(samples));
    if (socket.readyState === 1) {
      if (deliver) socket.send(JSON.stringify(timing));
      socket.close(deliver ? 1000 : 1008);
    }
  }
  function active() {
    if (timing.status === 'running' && Date.now() < p.expires && socket.readyState === 1) return true;
    finish();
    return false;
  }
  function next() {
    if (!active()) return;
    clearTimeout(timer);
    expected = '';
    if (timing.sent === attempts) finish(true);
    else timer = setTimeout(send, interval).unref();
  }
  function send() {
    if (!active()) return;
    expected = String(++timing.sent);
    timer = setTimeout(next, timeout).unref();
    started = performance.now();
    socket.send(expected);
  }
  p.stop = () => finish();
  socket.once('close', p.stop);
  socket.once('error', p.stop);
  socket.on('message', (data, binary) => {
    const elapsed = performance.now() - started;
    if (!active()) return;
    if (binary || !Buffer.isBuffer(data) || data.length > 2) return finish();
    const answer = data.toString();
    if (!/^(?:[1-9]|1[0-9]|20)$/.test(answer) || Number(answer) > timing.sent) return finish();
    if (answer !== expected) return; // Late or duplicate frame.
    if (elapsed <= timeout) timing.received = samples.push(elapsed);
    next();
  });
  send();
}

// A disposable device probe is independent of both room codes and seats. It
// never learns whether a game exists, its assets, or who else is connected.
export function registerReadiness(app: FastifyInstance, state: () => Room, key: string) {
  const path = '/api/table/readiness';
  const probes = new Map<string, Probe>();
  function remove(id: string) {
    const probe = probes.get(id);
    if (!probe) return;
    probes.delete(id);
    clearTimeout(probe.expiry);
    probe.stop?.();
  }
  app.addHook('onClose', async () => { for (const id of probes.keys()) remove(id); });
  const access = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.authorization !== 'Bearer ' + key) return reply.code(403).send();
  };
  app.post(path, { onRequest: access }, async () => {
    const id = randomBytes(16).toString('hex');
    const lifetime = 120_000;
    const expiry = setTimeout(() => remove(id), lifetime).unref();
    probes.set(id, { expires: Date.now() + lifetime, expiry, page: false, socket: false });
    return { ...assetsReady(state()), id };
  });
  type Params = { Params: { id: string } };
  function probe(id: string) {
    const p = probes.get(id);
    return p && Date.now() < p.expires ? p : undefined;
  }
  app.get<Params>(path + '/:id', { onRequest: access }, async (req, reply) => {
    const p = probe(req.params.id);
    if (!p) return reply.code(404).send();
    return { page: p.page, socket: p.socket, timing: p.timing };
  });
  app.delete<Params>(path + '/:id', { onRequest: access }, async (req, reply) => {
    if (!probe(req.params.id)) return reply.code(404).send();
    remove(req.params.id);
    return reply.code(204).send();
  });
  app.get<Params>('/check/:id', async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    const p = probe(req.params.id);
    if (!p) return reply.code(404).send();
    p.page = true;
    return reply.type('text/html').send(phonePage);
  });
  app.get<Params>('/check/:id/socket', { websocket: true }, (socket, req) => {
    const p = probe(req.params.id);
    if (p?.page) {
      p.socket = true;
      socket.send('ok');
    }
    socket.close();
  });
  app.get<Params>('/check/:id/rtt', { websocket: true }, (socket, req) => {
    const p = probe(req.params.id);
    if (!p?.page || !p.socket) return socket.close(1008);
    if (p.stop) return socket.close(1013);
    measure(p, socket);
  });
}

// This page also runs on a plain LAN IP. No app bundle, seat, storage or
// additional permissions. Only the optional button starts the sample stream.
const phonePage = `<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Связь со столом</title>
<style>
  body{background:#162321;color:#f9eddd;font:16px/1.5 system-ui;margin:auto;max-width:26rem;padding:6vw}
  h1{font-size:1.4rem}h2{font-size:1.1rem}section{padding-top:6px;border-top:1px solid #455653}
  button{width:100%;min-height:48px;background:#f0c57c;color:#162321;border:0;border-radius:10px;font:inherit;font-weight:600}
  button:disabled{opacity:.7}small{color:#c5cec9}#result{margin:10px 0;font-variant-numeric:tabular-nums}
  #metrics{font-weight:650}#status{color:#9ae2c2}#notice{color:#f0c57c}
</style>
<body>
<h1>Стол доступен</h1>
<p id="status" role="status">Страница открылась. Проверяем связь для игры…</p>
<section id="test" hidden>
  <h2>Задержка WebSocket</h2>
  <p>По желанию измерьте время от запроса ПК до ответа телефона. Оставьте страницу открытой до конца замера.</p>
  <button id="start" data-testid="rtt-start">Измерить задержку</button>
  <div id="result" data-testid="rtt-result" hidden>
    <span id="progress"></span><span id="count" data-testid="rtt-count"></span>
    <div id="metrics" hidden>Медиана <span id="median" data-testid="rtt-median"></span> · 95-й процентиль <span id="p95" data-testid="rtt-p95"></span></div>
  </div>
  <p id="notice" role="status"></p>
  <small>Только обмен сообщениями. Время хода и отрисовки сюда не входит.</small>
</section>
<script>
  const el = id => document.getElementById(id);
  const base = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + location.pathname;
  const start = el('start');
  const number = ms => ms.toLocaleString('ru', {maximumFractionDigits:1}) + ' мс';
  let active, timer;
  function stop() {
    clearTimeout(timer);
    if (active) active.close();
    active = undefined;
  }
  window.addEventListener('pagehide', stop);
  function check() {
    const socket = active = new WebSocket(base + '/socket');
    function failed() {
      if (active !== socket) return;
      stop();
      el('status').textContent = 'Связь не установлена. Попросите мастера повторить проверку и откройте новый QR-код.';
    }
    timer = setTimeout(failed, 6000);
    socket.onclose = failed;
    socket.onmessage = event => {
      if (active !== socket || event.data !== 'ok') return;
      stop();
      el('status').textContent = 'Связь работает. Вернитесь к мастеру за приглашением в игру.';
      el('test').hidden = false;
    };
  }
  start.onclick = () => {
    if (active) return;
    const socket = active = new WebSocket(base + '/rtt');
    start.disabled = true;
    start.textContent = 'Идёт замер…';
    const result = el('result');
    result.hidden = false;
    result.dataset.status = 'running';
    el('metrics').hidden = true;
    el('progress').textContent = 'Запрос ';
    el('count').textContent = '0 из ${attempts}';
    el('notice').textContent = '';
    function finish(note, expired = false) {
      if (active !== socket) return;
      stop();
      if (result.dataset.status === 'running') {
        result.dataset.status = 'partial';
        el('progress').textContent = '';
        el('count').textContent = 'Нет итоговых данных';
      }
      start.disabled = expired;
      start.textContent = expired ? 'Проверка завершена' : 'Повторить замер';
      el('notice').textContent = note;
    }
    function watchdog() {
      clearTimeout(timer);
      timer = setTimeout(() => finish('Связь прервалась. Проверьте Wi-Fi и повторите замер.'), 5000);
    }
    watchdog();
    socket.onclose = event => {
      if (event.code === 1008) finish('Проверка закрыта или истекли две минуты. Попросите новый QR-код.', true);
      else if (event.code === 1013) finish('По этому коду уже идёт замер. Дождитесь его окончания.');
      else finish('Замер прервался. Проверьте Wi-Fi и повторите замер.');
    };
    socket.onmessage = event => {
      if (active !== socket) return;
      if (/^(?:[1-9]|1[0-9]|20)$/.test(event.data)) {
        socket.send(event.data);
        watchdog();
        el('count').textContent = event.data + ' из ${attempts}';
        return;
      }
      const timing = JSON.parse(event.data);
      result.dataset.status = timing.status;
      el('progress').textContent = 'Ответов ';
      el('count').textContent = timing.received + ' из ${attempts}';
      if (timing.received) {
        el('median').textContent = number(timing.median);
        el('p95').textContent = number(timing.p95);
        el('metrics').hidden = false;
      }
      finish(timing.status === 'complete' ? 'Мастер тоже увидит результат.' : 'Не все ответы получены. Повторите замер.');
    };
  };
  check();
</script></body></html>`;
