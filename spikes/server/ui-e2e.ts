/** node spikes/server/ui-e2e.ts — one set of shared components on the page of the sheet, at the table
 * and in the TV frame. Element by element and pixel by pixel they are the same, without internet.
 * The page is packages/web/test/ui-probe.tsx, the styles of the sheet come from its real build. */
import { strict as assert } from 'node:assert';
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { chromium, type Frame, type Page } from 'playwright';
import sharp from 'sharp';
import { createServer } from 'vite';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { find } from './find.ts';
import { DATA, ensureDir } from './paths.ts';
import { sheetDrawings } from './sheet-page.ts';

const web = resolve(import.meta.dirname, '../../packages/web');
const assets = resolve(web, 'dist/sheet/assets');
if (!existsSync(assets)) {
  console.error('Нет собранного листа ' + assets + '. Сначала node tools/link.mjs');
  process.exit(1);
}
const files = new Set(readdirSync(assets));
const sheetStyles = [...files].filter(name => /^index-.*\.css$/.test(name));
assert.equal(sheetStyles.length, 1, 'Нужен один файл стилей листа: ' + sheetStyles.join(', '));
const types: Record<string, string> = { '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png' };

const script = '/test/ui-probe.tsx';
const tablePage = readFileSync(resolve(web, 'table.html'), 'utf8').replace('./src/main.tsx', script);
assert(tablePage.includes(script), 'В table.html нет ./src/main.tsx');
const sheetPage = `<!doctype html>
<html lang="ru" data-theme="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <link rel="icon" href="/icon-192.png" />
    <link rel="stylesheet" href="/sheet/assets/${sheetStyles[0]}" />
  </head>
  <body data-ui>
    <div id="root"></div>
    <script type="module" src="${script}"></script>
  </body>
</html>`;

const out = ensureDir(resolve(DATA, 'ui-e2e'));
const server = await createServer({
  root: web, configFile: false, logLevel: 'error', appType: 'mpa', cacheDir: resolve(out, 'vite'),
  // Dependencies are found before the first page. One found later would reload it halfway.
  optimizeDeps: { entries: ['table.html', script.slice(1)] },
  server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{
    name: 'ui-probe',
    configureServer(vite) {
      vite.middlewares.use('/sheet/assets', (request, response) => {
        const name = request.url!.split('?')[0]!.slice(1), type = types[extname(name)];
        response.statusCode = type && files.has(name) ? 200 : 404;
        if (response.statusCode === 404) { response.end(); return; }
        response.setHeader('Content-Type', type!);
        createReadStream(resolve(assets, name)).pipe(response);
      });
      vite.middlewares.use('/ui-probe', (request, response, next) => {
        const host = new URL(request.url!, 'http://probe').searchParams.get('host');
        vite.transformIndexHtml('/ui-probe', host === 'sheet' ? sheetPage : tablePage).then(html => {
          response.setHeader('Content-Type', 'text/html');
          response.end(html);
        }, next);
      });
    },
  }],
});
await server.listen();
const origin = new URL(server.resolvedUrls!.local[0]!).origin;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

type Host = 'sheet' | 'table' | 'tv';
type Measure = { path: string; tag: string; box: number[]; style: Record<string, string> };
type Screen = { host: Host; page: Page; frame: Frame };
const errors: string[] = [];

/** Fonts and drawings are in place, the layout is final. A die settles for a moment even without a throw. */
async function settled(frame: Frame) {
  await frame.evaluate('document.fonts.ready.then(() => undefined)');
  await frame.waitForFunction(`document.fonts.status === 'loaded' && Array.from(document.images).every(image => image.complete)
    && document.getAnimations().every(animation => animation.playState !== 'running')`);
}

async function open(host: Host, width: number, height: number): Promise<Screen> {
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(30_000);
  const report = (text: string) => errors.push(host + ' ' + width + ' · ' + text);
  page.on('pageerror', error => report(error.message));
  page.on('console', message => { if (message.type() === 'error') report(message.text()); });
  page.on('response', response => { if (response.status() >= 400) report(response.status() + ' ' + response.url()); });
  page.on('websocket', socket => { if (new URL(socket.url()).host !== new URL(origin).host) report('чужой адрес ' + socket.url()); });
  // The table works without internet: a request to any other address is an error and never leaves.
  await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => {
    report('чужой адрес ' + route.request().url());
    return route.abort();
  });
  await page.goto(origin + '/ui-probe?host=' + host);
  let frame = page.mainFrame();
  if (host === 'tv') {
    const screen = find(page, 'broadcast-preview-frame');
    frame = (await (await screen.elementHandle())!.contentFrame())!;
    await frame.getByTestId(testId('ui-probe')).waitFor();
    const box = (await screen.boundingBox())!;
    assert.deepEqual([box.width, box.height], [1920, 1080], 'Кадр ТВ показан не в своём размере');
  }
  await frame.getByTestId(testId('ui-probe')).waitFor();
  await settled(frame);
  return { host, page, frame };
}

async function check({ host, frame }: Screen, where: string) {
  for (const family of ['Inter', 'Lora']) {
    // check() is also true for a family that no style declares, so the loaded face is looked up as well.
    assert(await frame.evaluate(`document.fonts.check('16px ${family}', 'Огонь')
      && Array.from(document.fonts).some(font => font.family.replace(/"/g, '') === '${family}' && font.status === 'loaded')`),
    `${host}, ${where}: нет шрифта ${family}`);
  }
  const drawings = await sheetDrawings(frame);
  assert.deepEqual(drawings.filter(drawing => !drawing.shown).map(drawing => drawing.art), [], `${host}, ${where}: нет рисунка`);
  assert(drawings.length > 0, `${host}, ${where}: рисунков нет совсем`);
}

/** A frame has no window.uiProbe of its own: the page that owns it measures the document inside. */
const measure = ({ page }: Screen) => page.evaluate('window.uiProbe()') as Promise<Measure[]>;

function same(expected: Measure[], actual: Measure[], names: [Host, Host], where: string) {
  const found: string[] = [];
  const differ = (path: string, property: string, a: unknown, b: unknown) => {
    if (String(a) !== String(b)) found.push(`${path} · ${property} · ${names[0]}: ${a} · ${names[1]}: ${b}`);
  };
  differ('всего', 'элементов', expected.length, actual.length);
  for (const [i, a] of expected.entries()) {
    const b = actual[i];
    // After the first missing element every next pair would be a false difference.
    if (a.path !== b?.path) { differ(a.path, 'элемент', a.path, b?.path); break; }
    differ(a.path, 'рамка', a.box.join(' '), b.box.join(' '));
    for (const name of Object.keys(a.style)) differ(a.path, name, a.style[name], b.style[name]);
  }
  assert(!found.length, `${where}: различий ${found.length}\n${found.slice(0, 20).join('\n')}`);
}

/** No more than one point in a thousand may differ, by more than 12 in the sum of its channels. */
async function samePicture(before: Buffer, after: Buffer, where: string) {
  const [a, b] = await Promise.all([before, after].map(file => sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  assert.deepEqual([b!.info.width, b!.info.height], [a!.info.width, a!.info.height], where + ': размер снимка');
  const x: number[] = [], y: number[] = [];
  for (let i = 0; i < a!.data.length; i += 3) {
    let sum = 0;
    for (let channel = i; channel < i + 3; channel++) sum += Math.abs(a!.data[channel]! - b!.data[channel]!);
    if (sum <= 12) continue;
    x.push(i / 3 % a!.info.width);
    y.push(Math.floor(i / 3 / a!.info.width));
  }
  const total = a!.info.width * a!.info.height;
  const range = (list: number[]) => list.reduce((m, v) => Math.min(m, v), Infinity) + '–' + list.reduce((m, v) => Math.max(m, v), 0);
  assert(x.length <= total / 1000, `${where}: отличается ${x.length} точек из ${total}, x ${range(x)}, y ${range(y)}. Снимки в ${out}`);
  return x.length;
}

const shoot = ({ host, page, frame }: Screen, name: string) =>
  (name === 'card' ? frame.locator('dialog[data-ui]') : frame.getByTestId(testId('ui-probe')))
    .screenshot({ animations: 'disabled', path: resolve(out, `${name}-${host}-${page.viewportSize()!.width}.png`) });

const lines: string[] = [];
try {
  for (const [width, height] of [[1920, 1080], [414, 896], [360, 740]] as const) {
    const sheet = await open('sheet', width, height);
    const others = [await open('table', width, height)];
    // Inside the frame there are always 1920 × 1080 points. The page around needs room for all of it.
    if (width === 1920) others.push(await open('tv', 2000, 1500));
    await check(sheet, 'набор');
    if (width === 1920) assert((await find(sheet.page, 'ui-probe').boundingBox())!.height <= height, 'Набор выше кадра ТВ, кадр его обрежет');
    const expected = await measure(sheet), picture = await shoot(sheet, 'set');
    for (const other of others) {
      const where = `${other.host}, ширина ${width}`;
      await check(other, 'набор');
      same(expected, await measure(other), ['sheet', other.host], where);
      const points = await samePicture(picture, await shoot(other, 'set'), where);
      lines.push(`${where}: элементов ${expected.length}, отличается точек ${points}`);
    }

    // The card leaves the set for the body of the page, so the frame has none.
    const cards = [];
    for (const screen of [sheet, others[0]!]) {
      await find(screen.page, 'ui-probe-open').click();
      await screen.page.locator('dialog[data-ui]').waitFor();
      await screen.page.mouse.move(0, 0);
      await settled(screen.frame);
      await check(screen, 'окно');
      cards.push({ measures: await measure(screen), picture: await shoot(screen, 'card') });
    }
    const [own, table] = cards, where = `окно, table, ширина ${width}`;
    assert(own!.measures.length > expected.length, 'Окно не измерено');
    same(own!.measures, table!.measures, ['sheet', 'table'], where);
    lines.push(`${where}: элементов ${own!.measures.length - expected.length}, отличается точек ${await samePicture(own!.picture, table!.picture, where)}`);

    const tv = others[1];
    if (tv) {
      const title = find(tv.frame, 'ui-probe').locator('h2');
      const colour = () => title.evaluate(node => node.ownerDocument.defaultView!.getComputedStyle(node).color);
      const becomes = async (wanted: string, what: string) => {
        for (const until = Date.now() + 5000; await colour() !== wanted;) assert(Date.now() < until, `Кадр ТВ ${what}: ${await colour()}, нужен ${wanted}`);
      };
      const before = await colour(), probe = 'rgb(1, 2, 3)';
      assert.notEqual(before, probe);
      const style = await tv.page.addStyleTag({ content: `[data-ui] h2 { color: ${probe} }` });
      await becomes(probe, 'не получил новый стиль страницы');
      await style.evaluate(node => node.parentNode!.removeChild(node));
      await becomes(before, 'не отпустил снятый стиль');
    }
    for (const { page } of [sheet, ...others]) await page.close();
  }
  assert.deepEqual(errors, [], 'Ошибки страниц');
  console.log(lines.join('\n'));
  console.log('OK · компоненты одинаковы в листе, за столом и в кадре ТВ, без интернета ·', out);
} finally {
  if (errors.length) console.error([...new Set(errors)].slice(0, 20).join('\n'));
  await browser.close();
  await server.close();
}
