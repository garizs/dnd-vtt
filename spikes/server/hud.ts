import type { Page } from 'playwright';

/** Drive the same touch controls a connected hero sees. No DOM or state shortcuts. */
export async function hud(page: Page, panel: 'turn' | 'attacks' | 'items' | 'abilities' | 'hp' | 'more' | 'spells' | 'reactions' | 'map' | 'sheet') {
  if (await page.locator('.combat-battle[data-panel=' + panel + ']').count()) return;
  const close = page.getByTestId('hud-close');
  if (await close.isVisible()) await close.tap();
  if (panel !== 'map') await page.getByTestId('hud-' + panel).tap();
}
