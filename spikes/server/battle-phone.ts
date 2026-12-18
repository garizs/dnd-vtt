import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';

/** A live table must never be embedded between the sheet's two navigation bars. */
export async function assertBattleMap(page: Page) {
  const map = page.getByTestId('table-map');
  await page.getByTestId('hud-turn').waitFor();
  await map.locator('.scroller').waitFor();
  assert.equal(await map.getAttribute('data-hud'), 'true');
  assert.equal(await page.locator('.combat-flow, .react-plate').count(), 0);
  assert.equal(await page.locator('.bottomnav').isVisible(), false);
  assert.equal(await page.locator('.topbar').isVisible(), false);
  const viewport = page.viewportSize()!;
  assert(viewport.width > viewport.height);
  assert.deepEqual(await map.locator('.scroller').boundingBox(), { x: 0, y: 0, ...viewport });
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
