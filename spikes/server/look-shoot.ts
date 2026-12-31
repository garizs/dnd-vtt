/** Камера съёмки «было» и «стало» для мастера и ТВ: снимает состояние на всех размерах и сама меряет страницу.
 *
 *   const cam = studio('тв', 'было');                 снимки в run/shots/m5/<метка>/тв, замеры там же
 *   await cam.state(page, 'ход героя', () => …, tvSizes);   состояние, две попытки; не вышло — в «не-снято»
 *
 * Замеры (замеры.tsv): состояние, размер, вид, элемент, точки. Виды: «за краем», «обрезано», «не влезло в блок»,
 * «перекрытие»; на ТВ ещё «мелкий текст» (меньше 32 точек при 1920), на планшете «мелкая цель» (меньше 44).
 * Поле карты в «за краем» не считается: карта и должна уходить за край. Оценок камера не ставит. */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CDPSession, Page } from 'playwright';
import sharp from 'sharp';
import { css } from './find.ts';

export type Size = readonly [width: number, height: number, touch?: 'touch'];
export const gmSizes: readonly Size[] = [[1366, 768], [1600, 900], [1920, 1080]];
export const prepSizes: readonly Size[] = [...gmSizes, [1180, 820, 'touch']];
export const tvSizes: readonly Size[] = [[1920, 1080], [3840, 2160]];
/** Без стенда (сверка fight-check) снимать нечего. */
export const dry = !process.env.DND_FIGHT;

const measure = (kind: 'tv' | 'gm', touch: boolean) => `(() => {
  const W = innerWidth, H = innerHeight, out = [];
  const shown = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const marked = (el, key) => { for (let p = el; p; p = p.parentElement) if (p.dataset?.[key]) return p.dataset[key]; return ''; };
  const name = el => {
    const own = el.getAttribute('aria-label') || [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join(' ').trim() || (el.innerText || '').trim().replace(/\\s+/g, ' ');
    const mark = marked(el, 'part') || marked(el, 'testid');
    return (own ? '«' + own.slice(0, 40) + '»' : el.tagName.toLowerCase()) + (mark ? ' [' + mark + (el.dataset.id ? ':' + el.dataset.id.slice(0, 24) : '') + ']' : '');
  };
  const scrolls = el => { for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX + s.overflowY) && (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1)) return p; } return null; };
  const inField = el => !!el.closest('${css('next-field')}');
  const ownText = el => [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim());
  const pressable = 'button,a[href],input:not([type=hidden]):not([type=file]),select,textarea,summary,[role=button],[role=tab],[role=switch],[role=option],[role=menuitem],[role=radio],[role=checkbox]';
  const all = [...document.body.querySelectorAll('*')].filter(el => !el.closest('svg') || el.tagName.toLowerCase() === 'svg');
  const root = document.scrollingElement;
  if (root.scrollWidth > W + 1) out.push(['за краем', 'вся страница шире экрана', root.scrollWidth - W]);
  if (root.scrollHeight > H + 1) out.push(['за краем', 'вся страница выше экрана', root.scrollHeight - H]);
  const small = new Map();
  for (const el of all) {
    const text = ownText(el), act = el.matches(pressable);
    if (!text && !act && !el.matches('img,svg')) continue;
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) continue;
    const scroller = scrolls(el);
    if (!inField(el) && !scroller) {
      const by = Math.max(-r.left, -r.top, r.right - W, r.bottom - H);
      const gone = r.right <= 0 || r.bottom <= 0 || r.left >= W || r.top >= H;
      if (by > 1 && !gone) out.push(['за краем', name(el), Math.round(by)]);
    }
    if (text) {
      const s = getComputedStyle(el);
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'visible') out.push(['обрезано', name(el) + ' по ширине', el.scrollWidth - el.clientWidth]);
      if (el.clientHeight && el.scrollHeight > el.clientHeight + 2 && /(hidden|clip)/.test(s.overflowY)) out.push(['обрезано', name(el) + ' по высоте', el.scrollHeight - el.clientHeight]);
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1 && s.overflowX === 'visible') out.push(['не влезло в блок', name(el) + ' по ширине', el.scrollWidth - el.clientWidth]);
      // Текст шире или ниже блока предка, который прячет лишнее.
      const range = document.createRange(); range.selectNodeContents(el); const t = range.getBoundingClientRect();
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const ps = getComputedStyle(p); if (/(auto|scroll)/.test(ps.overflowX + ps.overflowY)) break;
        if (!/(hidden|clip)/.test(ps.overflowX + ps.overflowY) || inField(p)) continue;
        const b = p.getBoundingClientRect(), by = Math.max(t.right - b.right, t.bottom - b.bottom, b.left - t.left, b.top - t.top);
        if (by > 3 && t.width > 2) out.push(['обрезано', name(el) + ' блоком ' + (p.dataset.part || p.tagName.toLowerCase()), Math.round(by)]);
        break;
      }
      if (${kind === 'tv'} && !inField(el) && t.width > 2 && t.top < H && t.left < W && t.bottom > 0) {
        const px = parseFloat(s.fontSize) * (el.offsetWidth ? r.width / el.offsetWidth : 1);
        if (px < 32 * W / 1920 - .5) small.set(name(el), Math.round(px * 10) / 10);
      }
    }
    if (act && el.clientHeight && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) && !text) out.push(['не влезло в блок', name(el), Math.max(el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth)]);
  }
  for (const [who, px] of small) out.push(['мелкий текст', who, px]);
  // Нажимаемое, которое видно хотя бы в одной из пяти точек.
  const acts = [...document.querySelectorAll(pressable)].filter(el => shown(el)).map(el => ({ el, r: el.getBoundingClientRect() })).filter(({ el, r }) => r.width > 2 && r.height > 2
    && [[.5, .5], [.15, .2], [.85, .2], [.15, .8], [.85, .8]].some(([x, y]) => { const top = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return top && (el === top || el.contains(top)); }));
  for (let i = 0; i < acts.length; i++) for (let j = i + 1; j < acts.length; j++) {
    const a = acts[i], b = acts[j];
    if (a.el.contains(b.el) || b.el.contains(a.el) || (inField(a.el) && inField(b.el))) continue;
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (w > 2 && h > 2) out.push(['перекрытие', name(a.el) + ' × ' + name(b.el), Math.round(w) + '×' + Math.round(h)]);
  }
  if (${touch}) for (const { el, r } of acts) if (!inField(el) && (r.width < 43.5 || r.height < 43.5)) out.push(['мелкая цель', name(el), Math.round(r.width) + '×' + Math.round(r.height)]);
  return out;
})()`;

export function studio(screen: string, label = 'было') {
  const folder = join(resolve(import.meta.dirname, '../../..'), 'run/shots/m5', label, screen), table = join(folder, 'замеры.tsv'), lost = join(folder, 'не-снято.txt');
  if (!dry) mkdirSync(folder, { recursive: true });
  const touched = new WeakMap<Page, CDPSession>();
  /** Планшет: страница та же, а палец вместо мыши включает сам браузер. */
  async function finger(page: Page, on: boolean) {
    let line = touched.get(page);
    if (!line && !on) return;
    if (!line) { line = await page.context().newCDPSession(page); touched.set(page, line); }
    await line.send('Emulation.setTouchEmulationEnabled', { enabled: on, maxTouchPoints: on ? 5 : 1 });
  }
  async function shoot(page: Page, state: string, sizes: readonly Size[]) {
    if (dry) return;
    const was = page.viewportSize()!;
    for (const [width, height, touch] of sizes) {
      await finger(page, !!touch);
      await page.setViewportSize({ width, height });
      await page.waitForFunction(`!document.querySelector('[data-gliding]') && [...document.images].every(i => i.complete)`, undefined, { timeout: 2500 }).catch(() => {});
      await page.waitForTimeout(220);
      const found = await page.evaluate(measure(screen.startsWith('тв') ? 'tv' : 'gm', !!touch)) as [string, string, number | string][];
      const png = await page.screenshot({ animations: 'disabled' });
      let data = await sharp(png).webp({ quality: 82 }).toBuffer();
      for (const quality of [65, 50, 35]) if (data.length > 490_000) data = await sharp(png).webp({ quality }).toBuffer();
      if (data.length > 490_000) data = await sharp(png).resize({ width: Math.round(width * .75) }).webp({ quality: 60 }).toBuffer();
      writeFileSync(join(folder, `${state} · ${width}.webp`), data);
      const seen = new Set<string>(), rows = found.map(([kind, who, px]) => [state, width + '×' + height, kind, who.replace(/\s+/g, ' '), px].join('\t')).filter(row => !seen.has(row) && seen.add(row));
      appendFileSync(table, rows.length ? rows.join('\n') + '\n' : [state, width + '×' + height, 'чисто', '', ''].join('\t') + '\n');
    }
    await finger(page, false);
    await page.setViewportSize(was);
    console.log('снято: ' + state);
  }
  return {
    folder, shoot,
    /** Убрать прежние замеры перед съёмкой с начала. */
    fresh() { if (!dry) { writeFileSync(table, ''); writeFileSync(lost, ''); } },
    async state(page: Page, state: string, run: () => Promise<unknown>, sizes: readonly Size[]) {
      if (dry) return;
      let said = '';
      for (let n = 0; n < 2; n++) try {
        await run();
        await shoot(page, state, sizes);
        return;
      } catch (error) {
        said = (error as Error).message.replace(/\u001b\[[0-9;]*m/g, '').split('\n').slice(0, 4).join(' | ').slice(0, 500);
        console.log(`!! ${state}, попытка ${n + 1}: ${said}`);
        await page.keyboard.press('Escape').catch(() => {});
      }
      appendFileSync(lost, state + '\t' + said + '\n');
    },
    lost: () => dry ? '' : readFileSync(lost, 'utf8'),
  };
}
/** Руки «Подготовки» для сцен боя: напрямую их из сцены не взять, сверка без браузера подменяет этот файл пустышкой. */
export { makeMob, closePrep } from './prep-hand.ts';
