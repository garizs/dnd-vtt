import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';

/** Check actual cross-origin iframe requests without relying on YouTube or counting video views. */
export async function rehearseLocations(gm: Page, tv: Page, players: Page[], capture: (page: Page, name: string) => Promise<void>) {
  const requests: { url: string; referer?: string; gm: boolean }[] = [];
  for (const page of [gm, tv, ...players]) {
    await page.route('https://www.youtube.com/**', route => {
      const req = route.request();
      requests.push({ url: req.url(), referer: req.headers()['referer'], gm: page === gm });
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<body style="background:#111;color:#aaa;font:16px system-ui"><p>Тест встраивания YouTube</p></body>' });
    });
  }
  const library = gm.getByTestId('locations-open');
  const save = gm.getByTestId('location-save');
  const input = gm.getByTestId('location-music-input');
  const row = (name: string) => gm.getByTestId('location-row').filter({ hasText: name });
  const select = (name: string) => row(name).getByTestId('location-row-show').click();
  const first = 'Каменная переправа';
  const second = 'Таверна у моста';
  const third = 'Зимний лес';
  const track = 'M7lc1UVf-VE';
  const music = gm.locator('.soundtrack iframe');
  const player = players[0]!;
  const map = await gm.locator('.board canvas').evaluate(el => {
    if (!('toDataURL' in el) || typeof el.toDataURL !== 'function') throw Error('Map missing');
    return el.toDataURL('image/jpeg');
  });
  async function make(name: string, video: string) {
    await library.click();
    await gm.getByTestId('location-new').click();
    await gm.getByTestId('location-name-input').fill(name);
    await input.fill('https://youtube.com.example.org/watch?v=' + video);
    assert(await save.isDisabled());
    await input.fill('https://youtu.be/' + video + '?t=1m2s&si=discard');
    if (name === second) {
      await gm.getByTestId('location-map-file').setInputFiles({
        name: 'map.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(map.split(',')[1], 'base64'),
      });
      await gm.getByTestId('location-map-image').waitFor();
      await capture(gm, 'location-create');
    }
    await save.click();
    await gm.getByTestId('location-name').filter({ hasText: name }).waitFor();
  }
  await gm.bringToFront();
  await make(second, track);
  await gm.locator('.board > img').waitFor();
  await make(third, 'abcdefghijk');
  await library.click();
  await row(second).getByTestId('location-prepare').click();
  await gm.getByTestId('location-map-image').waitFor();
  // A pending edit should never send the previous link to the player.
  await input.fill('https://youtu.be/' + track + '?t=30s');
  assert(await row(second).getByTestId('location-row-show').isDisabled());
  gm.once('dialog', dialog => dialog.dismiss());
  await gm.keyboard.press('Escape');
  await gm.getByTestId('locations-dialog').waitFor();
  await input.fill('https://youtu.be/' + track + '?t=62s');
  await capture(gm, 'locations');
  assert.equal(requests.length, 0);
  await tv.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  assert.equal(await tv.getByText(second).count(), 0);
  await player.locator('footer').getByText(first, { exact: false }).waitFor();
  await select(second);
  await tv.locator('.board > img').waitFor();
  await player.locator('footer').getByText(second, { exact: false }).waitFor();
  await gm.frameLocator('.soundtrack iframe').getByText('Тест встраивания YouTube').waitFor();
  const box = await music.boundingBox();
  assert(box && box.width >= 200 && box.height >= 200 && box.y + box.height <= gm.viewportSize()!.height);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.referer, new URL(gm.url()).origin + '/');
  const url = new URL(requests[0]!.url);
  assert.equal(url.pathname, '/embed/' + track);
  assert.equal(url.searchParams.get('autoplay'), '1');
  assert.equal(url.searchParams.get('playlist'), track);
  assert.equal(url.searchParams.get('start'), '62');
  assert.equal(url.searchParams.has('si'), false);
  await capture(gm, 'location-music');
  // A turn or a new scene staged behind the curtain must not reset the current video.
  await gm.getByText('Начать бой', { exact: true }).click();
  await tv.locator('.banner').waitFor();
  await gm.getByTestId('broadcast-curtain').click();
  await tv.getByTestId('intermission').waitFor();
  await library.click();
  await select(third);
  await gm.getByTestId('location-name').filter({ hasText: third }).waitFor();
  assert.equal(requests.length, 1);
  assert.equal(await music.getAttribute('src'), url.href);
  await gm.getByTestId('broadcast-curtain').click();
  await player.locator('footer').getByText(third, { exact: false }).waitFor();
  await gm.frameLocator('.soundtrack iframe[src*="abcdefghijk"]').getByText('Тест встраивания YouTube').waitFor();
  assert.equal(requests.length, 2);
  await gm.getByTitle('Остановить музыку').click();
  await music.waitFor({ state: 'detached' });
  await gm.getByText('Включить музыку').click();
  await gm.frameLocator('.soundtrack iframe').getByText('Тест встраивания YouTube').waitFor();
  await gm.getByTestId('location-music').click();
  await gm.getByTestId('location-music-clear').click();
  await save.click();
  await music.waitFor({ state: 'detached' });
  await library.click();
  await select(first);
  await tv.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  await player.locator('footer').getByText(first, { exact: false }).waitFor();
  assert.equal(requests.length, 3);
  assert(requests.every(request => request.gm));
  for (const page of [tv, ...players]) assert.equal(await page.locator('iframe').count(), 0);
}
