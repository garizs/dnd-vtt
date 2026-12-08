/**
 * Collects .data/reports/** into Markdown tables for docs/stage0-report.md.
 *
 *   pnpm --filter @vtt/spikes summary
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPORTS_DIR } from './paths.ts';

type Rec = Record<string, any>;

function load(kind: string): Rec[] {
  const dir = resolve(REPORTS_DIR, kind);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as Rec);
}

const yes = (v: unknown) => (v === true ? 'да' : v === false ? 'нет' : v == null ? '—' : String(v));
const n = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '—');

function table(head: string[], rows: string[][]): string {
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

const out: string[] = [];

const pwa = load('pwa');
out.push('### (а) HTTPS, PWA, Wake Lock, WebSocket\n');
out.push(
  table(
    ['Устройство', 'HTTPS', 'SW', 'Установлено', 'Wake Lock', 'Экран не гас 2 мин', 'WS RTT p50/p95, мс', 'Возврат после блокировки, мс', 'Вибрация'],
    pwa.map((r) => [
      r.device?.label || r.device?.model || r.received?.ua?.slice(0, 40) || '?',
      yes(r.secure),
      yes(r.serviceWorker),
      yes(r.standalone ?? r.manual?.installed),
      yes(r.wakeLock?.ok),
      yes(r.manual?.screenStayedOn),
      `${n(r.ws?.p50)}/${n(r.ws?.p95)}`,
      n(r.reconnect?.lastMs),
      yes(r.manual?.vibration),
    ]),
  ),
);

const display = load('display');
out.push('\n### (б) Трансляция /display\n');
out.push(
  table(
    ['Отчёт', 'Сек', 'FPS средн.', 'FPS мин. (1 с)', 'Сек со скрытой вкладкой', 'FPS в скрытой', 'Задержка трансляции, мс', 'Мин. читаемая клетка', 'Заметки'],
    display.map((r) => [
      r.label || r.received?.at?.slice(0, 16) || '?',
      n(r.seconds),
      n(r.fpsAvg, 1),
      n(r.fpsMin, 1),
      n(r.hiddenSeconds),
      n(r.fpsHiddenAvg, 1),
      r.manual?.castLatencyMs ?? '—',
      r.manual?.smallestReadableCell ?? '—',
      r.manual?.notes ?? '',
    ]),
  ),
);

const tiles = load('tiles');
out.push('\n### (в) Карта 8k тайлами на телефонах\n');
out.push(
  table(
    ['Устройство', 'Карта', 'Предел', 'MAX_TEXTURE', 'FPS средн.', '5% low', '1% low', 'Тайлов макс.', 'GPU ≈ МБ', 'JS heap МБ', 'Первый кадр, мс'],
    tiles.map((r) => [
      r.device?.label || r.device?.gpu?.slice(0, 30) || r.received?.ua?.slice(0, 30) || '?',
      r.map,
      r.cap ? String(r.cap) : 'нет',
      n(r.device?.maxTexture),
      n(r.bench?.avgFps, 1),
      n(r.bench?.low5Fps, 1),
      n(r.bench?.low1Fps, 1),
      n(r.peakTiles),
      n(r.peakGpuMB),
      n(r.peakHeapMB),
      n(r.firstFullViewMs),
    ]),
  ),
);

const grid = load('grid');
out.push('\n### (г) Детект сетки (страница /grid.html)\n');
const items = grid.flatMap((r) => (r.items as Rec[]) ?? []);
out.push(
  table(
    ['Файл', 'Размер', 'Итог, px', 'Метод', 'Уверенность', 'Вердикт', 'Правильно, px', 'Время, мс'],
    items.map((i) => [i.file, i.size, n(i.cellPx, 1), i.method, n(i.confidence, 2), i.verdict ?? '—', n(i.correctPx, 1), n(i.ms)]),
  ),
);

console.log(out.join('\n'));
