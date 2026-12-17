// Exercise the packaged guide as a user can open it from disk, fully offline.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = createRequire(new URL('../../spikes/package.json', import.meta.url))('playwright');
const root = resolve(process.argv[2]);
const url = pathToFileURL(resolve(root, 'Показ.html'));
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => failures.push(error.message));
  page.on('request', req => {
    if (/^https?:/.test(req.url())) failures.push('Запрос во внешнюю сеть');
  });
  await page.context().setOffline(true);
  await page.goto(url.href);
  await page.locator('#how').click();
  await page.locator('#help[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#watch').click();
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.25);
  const video = await page.locator('#rolls').evaluate(el => ({
    speed: el.playbackRate, duration: el.duration, size: [el.videoWidth, el.videoHeight],
  }));
  assert.equal(video.speed, 1);
  assert.deepEqual(video.size, [1366, 768]);
  const blob = await page.evaluate(() => document.querySelector('video').src.split(',')[1]);
  const sha = buffer => createHash('sha256').update(buffer).digest('hex');
  assert.equal(sha(Buffer.from(blob, 'base64')), sha(readFileSync(resolve(root, 'Бой на ТВ.mp4'))));
  await page.locator('#stop').click();
  await page.waitForFunction(() => document.querySelector('video').paused);
  const results = [];
  for (const [width, height] of [[1366, 768], [390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    const chapters = page.locator('#timeline button');
    assert.equal(await chapters.count(), 13);
    let views = 0;
    for (const chapter of await chapters.all()) {
      await chapter.click();
      const chapterName = await chapter.innerText();
      const doors = await page.locator('#door:visible button').all();
      if (chapterName.includes('Видимость')) assert.equal(doors.length, 4);
      for (const door of doors.length ? doors : [null]) {
        if (door) await door.click();
        for (const tab of await page.locator('#tabs button').all()) {
          await tab.click();
          const image = await page.locator('#shot').evaluate(async el => {
            await el.decode();
            return { w: el.naturalWidth, h: el.naturalHeight, text: el.alt,
              overflow: document.documentElement.scrollWidth - innerWidth };
          });
          assert(image.w > 0 && image.h > 0 && image.text && image.overflow <= 1, JSON.stringify(image));
          views++;
        }
      }
    }
    await page.locator('#expand').click();
    await page.locator('#native').click();
    await page.locator('#close').click();
    await page.locator('#next').click();
    await page.locator('#watch').waitFor();
    assert(views >= 60);
    results.push({ width, height, chapters: 13, views });
  }
  assert.deepEqual(failures, []);
  console.log(JSON.stringify({ results, video, failures }));
} finally {
  await browser.close();
}
