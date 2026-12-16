// node packages/web/sheet/player-signals-e2e.mjs [webkit]
// An in-memory component fixture. No game server, real lock, audio or vibration.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build } from 'vite';

const root = resolve(import.meta.dirname, '..');
const engine = process.argv[2] || 'chromium';
const playwright = createRequire(resolve(root, '../../spikes/package.json'))('playwright');
const entry = resolve(root, 'signal-fixture.jsx');
const source = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { PlayerSignals, SignalSettings } from './src/table/PlayerSignals.tsx';
const root = createRoot(document.querySelector('main'));
const tokens = ['other', 'down', 'me', 'last'].map(id => ({ id, defeated: id === 'down' }));
let revision = 0;
window.draw = (turn, round = 1, status = 'ready', paused = false) => {
  const initiative = turn && { order: tokens.map(t => t.id), round, revision: ++revision };
  const view = turn === 'leave' ? undefined : { self: 'me', tokens, turn, initiative, paused };
  root.render(<PlayerSignals view={view} status={status}>
    <button onClick={() => window.actions++}>Действие</button>
    <SignalSettings />
  </PlayerSignals>);
};
window.draw('me');`;
const [{ output }] = await build({
  root, configFile: false, publicDir: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'fixture', resolveId: id => id === entry ? id : null, load: id => id === entry ? source : null }],
  build: { write: false, lib: { entry, formats: ['es'], fileName: 'signals' } },
});
const js = output.find(item => item.type === 'chunk').code;
const css = output.find(item => item.fileName.endsWith('.css')).source;
const browser = await playwright[engine].launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, hasTouch: true });
  page.setDefaultTimeout(4000);
  const issues = [];
  page.on('pageerror', e => issues.push(e.message));
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta name="viewport" content="width=device-width"><style>' + css
      + '</style><main></main><script type="module">' + js + '</script>',
  }));
  await page.addInitScript(() => {
    window.actions = window.locks = window.vibrations = window.notes = 0;
    window.hide = hidden => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    Object.defineProperty(navigator, 'wakeLock', { value: { async request(type) {
      if (type !== 'screen' || window.refuse) throw Error('Unavailable');
      if (window.delay) await new Promise(resolve => { window.grant = resolve; });
      window.locks++;
      const lock = new EventTarget();
      lock.release = async () => {
        if (!lock.released) window.locks--;
        lock.released = true;
        lock.dispatchEvent(new Event('release'));
      };
      return lock;
    } } });
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => { window.vibrations++; } });
    window.AudioContext = class {
      state = 'running';
      currentTime = 0;
      createOscillator() { return { frequency: {}, connect: t => t, start() { window.notes++; }, stop() {} }; }
      createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
      async close() {}
    };
  });
  await page.goto('https://fixture.invalid/');
  const draw = (...args) => page.evaluate(args => window.draw(...args), args);
  const ui = name => page.getByTestId('player-' + name);
  const locks = count => page.waitForFunction(n => window.locks === n, count);
  const counts = () => page.evaluate(() => [window.vibrations, window.notes]);
  await locks(1);
  assert.equal(await ui('now').count(), 0);
  await draw(null);
  await ui('signals').locator('summary').tap();
  await ui('option-alerts').check();
  await ui('option-tone').check();
  await draw('other');
  await ui('next').waitFor(); // A defeated participant in between is skipped.
  await page.getByText('Действие').tap();
  await ui('next').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.actions), 1);
  assert.deepEqual(await counts(), [0, 0]);
  await draw('me');
  await ui('now').tap();
  assert.deepEqual(await counts(), [1, 2]);
  await draw('me', 1, 'offline');
  await locks(0);
  assert.equal(await ui('link').getAttribute('data-status'), 'offline');
  await draw('me');
  await locks(1);
  await draw('me');
  await page.evaluate(() => window.hide(true));
  await locks(0);
  await draw('me', 2);
  await page.evaluate(() => {
    delete navigator.vibrate;
    window.hide(false);
  });
  await locks(1);
  await ui('now').tap();
  assert.deepEqual(await counts(), [1, 4]);
  await draw('me', 2, 'ready', true);
  await locks(0);
  await page.evaluate(() => { window.refuse = true; });
  await draw('me', 3);
  await ui('now').waitFor();
  await page.keyboard.press('Escape');
  await ui('now').waitFor({ state: 'detached' });
  await locks(0);
  await page.evaluate(() => { window.refuse = false; window.delay = true; });
  await ui('option-wake').uncheck();
  await ui('option-wake').check();
  await page.waitForFunction(() => !!window.grant);
  await draw('leave');
  await ui('link').waitFor({ state: 'detached' });
  await page.evaluate(() => window.grant());
  await locks(0);
  assert.deepEqual(issues, []);
  console.log('OK', engine, 'turn alerts, skipped participant, optional sound, no vibration fallback, reconnect, background, rejected and late locks');
} finally {
  await browser.close();
}
