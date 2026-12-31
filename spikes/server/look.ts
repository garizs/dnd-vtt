/**
 * Руки для съёмки «было» и «стало». Сцена снимает состояния, эти же руки потом кладут пары рядом.
 *
 * В сцене:
 *   const look = album('phone', process.argv[3]);              папка .work/look/phone/<метка>, метка «было» или «стало»
 *   for (const size of phoneSizes) { await look.at(page, size); await look.snap(page, 'свой ход'); }
 *
 * После двух прогонов, без браузера:
 *   node spikes/server/look.ts лист  <альбом> <метка> [начало имени]            все снимки одним листом, чтобы просмотреть подряд
 *   node spikes/server/look.ts место <альбом> <метка> <имя> x,y,ширина,высота    вырезка втрое; числа в точках экрана
 *   node spikes/server/look.ts пара  <альбом> <имя> <куда.jpg> [x,y,ширина,высота]   «было» и «стало» одного масштаба с подписями
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { css } from './find.ts';

export type Size = readonly [width: number, height: number];
/** Телефон в бою, плотность та же, что у стенда. */
export const phoneSizes: readonly Size[] = [[844, 390], [740, 360], [568, 320]];
/** Точек снимка на одну точку экрана: телефоны стенда открыты с двойной плотностью. */
const density = 2;

/** Дорожка лежит в .work/lanes/N, а снимки общие: «было» с одной дорожки сравнивают со «стало» с другой. */
const shelf = () => {
  const own = resolve(import.meta.dirname, '../../..'), at = own.lastIndexOf('/.work/lanes/');
  return process.env.DND_LOOK ?? join(at < 0 ? own : own.slice(0, at), '.work/look');
};
const nameOf = (state: string, [width]: Size) => `${state} · ${width}.png`;

export function album(name: string, label = 'стало') {
  const folder = join(shelf(), name, label);
  mkdirSync(folder, { recursive: true });
  const notes = join(folder, 'замечания.txt');
  let size: Size = phoneSizes[0]!;
  return {
    folder,
    async at(page: Page, next: Size) {
      size = next;
      await page.setViewportSize({ width: next[0], height: next[1] });
      await still(page);
    },
    /** Снимок состояния на нынешнем размере. Имя без размера: пару находят по нему. */
    async snap(page: Page, state: string) {
      await still(page);
      await page.screenshot({ path: join(folder, nameOf(state, size)), animations: 'disabled' });
      const wrong = await flaws(page);
      if (wrong.length) appendFileSync(notes, `${state} · ${size[0]}\n${wrong.map(one => '   ' + one).join('\n')}\n`);
    },
    /** Замечания копятся от прогона к прогону: прежние убирает тот, кто снимает альбом заново. */
    fresh() { rmSync(notes, { force: true }); },
  };
}
export type Album = ReturnType<typeof album>;
/** Карта едет плавно, панель появляется, рисунки грузятся: снимать, когда всё встало. */
async function still(page: Page) {
  await page.waitForFunction(`!document.querySelector('[data-gliding]') && [...document.images].every(i => i.complete)`, undefined, { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(180);
}

/** Что видно без глаз: мелкий текст, обрезанные слова, уехавшее за край и фигуры под панелями. Это подсказка, куда смотреть, а не оценка вида. */
const flaws = (page: Page) => page.evaluate<string[]>(`(() => {
  const root = document.querySelector(${JSON.stringify(css('next-phone'))}) ?? document.body, out = new Set(), wide = innerWidth, high = innerHeight;
  const seen = el => { const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > .1; };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; node = walk.nextNode();) {
    const text = node.data.trim(), el = node.parentElement;
    if (!text || !el || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width < 3 || box.height < 3 || box.right < 0 || box.bottom < 0 || box.left > wide || box.top > high) continue;
    const own = el.getBoundingClientRect();
    // Слово только для чтения вслух сжато в точку.
    if (own.width <= 2 || own.height <= 2) continue;
    const top = document.elementFromPoint(Math.min(wide - 1, Math.max(0, box.left + box.width / 2)), Math.min(high - 1, Math.max(0, box.top + box.height / 2)));
    if (top && !el.contains(top) && !top.contains(el) && !el.closest('[data-token]')) { if (top.closest('dialog')) continue; }
    const zoom = el.offsetWidth ? own.width / el.offsetWidth : 1, size = parseFloat(getComputedStyle(el).fontSize) * (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
    if (size < 11.9) out.add('мелко ' + size.toFixed(1) + ': «' + text.slice(0, 40) + '»');
    if (box.left < -1 || box.top < -1 || box.right > wide + 1 || box.bottom > high + 1) if (!el.closest('[data-part=field],[data-part=queue],[data-scroll]')) out.add('за краем: «' + text.slice(0, 40) + '»');
    const cut = el.closest('*');
    if ((cut.scrollWidth > cut.clientWidth + 1 && getComputedStyle(cut).textOverflow === 'ellipsis') || (cut.scrollHeight > cut.clientHeight + 2 && getComputedStyle(cut).webkitLineClamp !== 'none')) out.add('обрезано: «' + text.slice(0, 50) + '»');
  }
  if (!document.querySelector('dialog[open]')) for (const token of root.querySelectorAll('[data-token]')) {
    const body = token.querySelector('[data-part=token-body]') ?? token, b = body.getBoundingClientRect(), name = body.getAttribute('aria-label') ?? token.dataset.token;
    const over = [[.5, .5], [.2, .3], [.8, .3], [.2, .7], [.8, .7]].map(([x, y]) => [b.left + b.width * x, b.top + b.height * y]).map(([x, y]) => x < 0 || y < 0 || x >= wide || y >= high ? 'край' : (el => !el || el.closest('[data-part=field]') ? '' : el.closest('[data-part]')?.dataset.part || el.tagName)(document.elementFromPoint(x, y))).filter(Boolean);
    if (over.length > 1) out.add((over.length > 3 ? 'закрыта' : 'задета') + ' фигура ' + String(name).slice(0, 34) + (token.dataset.mark ? ' [' + token.dataset.mark + ']' : '') + (token.dataset.active !== undefined ? ' [ходит]' : '') + ': ' + [...new Set(over.map(String))].join(', ').slice(0, 90));
  }
  return [...out];
})()`);

// ── Листы и пары ──

const label = (text: string, width: number, height = 34, size = 19) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#11151b"/>
  <text x="10" y="${height / 2 + size * .36}" font-family="DejaVu Sans, sans-serif" font-size="${size}" font-weight="700" fill="#e9dcc0">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text></svg>`);
type Cut = readonly [x: number, y: number, width: number, height: number];
/** Место снимка втрое крупнее экрана. Без места снимок целиком, как он есть. */
async function cut(file: string, place?: Cut) {
  if (!place) return sharp(file).png().toBuffer();
  const [left, top, width, height] = place.map(n => Math.round(n * density)) as unknown as Cut, whole = await sharp(file).metadata();
  const box = { left, top, width: Math.min(width, whole.width! - left), height: Math.min(height, whole.height! - top) };
  return sharp(file).extract(box).resize({ width: Math.round(box.width * 3 / density) }).png().toBuffer();
}
const sized = async (input: Buffer) => { const { width, height } = await sharp(input).metadata(); return { input, width: width!, height: height! }; };

/** «Было» и «стало» рядом, широкие — друг под другом. */
export async function pair(before: string, after: string, title: string, to: string, place?: Cut) {
  const [a, b] = await Promise.all([before, after].map(async file => sized(await cut(file, place)))) as [Awaited<ReturnType<typeof sized>>, Awaited<ReturnType<typeof sized>>];
  const across = a.width <= 900, gap = 10, head = 38, width = across ? a.width + gap + b.width : Math.max(a.width, b.width), height = across ? head + Math.max(a.height, b.height) : head * 2 + a.height + b.height + gap;
  const second = across ? { left: a.width + gap, top: 0 } : { left: 0, top: head + a.height + gap };
  mkdirSync(dirname(to), { recursive: true });
  await sharp({ create: { width, height, channels: 3, background: '#11151b' } }).composite([
    { input: label('Было. ' + title, a.width, head), left: 0, top: 0 }, { input: a.input, left: 0, top: head },
    { input: label('Стало', b.width, head), ...second }, { input: b.input, left: second.left, top: second.top + head },
  ]).jpeg({ quality: 82 }).toFile(to);
}

/** Все состояния одним листом, по два в ряд. */
async function sheet(folder: string, start: string, to: string) {
  const files = readdirSync(folder).filter(one => one.endsWith('.png') && one.startsWith(start)).sort(), w = 1000, head = 30, layers: { input: Buffer; left: number; top: number }[] = [];
  let top = 0;
  for (let i = 0; i < files.length; i += 2) {
    let row = 0;
    for (const [n, name] of files.slice(i, i + 2).entries()) {
      const one = await sized(await sharp(join(folder, name)).resize({ width: w }).png().toBuffer());
      layers.push({ input: label(name.replace('.png', ''), w, head, 17), left: n * (w + 8), top }, { input: one.input, left: n * (w + 8), top: top + head });
      row = Math.max(row, one.height);
    }
    top += row + head + 8;
  }
  if (!files.length) throw Error(`В ${folder} нет снимков «${start}»`);
  await sharp({ create: { width: w * 2 + 8, height: top, channels: 3, background: '#11151b' } }).composite(layers).jpeg({ quality: 84 }).toFile(to);
  return files.length;
}

if (import.meta.main) {
  const [what, name = '', ...rest] = process.argv.slice(2), at = (label: string, file = '') => join(shelf(), name, label, file), place = (text?: string) => text?.split(',').map(Number) as unknown as Cut | undefined;
  const png = (state: string) => state.endsWith('.png') ? state : state + '.png';
  if (what === 'лист') {
    const [label = 'стало', start = ''] = rest, to = join(shelf(), name, `лист ${[label, start].filter(Boolean).join(' ')}.jpg`);
    console.log(await sheet(at(label), start, to) + ' снимков: ' + to);
  } else if (what === 'место') {
    const [label = '', state = '', box] = rest, to = join(shelf(), name, 'место.png');
    await sharp(await cut(at(label, png(state)), place(box))).toFile(to);
    console.log(to);
  } else if (what === 'пара') {
    const [state = '', to = '', box] = rest, files = [at('было', png(state)), at('стало', png(state))] as const, lost = files.find(file => !existsSync(file));
    if (lost || !to) { console.error(lost ? 'Нет снимка ' + lost : 'Куда положить пару?'); process.exit(1); }
    await pair(...files, state.replace('.png', ''), resolve(to), place(box));
    console.log(resolve(to));
  } else { console.error('Есть: лист, место, пара. Как звать — в начале файла.'); process.exit(1); }
}
