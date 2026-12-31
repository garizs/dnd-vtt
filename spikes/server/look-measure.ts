/**
 * Снимок состояния и механические замеры страницы для съёмки «было» вехи 5. Берут look-phone-calm.ts и look-sheet.ts.
 * Замеры: элемент вышел за край экрана (на сколько точек), текст обрезан или содержимое больше своего блока,
 * два нажимаемых элемента перекрываются (какие и на сколько). Оценок вида здесь нет.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import sharp from 'sharp';

export type Size = readonly [width: number, height: number];
const measure = `(() => {
  const wide = document.documentElement.clientWidth || innerWidth, high = innerHeight, out = [];
  const modal = [...document.querySelectorAll('dialog')].filter(d => d.matches(':modal')).pop();
  const root = modal ?? document.body;
  const shown = el => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) && !el.closest('[inert]');
  const words = el => (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('alt') || '').replace(/\\s+/g, ' ').trim().slice(0, 34);
  const name = el => {
    const mark = ['data-part', 'data-mechanic', 'data-testid', 'data-id', 'data-key'].map(a => el.getAttribute(a) && a.slice(5) + '=' + el.getAttribute(a)).filter(Boolean)[0]
      || el.closest('[data-part]')?.getAttribute('data-part') && 'в ' + el.closest('[data-part]').getAttribute('data-part');
    return el.tagName.toLowerCase() + (mark ? ' [' + mark + ']' : '') + (words(el) ? ' «' + words(el) + '»' : '');
  };
  const scroller = (el, axis) => {
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p), o = axis === 'x' ? s.overflowX : s.overflowY;
      if (/auto|scroll/.test(o) && (axis === 'x' ? p.scrollWidth > p.clientWidth + 1 : p.scrollHeight > p.clientHeight + 1)) return p;
    }
    return null;
  };
  const pinned = el => { for (let p = el; p && p !== document.body; p = p.parentElement) if (/fixed|sticky/.test(getComputedStyle(p).position)) return p; return null; };
  const pageScrolls = document.documentElement.scrollHeight > high + 1 && getComputedStyle(document.body).overflowY !== 'hidden' && getComputedStyle(document.documentElement).overflowY !== 'hidden';
  if (document.documentElement.scrollWidth > wide + 1) out.push(['край', 'страница шире экрана', document.documentElement.scrollWidth - wide + ' по ширине']);
  const press = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=menuitem], [data-key], [data-token]';
  const all = [...root.querySelectorAll('*')].filter(el => !(el instanceof SVGElement && el.tagName !== 'svg'));
  const sides = new Set();
  for (const el of all) {
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim());
    const leaf = own || el.matches(press) || el.tagName === 'IMG';
    if (!shown(el)) continue;
    const b = el.getBoundingClientRect();
    if (b.width <= 2 || b.height <= 2) continue;
    // За краем экрана.
    if (leaf && !el.closest('[data-part=field]')) {
      const over = [];
      if (!scroller(el, 'x')) { if (b.left < -1) over.push('слева на ' + Math.round(-b.left)); if (b.right > wide + 1) over.push('справа на ' + Math.round(b.right - wide)); }
      if (!scroller(el, 'y') && (!pageScrolls || pinned(el))) { if (b.top < -1) over.push('сверху на ' + Math.round(-b.top)); if (b.bottom > high + 1) over.push('снизу на ' + Math.round(b.bottom - high)); }
      const whole = b.right <= 0 || b.left >= wide || b.bottom <= 0 || b.top >= high;
      if (over.length && !whole && ![...sides].some(p => p.contains(el))) { sides.add(el); out.push(['край', name(el), over.join(', ')]); }
    }
    // Обрезано или не помещается в свой блок.
    if (el.clientWidth > 2 && el.clientHeight > 2 && b.bottom > 0 && b.top < high && !el.closest('[data-part=field]')) {
      const s = getComputedStyle(el), dx = el.scrollWidth - el.clientWidth, dy = el.scrollHeight - el.clientHeight;
      const hidx = /hidden|clip/.test(s.overflowX), hidy = /hidden|clip/.test(s.overflowY) || s.webkitLineClamp !== 'none';
      const text = el.innerText?.trim();
      if (text && dx > 1 && (hidx || (own && s.overflowX === 'visible'))) out.push(['обрезано', name(el), 'по ширине на ' + dx + (s.textOverflow === 'ellipsis' ? ' (многоточие)' : hidx ? ' (срезано)' : ' (вылезает из блока)')]);
      if (text && dy > 2 && own && (hidy || s.overflowY === 'visible')) out.push(['обрезано', name(el), 'по высоте на ' + dy + (hidy ? ' (срезано)' : ' (вылезает из блока)')]);
      if ((el.tagName === 'INPUT' || el.tagName === 'SELECT') && dx > 1) out.push(['обрезано', name(el), 'в поле по ширине на ' + dx]);
    }
  }
  // Нажимаемые друг на друге.
  const list = [...root.querySelectorAll(press)].filter(el => shown(el) && getComputedStyle(el).pointerEvents !== 'none').map(el => ({ el, b: el.getBoundingClientRect() }))
    .filter(({ b }) => b.width > 2 && b.height > 2 && b.right > 0 && b.left < wide && b.bottom > 0 && b.top < high);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], c = list[j];
    if (a.el.contains(c.el) || c.el.contains(a.el)) continue;
    if (a.el.closest('label') && a.el.closest('label') === c.el.closest('label')) continue;
    const left = Math.max(a.b.left, c.b.left, 0), right = Math.min(a.b.right, c.b.right, wide), top = Math.max(a.b.top, c.b.top, 0), bottom = Math.min(a.b.bottom, c.b.bottom, high);
    if (right - left <= 2 || bottom - top <= 2) continue;
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    const upper = hit && (a.el.contains(hit) ? a : c.el.contains(hit) ? c : null);
    if (!upper) continue;
    const lower = upper === a ? c : a;
    const under = scroller(lower.el, 'y') || (pageScrolls && !pinned(lower.el));
    out.push(['перекрытие', name(upper.el) + ' поверх ' + name(lower.el), Math.round(right - left) + '×' + Math.round(bottom - top) + (pinned(upper.el) && under ? ' (нижний прокручивается под закреплённым)' : '')]);
  }
  return out;
})()`;

/** Альбом одного экрана: снимки JPEG до 500 КБ и строки замеров в замеры.tsv. */
export function shelf(screen: string) {
  const folder = resolve(import.meta.dirname, '../../../run/shots/m5', process.env.LOOK_ALBUM ?? 'было', screen), table = join(folder, 'замеры.tsv');
  const real = !!process.env.DND_FIGHT || screen === 'лист';
  if (real) mkdirSync(folder, { recursive: true });
  return {
    folder,
    async snap(page: Page, state: string, size?: Size, image = true) {
      if (!real) return;
      if (size) await page.setViewportSize({ width: size[0], height: size[1] });
      await page.waitForFunction(`!document.querySelector('[data-gliding]') && [...document.images].every(i => i.complete)`, undefined, { timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(300);
      const { width, height } = page.viewportSize()!, at = `${width}x${height}`, shot = image ? await page.screenshot({ animations: 'disabled' }) : null;
      let file = Buffer.alloc(0);
      for (const quality of shot ? [82, 70, 58, 46, 36] : []) { file = await sharp(shot!).jpeg({ quality }).toBuffer(); if (file.length <= 500_000) break; }
      if (shot) writeFileSync(join(folder, `${state} · ${at}.jpg`), file);
      const found = await page.evaluate<[string, string, string][]>(measure);
      const rows = [...new Set((found.length ? found : [['чисто', '', '']]).map(([kind, what, by]) => [state, at, kind, what, by].join('\t')))];
      appendFileSync(table, rows.join('\n') + '\n');
    },
    /** Состояние не вышло: текст ошибки дословно. */
    failed(state: string, size: string, error: unknown) {
      const text = (error as Error).message.replace(/\u001b\[[0-9;]*m/g, '').split('\n').slice(0, 6).join(' | ');
      console.log(`!! ${state} · ${size}: ${text}`);
      if (real) appendFileSync(join(folder, 'не-вышло.tsv'), [state, size, text].join('\t') + '\n');
    },
  };
}
