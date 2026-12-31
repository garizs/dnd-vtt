// Paint the camp of a rest again and save it as the four pictures of the table.
//
//   node tools/camp/bake.mjs            needs the browser of spikes, or CHROMIUM_PATH with another one
//
// The same code gives the same pictures. The place of the fire is written in packages/web/src/table/Camp.tsx.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..'), { chromium } = createRequire(join(root, 'spikes/package.json'))('playwright');
const sharp = createRequire(join(root, 'packages/server/package.json'))('sharp');
const sizes = { wide: [1920, 1080, 4 / 3], tall: [540, 1170, 2] };

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {});
try {
  for (const rest of ['long', 'short']) for (const [frame, [width, height, deviceScaleFactor]] of Object.entries(sizes)) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
    await page.setContent('<style>body { margin: 0 } svg { display: block; width: 100vw; height: 100vh }</style>');
    await page.addScriptTag({ content: readFileSync(join(import.meta.dirname, 'paint.js'), 'utf8') });
    await page.evaluate(([rest, frame]) => { document.body.innerHTML = window.camp.still(rest, frame); }, [rest, frame]);
    const file = join(root, `packages/web/src/table/camp-${rest}-${frame}.webp`);
    const { size } = await sharp(await page.screenshot({ timeout: 120_000 })).webp({ quality: 84, effort: 6, smartSubsample: true }).toFile(file);
    console.log(`${rest} ${frame}: ${width * deviceScaleFactor}x${height * deviceScaleFactor}, ${Math.round(size / 1024)} KB`);
    await page.close();
  }
} finally { await browser.close(); }
