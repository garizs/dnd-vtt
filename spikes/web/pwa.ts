/**
 * Spike (а) on a phone: secure context, service worker, install, persistent storage, Wake Lock,
 * WebSocket RTT, reconnect after the screen was locked, token move to /display, vibration.
 */
import { percentile } from '../src/stats.ts';
import { $, bindLabel, deviceInfo, runId, sendReport, wsUrl } from './common.ts';

const RUN = runId('pwa');
const t0 = performance.now();
const logEl = $('#log');
function log(msg: string): void {
  logEl.textContent = `${((performance.now() - t0) / 1000).toFixed(1)}s ${msg}\n` + logEl.textContent;
}

bindLabel($('#label') as HTMLInputElement);

// ---- static checks ----
const standalone =
  matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const state: Record<string, unknown> = {
  secure: isSecureContext,
  origin: location.origin,
  standalone,
  serviceWorker: false,
  persisted: null as boolean | null,
  wakeLockApi: 'wakeLock' in navigator,
  vibrateApi: 'vibrate' in navigator,
};

function renderChecks(): void {
  const rows: [string, unknown][] = [
    ['HTTPS (secure context)', state.secure],
    ['Service worker', state.serviceWorker],
    ['Открыто как приложение', state.standalone],
    ['Хранилище не сотрётся (persist)', state.persisted],
    ['Wake Lock API есть', state.wakeLockApi],
    ['Вибрация API есть', state.vibrateApi],
    ['WebSocket', wsOpen ? true : wsEverOpened ? 'переподключается' : false],
  ];
  $('#checks').innerHTML = rows
    .map(([k, v]) => {
      const cls = v === true ? 'ok' : v === false ? 'bad' : 'warn';
      const txt = v === true ? 'да' : v === false ? 'нет' : v === null ? '—' : String(v);
      return `<li><span>${k}</span><span class="${cls}">${txt}</span></li>`;
    })
    .join('');
}

if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker
    .register('/sw.js')
    .then(async () => {
      await navigator.serviceWorker.ready;
      state.serviceWorker = true;
      renderChecks();
    })
    .catch((e) => log(`SW: ${e}`));
}
navigator.storage
  ?.persist?.()
  .then((p) => {
    state.persisted = p;
    renderChecks();
  })
  .catch(() => undefined);

// ---- install ----
let installEvent: (Event & { prompt: () => Promise<void> }) | null = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e as typeof installEvent;
  $('#install').hidden = false;
});
$('#install').addEventListener('click', async () => {
  await installEvent?.prompt();
  $('#install').hidden = true;
});

// ---- Wake Lock ----
let wakeWanted = false;
let sentinel: WakeLockSentinel | null = null;
const wake = { ok: null as boolean | null, error: '', reacquired: 0, released: 0 };
async function acquireWake(): Promise<void> {
  try {
    sentinel = await navigator.wakeLock.request('screen');
    wake.ok = true;
    $('#wake-state').innerHTML = '<span class="ok">держу экран</span>';
    sentinel.addEventListener('release', () => {
      wake.released++;
      $('#wake-state').innerHTML = '<span class="warn">отпущен</span>';
      log('wake lock отпущен');
    });
  } catch (e) {
    wake.ok = false;
    wake.error = String(e);
    $('#wake-state').innerHTML = `<span class="bad">${e}</span>`;
  }
}
$('#wake').addEventListener('click', async () => {
  wakeWanted = true;
  await acquireWake();
});

// ---- WebSocket ----
let ws: WebSocket | null = null;
let wsOpen = false;
let wsEverOpened = false;
let backoff = 250;
let hiddenAt = 0;
let visibleAt = 0;
let waitingReturn = false;
const reconnect = { lastMs: null as number | null, survivedHidden: [] as boolean[], samples: [] as number[] };
const pending = new Map<number, number>();
const moves = new Map<number, number>();
const moveRtt: number[] = [];

function connect(): void {
  ws = new WebSocket(wsUrl());
  ws.onopen = () => {
    wsOpen = true;
    wsEverOpened = true;
    backoff = 250;
    ws!.send(JSON.stringify({ t: 'hello', role: 'phone' }));
    if (waitingReturn) {
      const ms = Math.round(performance.now() - visibleAt);
      reconnect.lastMs = ms;
      reconnect.samples.push(ms);
      waitingReturn = false;
      $('#reconnect').innerHTML = `Связь вернулась за <b>${ms} мс</b> после разблокировки (соединение рвалось).`;
      log(`reconnect ${ms} ms`);
    }
    renderChecks();
  };
  ws.onclose = () => {
    wsOpen = false;
    renderChecks();
    if (document.visibilityState === 'visible') setTimeout(connect, (backoff = Math.min(backoff * 2, 4000)));
  };
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data)) as { t: string; id: number };
    if (m.t === 'pong') {
      const sent = pending.get(m.id);
      if (sent !== undefined) {
        pending.delete(m.id);
        rtts.push(performance.now() - sent);
      }
    } else if (m.t === 'shown') {
      const sent = moves.get(m.id);
      if (sent !== undefined) {
        const ms = performance.now() - sent;
        moveRtt.push(ms);
        $('#move-result').innerHTML = `телефон → сервер → экран стола (кадр нарисован) → телефон: <b>${ms.toFixed(0)} мс</b>`;
      }
    }
  };
}
connect();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = performance.now();
    return;
  }
  visibleAt = performance.now();
  const hiddenFor = visibleAt - hiddenAt;
  log(`вернулись через ${(hiddenFor / 1000).toFixed(0)} с, WS ${wsOpen ? 'жив' : 'закрыт'}`);
  reconnect.survivedHidden.push(wsOpen);
  if (wsOpen) {
    $('#reconnect').innerHTML = `Соединение пережило блокировку (${(hiddenFor / 1000).toFixed(0)} с), переподключение не понадобилось.`;
  } else {
    waitingReturn = true;
    backoff = 250;
    if (!ws || ws.readyState === WebSocket.CLOSED) connect();
  }
  if (wakeWanted && (!sentinel || sentinel.released)) {
    wake.reacquired++;
    void acquireWake();
  }
});

// ---- ping test ----
const rtts: number[] = [];
const ws_ = { p50: null as number | null, p95: null as number | null, max: null as number | null, lost: 0 };
$('#ping').addEventListener('click', async () => {
  rtts.length = 0;
  pending.clear();
  for (let i = 0; i < 100; i++) {
    if (!ws || ws.readyState !== WebSocket.OPEN) break;
    pending.set(i, performance.now());
    ws.send(JSON.stringify({ t: 'ping', id: i }));
    await new Promise((r) => setTimeout(r, 30));
  }
  await new Promise((r) => setTimeout(r, 1000));
  ws_.p50 = percentile(rtts, 0.5);
  ws_.p95 = percentile(rtts, 0.95);
  ws_.max = Math.max(...rtts);
  ws_.lost = 100 - rtts.length;
  $('#ping-result').innerHTML = `RTT: медиана <b>${ws_.p50.toFixed(1)} мс</b>, p95 <b>${ws_.p95.toFixed(1)} мс</b>, макс ${ws_.max.toFixed(0)} мс, потеряно ${ws_.lost}`;
});

// ---- token move ----
let moveId = 0;
$('#move').addEventListener('click', () => {
  const id = ++moveId;
  moves.set(id, performance.now());
  ws?.send(JSON.stringify({ t: 'move', id, dx: 1 }));
});

// ---- vibration ----
$('#vibrate').addEventListener('click', () => {
  const ok = navigator.vibrate?.([200, 100, 200]) ?? false;
  $('#vibrate-state').textContent = ok ? 'отправлено' : 'не поддерживается (iPhone)';
  state.vibrateCall = ok;
});

// ---- report ----
$('#send').addEventListener('click', async () => {
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  const checked = (id: string) => ($(id) as HTMLInputElement).checked;
  try {
    const file = await sendReport('pwa', {
      runId: RUN,
      ...state,
      device: deviceInfo(),
      wakeLock: wake,
      ws: ws_,
      reconnect,
      moveRttMs: moveRtt,
      loadMs: nav ? Math.round(nav.loadEventEnd) : null,
      manual: {
        qr: checked('#m-qr'),
        installed: checked('#m-installed'),
        screenStayedOn: checked('#m-screen'),
        vibration: checked('#m-vibration'),
        notes: ($('#m-notes') as HTMLInputElement).value,
      },
    });
    $('#send-state').innerHTML = `<span class="ok">сохранено: ${file}</span>`;
  } catch (e) {
    $('#send-state').innerHTML = `<span class="bad">${e}</span>`;
  }
});

renderChecks();
