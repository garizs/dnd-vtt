/**
 * §13. Из корня после сборки @vtt/web запустить node spikes/server/frames-e2e.ts
 * отдельно от нагрузочных тестов. Нужен Chromium для Playwright.
 * В .data/frames-e2e/ для каждого окна сравнить moving.stats.avgFps с целью,
 * motion.scrollHz с control.scrollHz при обратном жесте без трассировки.
 * Если driverGaps > 0, подача ввода пропускала интервалы целевого кадра.
 * Повторить на свободном ПК, прежде чем делать выводы о скорости клиента.
 * Пять секунд покоя проверяет idleStopped. Фоновая отрисовка даёт код 1.
 * Порог FPS в эмуляции диагностический. Отдельно проверить реальный телефон.
 *
 * One visible page at a time so Chromium's process-wide trace measures just
 * the target. No screenshots, overlays, frame timers or animation loops.
 */
import { access, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus, freemem } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, devices, type Browser, type CDPSession, type Locator, type Page } from 'playwright';
import sharp from 'sharp';
import { createApp } from '@vtt/server';
import { admitProbe } from './sheet-admission.ts';
import type { Response } from '@vtt/shared/table/protocol.ts';
import { frameStats, round } from '../src/stats.ts';
import { DATA, ensureDir } from './paths.ts';

const root = resolve(process.env.VTT_WEB_DIST ?? resolve(import.meta.dirname, '../../packages/web/dist'));
const started = new Date().toISOString();
const output = resolve(ensureDir(resolve(DATA, 'frames-e2e')), started.replaceAll(':', '-') + '.json');
const config = {
  gm: { width: 1920, height: 1080, target: 60 },
  sheet: { width: 852, height: 393, target: 30 },
  deviceScaleFactor: 1, map: { cols: 32, rows: 18, cell: 64 }, idleMs: 5000,
  inputHz: 120, steps: 240,
};
type Role = 'gm' | 'sheet';
const machine = { cpu: cpus()[0]?.model.trim(), threads: availableParallelism(), freeMiB: Math.floor(freemem() / 2 ** 20) };
let stage = 'сборка packages/web/dist';
let code = '';
const faults = new Set<string>();
class ProbeError extends Error {}
function check(test: unknown, message: string): asserts test {
  if (!test) throw new ProbeError(message);
}

async function map(gm: Page) {
  const { cols, rows, cell } = config.map;
  const image = (await sharp({ create: { width: cols * cell, height: rows * cell, channels: 3, background: '#395c59' } })
    .png().toBuffer()).toString('base64');
  const buffer = Buffer.from(JSON.stringify({
    format: 0.3, image, resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: cols, y: rows }, pixels_per_grid: cell },
  }));
  await gm.getByTestId('map-file').setInputFiles({ name: 'Поле.dd2vtt', mimeType: 'application/json', buffer });
  await gm.getByText('Поле ' + cols + ' × ' + rows).waitFor();
  await gm.getByTestId('calibration-save').click();
  await gm.locator('.workspace .tile-layer img').first().waitFor();
  await gm.getByTestId('camera-in').click();
  await gm.getByTestId('camera-in').click();
  await gm.getByTestId('camera-pan').click();
}

async function join(sheet: Page, host: Host) {
  const hero = { v: 1, id: 'frames', name: 'Мира', created: true, raceId: 'human',
    classes: [{ classId: 'fighter', level: 1 }], hp: { current: 9 } };
  const picker = sheet.waitForEvent('filechooser');
  await sheet.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
  await sheet.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await sheet.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Открыть стол' }).tap();
  await sheet.getByTestId('sheet-join').tap();
  await admitProbe(host, sheet);
  await sheet.getByTestId('sheet-connected').waitFor();
}

async function counters(cdp: CDPSession) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  function read(name: string) {
    const metric = metrics.find(m => m.name === name);
    check(metric, 'Нет счётчика ' + name);
    return metric.value;
  }
  return { time: read('Timestamp') * 1000, layouts: read('LayoutCount'), styles: read('RecalcStyleCount') };
}
type Snapshot = Awaited<ReturnType<typeof counters>>;
const signals = ['DrawFrame', 'Paint', 'FireAnimationFrame', 'DroppedFrame'] as const;
type Signal = typeof signals[number];

// Store only event times. Never serialize tracing payloads, URLs or page contents.
function recorder(cdp: CDPSession) {
  const times = new Map<string, number[]>(signals.map(key => [key, []]));
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value) {
      if (event.name && event.ph !== 'E') times.get(event.name)?.push(Number(event.ts) / 1000);
    }
  });
  return {
    async start() {
      await cdp.send('Tracing.start', {
        categories: '-*,devtools.timeline,disabled-by-default-devtools.timeline.frame', transferMode: 'ReportEvents',
      });
    },
    async stop() {
      const done = new Promise<boolean>(resolve => cdp.once('Tracing.tracingComplete', e => resolve(!e.dataLossOccurred)));
      await cdp.send('Tracing.end');
      check(await done, 'Chromium потерял часть трассировки');
    },
    window(from: Snapshot, to: Snapshot) {
      const within = (key: Signal) => times.get(key)!.filter(t => t >= from.time && t < to.time).sort((a, b) => a - b);
      const frames = within('DrawFrame');
      const intervals = frames.slice(1).map((t, i) => round(t - frames[i]!, 3));
      const { frames: intervalCount, ...stats } = frameStats(intervals);
      return {
        durationMs: to.time - from.time, drawn: frames.length, dropped: within('DroppedFrame').length,
        paints: within('Paint').length, raf: within('FireAnimationFrame').length,
        layouts: to.layouts - from.layouts, styles: to.styles - from.styles,
        stats: { intervalCount, ...stats }, intervals,
      };
    },
  };
}

// The passive listener only timestamps actual scroll notifications. Read geometry
// once at each end and detach the listener before measuring the idle period.
async function pan(page: Page, cdp: CDPSession, viewport: Locator, role: Role, reverse: boolean) {
  const mobile = role === 'sheet';
  const box = await viewport.boundingBox();
  check(box, 'Не найдено поле');
  const distance = (mobile ? 240 : 600) * (reverse ? -1 : 1);
  const x = Math.round(box.x + (box.width + distance) / 2), y = Math.round(box.y + box.height / 2);
  check(await viewport.evaluate((el, { x, y }) => el.contains(el.getRootNode().elementFromPoint(x, y)), { x, y }),
    'Начальная точка жеста перекрыта');
  if (!mobile) {
    await page.mouse.move(x, y);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  }
  const left = await viewport.evaluate(el => {
    const times: number[] = [];
    const scroll = () => { times.push(performance.now()); };
    el.addEventListener('scroll', scroll, { passive: true });
    Reflect.set(el, '__endPan', () => {
      el.removeEventListener('scroll', scroll);
      Reflect.deleteProperty(el, '__endPan');
      return { times, left: el.scrollLeft };
    });
    return el.scrollLeft;
  });
  const start = await counters(cdp);
  if (mobile) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  }
  // Serially awaiting dispatchTouchEvent capped the driver at 30 Hz. Queue
  // the fixed gesture from Node independently of Chromium's acknowledgements.
  const issued: number[] = [];
  await Promise.all(Array.from({ length: config.steps }, async (_, i) => {
    await delay((i + 1) * 1000 / config.inputHz);
    const point = { x: x - distance * (i + 1) / config.steps, y };
    issued.push(performance.now());
    if (mobile) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
    else await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'left', buttons: 1 });
  }));
  const issuedHz = (issued.length - 1) * 1000 / (issued.at(-1)! - issued[0]!);
  const gaps = issued.slice(1).map((t, i) => t - issued[i]!);
  const driverGaps = gaps.filter(ms => ms > 1000 / config[role].target).length;
  if (mobile) {
    await delay(120); // Release at rest to avoid inertia.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - distance, y, button: 'left', clickCount: 1 });
  }
  await delay(100); // Let the final input reach the compositor.
  const end = await counters(cdp);
  const result: { times: number[]; left: number } = await viewport.evaluate(el => Reflect.get(el, '__endPan')());
  const { times } = result;
  const delta = result.left - left;
  check(delta / distance >= 0.85 && times.length > 1, 'Прокрутка карты составила ' + delta + ' px');
  const elapsed = times.at(-1)! - times[0]!;
  check(elapsed >= 1500, 'Жест слишком короткий для замера');
  return { start, end, motion: {
    delta, issuedHz, maxInputGapMs: Math.max(...gaps), driverGaps,
    scrolls: times.length, elapsed, scrollHz: (times.length - 1) * 1000 / elapsed,
  } };
}

async function measure(page: Page, role: Role) {
  const mobile = role === 'sheet';
  const viewport = mobile ? page.getByTestId('table-map').locator('.scroller') : page.locator('.workspace .camera-stage');
  await viewport.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await viewport.locator('.tile-layer img').first().evaluate(img => img.decode());
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const trace = recorder(cdp);
  await delay(1000);
  const size = await viewport.evaluate(el => {
    const win = el.ownerDocument.defaultView!;
    return {
      visible: el.ownerDocument.visibilityState === 'visible', width: win.innerWidth, height: win.innerHeight,
      mapWidth: el.clientWidth, mapHeight: el.clientHeight, pixelRatio: win.devicePixelRatio,
    };
  });
  check(size.visible && size.width === config[role].width && size.height === config[role].height &&
    size.pixelRatio === config.deviceScaleFactor, 'Вкладка скрыта или изменились размеры окна');
  stage = role + ' — прокрутка';
  await trace.start();
  const active = await pan(page, cdp, viewport, role, false);
  await delay(1200);
  stage = role + ' — покой';
  const from = await counters(cdp);
  await delay(config.idleMs);
  const to = await counters(cdp);
  await trace.stop();
  check(await viewport.evaluate(el => el.ownerDocument.visibilityState === 'visible'), 'Вкладка скрыта во время паузы');
  const moving = trace.window(active.start, active.end);
  const idle = trace.window(from, to);
  check(moving.drawn >= 2, 'Нет событий DrawFrame при движении');
  stage = role + ' — контроль без трассировки';
  const control = await pan(page, cdp, viewport, role, true);
  await cdp.detach();
  check(!faults.size, [...faults].join(', '));
  const idleStopped = !idle.drawn && !idle.paints && !idle.raf && !idle.layouts && !idle.styles;
  return {
    size, moving, motion: active.motion, control: control.motion, idle,
    reachesTarget: moving.stats.avgFps >= config[role].target, idleStopped,
  };
}

type Host = Awaited<ReturnType<typeof createApp>>;
async function profile(browser: Browser, host: Host, role: Role) {
  const mobile = role === 'sheet';
  const { width, height } = config[role];
  stage = role + ' — подключение';
  const page = await browser.newPage({
    ...(mobile ? devices['Pixel 7'] : {}), viewport: { width, height }, deviceScaleFactor: config.deviceScaleFactor,
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(12_000);
  await page.route(url => url.origin !== host.origin, route => {
    faults.add('Заблокирован внешний запрос');
    return route.abort();
  });
  await page.routeWebSocket(url => url.origin !== host.origin.replace('http:', 'ws:'), ws => {
    faults.add('Заблокирован внешний WebSocket');
    return ws.close();
  });
  page.on('pageerror', () => faults.add('Ошибка страницы'));
  page.on('websocket', ws => ws.on('framereceived', ({ payload }) => {
    const frame: Response = JSON.parse(payload.toString());
    if (frame.type === 'reject') faults.add('Отказ сервера');
    if (!mobile && frame.type === 'view' && frame.view.invite) code = frame.view.invite.slice(-4);
    if (mobile && payload.toString().includes(host.gm)) faults.add('Ключ мастера в трафике игрока');
  }));
  try {
    if (mobile) check(code, 'Нет приглашения');
    await page.goto(mobile ? host.origin + '/sheet/?code=' + code : host.launch());
    if (mobile) await join(page, host);
    else await map(page);
    const result = await measure(page, role);
    console.log(role, round(result.moving.stats.avgFps, 3), 'FPS, прокруток в секунду при записи и без неё',
      round(result.motion.scrollHz), round(result.control.scrollHz), 'в покое кадров', result.idle.drawn);
    if (!result.reachesTarget) console.warn(role, '— ниже цели', config[role].target, 'FPS');
    if (result.motion.driverGaps || result.control.driverGaps) {
      console.warn(role, '— паузы подачи ввода дольше кадра при записи и без неё',
        result.motion.driverGaps, result.control.driverGaps);
    }
    if (!result.idleStopped) {
      console.warn(role, '— во время паузы отрисовка продолжалась');
      process.exitCode = 1;
    }
    return result;
  } finally { await page.close(); }
}

const results: Partial<Record<Role, Awaited<ReturnType<typeof profile>>>> = {};
let version: string | undefined, failure: string | undefined;
try {
  await access(resolve(root, 'sheet/index.html'));
  const host = await createApp({ root, port: 0, db: ':memory:' });
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
      args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    try {
      version = browser.version();
      for (const role of ['gm', 'sheet'] as const) results[role] = await profile(browser, host, role);
    } finally { await browser.close(); }
  } finally { await host.app.close(); }
} catch (error) {
  const line = error instanceof Error && error.stack?.match(/frames-e2e\.ts:\d+/)?.[0];
  failure = stage + ' — ' + (error instanceof ProbeError ? error.message : line || 'ошибка запуска');
  console.error(failure);
  process.exitCode = 1;
}
await writeFile(output, JSON.stringify({
  started, finished: new Date().toISOString(), machine, version, config,
  scope: 'Headless Chromium on loopback. Mobile viewport emulated on desktop. No physical display timing.',
  metric: 'DrawFrame intervals in ms, active map pan. Idle after settling for 1.2s. Control uses reverse gesture without tracing.',
  results, failure,
}, null, 2));
console.log('Отчёт', output);
