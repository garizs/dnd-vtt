import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import { battle } from './hud.ts';
import { battleList, sheetHeader, sheetTabs } from './sheet-page.ts';

/** The table has the whole screen of a phone lying on its side, without the bars of the sheet. */
export async function assertBattleMap(page: Page) {
  const map = battle(page);
  await map.waitFor();
  assert.equal(await battleList(page).count(), 0);
  assert.equal(await sheetTabs(page).isVisible(), false);
  assert.equal(await sheetHeader(page).isVisible(), false);
  const viewport = page.viewportSize()!;
  assert(viewport.width > viewport.height);
  assert.deepEqual(await map.boundingBox(), { x: 0, y: 0, ...viewport });
}

/** Admission can use portrait. Switch before initiative and keep combat in landscape. */
export async function battlePhone(page: Page, size?: { width: number; height: number }) {
  const current = page.viewportSize();
  assert(current, 'A phone profile needs an explicit viewport');
  const { width, height } = size ?? {
    width: Math.max(current.width, current.height),
    height: Math.min(current.width, current.height),
  };
  assert(width > height, 'Combat requires a landscape phone');
  if (width !== current.width || height !== current.height) await page.setViewportSize({ width, height });
  await page.waitForFunction('matchMedia("(orientation: landscape)").matches');
}

/** Every button of the map is whole, on the screen, uncovered and as large as a finger. The figures of the field are not buttons of the panel. */
export async function assertControls(page: Page, label: string) {
  await page.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))');
  const buttons = battle(page).locator('button:visible:not([data-token] button)');
  assert(await buttons.count() > 2, label + ': на карте нет кнопок');
  const bad = await buttons.evaluateAll(buttons => buttons.flatMap(el => {
    // A long queue scrolls: a seat that has gone under its edge is not covered, a finger brings it back.
    const box = el.getBoundingClientRect(), row = el.closest('[data-part=queue] ol')?.getBoundingClientRect(), middle = box.left + box.width / 2;
    if (row && (middle < row.left || middle > row.right)) return [];
    const root = el.getRootNode() as typeof el.ownerDocument, win = el.ownerDocument.defaultView!;
    const over = root.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    // The finger may land beside a small drawing: the area around it, drawn by ::before, belongs to the same button.
    const around = win.getComputedStyle(el, '::before'), grown = (...sides: string[]) => around.content !== 'none' && around.position === 'absolute' ? sides.reduce((sum, side) => sum - (parseFloat(side) || 0), 0) : 0;
    const width = box.width + grown(around.left, around.right), height = box.height + grown(around.top, around.bottom);
    const wrong = [width < 43.5 || height < 43.5 ? 'мала ' + Math.round(width) + 'x' + Math.round(height) : '',
      box.left < -1 || box.top < -1 || box.right > win.innerWidth + 1 || box.bottom > win.innerHeight + 1 ? 'за краем' : '',
      over && !el.contains(over) ? 'накрыта ' + over.tagName + '.' + over.getAttribute('class') : ''].filter(Boolean);
    return wrong.length ? [(el.getAttribute('aria-label') ?? el.textContent) + ': ' + wrong.join(', ')] : [];
  }));
  assert.deepEqual(bad, [], label);
}
