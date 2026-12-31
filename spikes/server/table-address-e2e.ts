import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import QRCode from 'qrcode';
import { build, normalizePath } from 'vite';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { shows } from './find.ts';

// Keep this test independent of the real camera, network and the shared dist-web.
const root = resolve(import.meta.dirname, '../../packages/web');
const entry = normalizePath(resolve(root, 'sheet/qr-test.tsx'));
const result = await build({
  root, configFile: false, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'qr-fixture',
    resolveId: id => normalizePath(id) === entry ? entry : undefined,
    load: id => id === entry ? `
      import { createRoot } from 'react-dom/client';
      import { useLayoutEffect, useRef, useState } from 'react';
      import { TableAddress } from './TableAddress.tsx';
      import './session.css';
      function Join() {
        const [address, setAddress] = useState('');
        const [code, setCode] = useState('');
        const [disabled, setDisabled] = useState(false);
        const dialog = useRef(null);
        useLayoutEffect(() => {
          const box = dialog.current;
          box.showModal();
          return () => box.close();
        }, []);
        window.disable = setDisabled;
        return <dialog className="sheet-session-dialog" data-testid="${testId('sheet-session')}" ref={dialog}>
          <div className="session-heading"><h2>Подключиться к столу</h2></div>
          <div className="session-card">
            <TableAddress {...{ address, setAddress, setCode, disabled }} />
            <output data-testid="${testId('sheet-code')}">{code}</output>
          </div>
        </dialog>;
      }
      const root = createRoot(document.getElementById('root'));
      window.leave = () => root.unmount();
      root.render(<Join />);
    ` : undefined,
  }],
  build: { write: false, lib: { entry, formats: ['es'], fileName: 'qr' } },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap(r => 'output' in r ? r.output : []);
const script = outputs.find(o => o.type === 'chunk');
const styles = outputs.find(o => o.type === 'asset' && o.fileName.endsWith('.css'));
assert(script?.type === 'chunk' && styles?.type === 'asset');
const origin = 'http://192.168.1.20:8123';
const qr = await QRCode.toDataURL(origin + '/j/0073', { width: 320 });
const engine = process.argv.includes('--webkit') ? webkit : chromium;
const browser = await engine.launch({ executablePath: engine === chromium ? process.env.CHROMIUM_PATH : undefined });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(5000);
  const issues: string[] = [];
  page.on('pageerror', err => issues.push(err.message));
  await page.route('**/*', route => {
    if (route.request().url() !== 'https://sheet.example/') {
      issues.push('Unexpected network access');
      return route.abort();
    }
    return route.fulfill({ contentType: 'text/html; charset=UTF-8', body: `
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>* { box-sizing: border-box; } input { width:100%; } ${styles.source}</style>
      <div id="root"></div><script type="module">${script.code}</script>` });
  });
  await page.addInitScript(`
    window.calls = 0;
    window.tracks = [];
    window.BarcodeDetector = undefined;
    window.mock = 'denied';
    window.ready = () => tracks.at(-1)?.readyState === 'live';
    // Windows Playwright WebKit lacks canvas.captureStream. Substitute only
    // the media transport there, still reading the real image pixels via jsQR.
    if (!HTMLCanvasElement.prototype.captureStream) {
      HTMLCanvasElement.prototype.captureStream = function () {
        const track = Object.assign(new EventTarget(), {
          readyState: 'live', stop() { this.readyState = 'ended'; }
        });
        return { frame: this, getTracks: () => [track], getVideoTracks: () => [track] };
      };
      Object.defineProperties(HTMLVideoElement.prototype, {
        srcObject: { writable: true }, readyState: { value: 4 },
        videoWidth: { value: 320 }, videoHeight: { value: 320 },
        pause: { value: () => {} }, play: { value: async () => {} }
      });
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
        draw.call(this, source instanceof HTMLVideoElement ? source.srcObject.frame : source, ...args);
      };
    }
    Object.defineProperty(navigator, 'mediaDevices', {value: { getUserMedia: async constraints => {
      calls++;
      if (constraints.audio !== false) throw Error('Audio requested');
      if (mock === 'denied') throw new DOMException('', 'NotAllowedError');
      const frame = document.createElement('canvas');
      frame.width = frame.height = 320;
      const stream = frame.captureStream(10);
      tracks.push(...stream.getTracks());
      const ctx = frame.getContext('2d');
      if (mock === 'pixel') {
        const picture = new Image();
        picture.src = '${qr}';
        await picture.decode();
        ctx.drawImage(picture, 0, 0);
      } else ctx.fillRect(0, 0, 320, 320);
      if (mock === 'pending') await new Promise(resolve => window.allow = resolve);
      return stream;
    } } });
  `);
  await page.goto('https://sheet.example/');
  assert.deepEqual(issues, []);
  const address = page.getByTestId(testId('sheet-address')), start = page.getByTestId(testId('sheet-scan'));
  const stop = page.getByTestId(testId('sheet-scan-stop')), code = page.getByTestId(testId('sheet-code'));
  const session = page.getByTestId(testId('sheet-session'));
  await start.waitFor();
  assert.equal(await page.evaluate('calls'), 0);
  await start.tap();
  await shows(page, 'sheet-address-hint', /Нет доступа к камере/).waitFor();
  await address.fill('10.0.0.1:8080/sheet/?code=0123');
  assert.equal(await address.inputValue(), 'http://10.0.0.1:8080');
  assert.equal(await code.innerText(), '0123');
  await page.evaluate('mock = "pixel"');
  await start.tap();
  await shows(page, 'sheet-code', '0073').waitFor();
  assert.equal(await address.inputValue(), origin);
  assert.equal(await page.evaluate('ready()'), false);
  await page.evaluate(`mock = 'blank'; window.BarcodeDetector = class {
    detect() { return [{ rawValue: 'https://untrusted.example/gm#private' }]; }
  }`);
  await start.tap();
  await shows(page, 'sheet-address-hint', /Нужен QR приглашения/).waitFor();
  assert.equal(await address.inputValue(), origin);
  assert.equal(await code.innerText(), '0073');
  await page.evaluate(`BarcodeDetector = class {
    detect() { return [{ rawValue: 'http://10.0.0.5:8091/j/4321' }]; }
  }`);
  await start.tap();
  await shows(page, 'sheet-code', '4321').waitFor();
  assert.equal(await address.inputValue(), 'http://10.0.0.5:8091');
  await page.evaluate(`mock = 'pixel'; BarcodeDetector = class {
    detect() { throw new DOMException('No QR support', 'NotSupportedError'); }
  }`);
  await start.tap();
  await shows(page, 'sheet-code', '0073').waitFor();
  assert.equal(await address.inputValue(), origin);
  await page.evaluate('BarcodeDetector = undefined; mock = "pending"');
  await start.tap();
  await page.waitForFunction('ready()');
  await stop.tap();
  await page.evaluate('allow(); mock = "blank"');
  await page.waitForFunction('!ready()');
  const leave = () => page.evaluate('leave()');
  for (const cancel of [
    () => page.keyboard.press('Control'), () => page.keyboard.press('Escape'),
    () => page.getByTestId(testId('sheet-scan-dialog')).evaluate(dialog => { Reflect.get(dialog, 'close').call(dialog); }),
    () => page.evaluate('document.dispatchEvent(new Event("visibilitychange"))'),
    () => page.evaluate('window.dispatchEvent(new Event("pagehide"))'),
    () => page.evaluate('disable(true)'), leave,
  ]) {
    await start.tap();
    await page.waitForFunction('ready()');
    const box = await stop.boundingBox();
    assert(box && box.y >= 0 && box.y + box.height <= 568 && box.height >= 48);
    await cancel();
    await page.waitForFunction('!ready()');
    if (cancel === leave) {
      await session.waitFor({ state: 'detached' });
      continue;
    }
    assert(await session.isVisible(), 'Closing the scanner dismissed the connection dialog');
    await page.evaluate('disable(false)');
  }
  assert.equal(await page.evaluate('tracks.every(track => track.readyState === "ended")'), true);
  assert.equal(page.url(), 'https://sheet.example/');
  assert.deepEqual(issues, []);
  console.log(engine.name(), '· Проверены QR из пикселей, встроенный сканер с подменой, ручной ввод и остановка камеры.');
} finally { await browser.close(); }
