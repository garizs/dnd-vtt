// node packages/web/sheet/player-signals-e2e.mjs [webkit]
// An in-memory component fixture. No game server, real lock, audio or vibration.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build } from 'vite';
import { find, shows } from '../../../spikes/server/find.ts';
import { testId } from '../../shared/src/table/test-ids.ts';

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
  // Behind the curtain the table tells the phone nothing about the fight.
  const call = turn === 'call', fight = turn && !call && !paused;
  const view = turn === 'leave' ? undefined : { self: 'me', tokens, turn: fight ? turn : null, paused,
    initiative: fight && { order: tokens.map(t => t.id), round, revision: ++revision }, initiativeCall: call ? {} : undefined };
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
const browser = await playwright[engine].launch({ headless: true, executablePath: engine === 'chromium' ? process.env.CHROMIUM_PATH : undefined });
try {
  const issues = [];
  async function phone() {
    const page = await browser.newPage({ viewport: { width: 800, height: 360 }, hasTouch: true });
    page.setDefaultTimeout(4000);
    page.on('pageerror', e => issues.push(e.message));
    await page.route('**/*', route => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta name="viewport" content="width=device-width"><style>' + css
        + '</style><main></main><script type="module">' + js + '</script>',
    }));
    return page;
  }
  const page = await phone();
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
  const ui = name => page.getByTestId(testId('player-' + name));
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
  await page.getByRole('button', { name: 'Действие' }).tap();
  await ui('next').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.actions), 1);
  assert.deepEqual(await counts(), [0, 0]);
  await draw('me');
  await ui('now').tap();
  assert.deepEqual(await counts(), [1, 2]);
  await draw('me', 1, 'offline'); // A phone gone dark in a fight would not come back by itself.
  await find(page, 'player-link', { status: 'offline' }).waitFor();
  await locks(1);
  await draw(null, 1, 'offline');
  await locks(0);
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

  // A plain address: there is no lock of the browser, a silent video stands in for it.
  const plain = await phone();
  await plain.clock.install();
  await plain.addInitScript(() => {
    window.actions = 0;
    window.hide = hidden => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    Object.defineProperty(navigator, 'wakeLock', { value: undefined });
    const running = new WeakSet(), media = HTMLMediaElement.prototype;
    Object.defineProperty(media, 'paused', { get() { return !running.has(this); } });
    media.play = async function () {
      if (window.refuse || !navigator.userActivation?.hasBeenActive) throw new DOMException('', 'NotAllowedError');
      running.add(this);
      this.dispatchEvent(new Event('playing'));
    };
    media.pause = function () { if (running.delete(this)) this.dispatchEvent(new Event('pause')); };
  });
  const enter = async () => {
    await plain.goto('http://fixture.invalid/');
    await plain.evaluate(() => { document.querySelector('details').open = true; });
  };
  const drawn = (...args) => plain.evaluate(args => window.draw(...args), args);
  const held = on => plain.waitForFunction(on => document.querySelector('video').paused !== on, on);
  const word = plain.locator('[data-part="screen-word"]'), button = plain.getByRole('button', { name: 'Действие' });
  const says = text => shows(plain, 'player-screen', text).waitFor();
  const leave = () => plain.evaluate(() => window.hide(true)), back = () => plain.evaluate(() => window.hide(false));
  await enter();
  await says('Экран удержится после первого касания.');
  assert.equal(await plain.getByTestId(testId('player-option-wake')).isEnabled(), true);
  await held(false);
  await button.tap();
  await held(true);
  await says('Экран включён, пока идёт бой.');
  await plain.evaluate(() => document.querySelector('video').pause()); // An incoming call does this.
  await says('Экран удержится после первого касания.');
  await button.tap();
  await held(true);
  await drawn('me', 1, 'offline');
  await held(true);
  await leave();
  await held(false);
  await back();
  await held(true);
  assert.equal(await word.count(), 0); // The player has just touched the phone, so it was the player who left.
  await drawn(null);
  await held(false);
  await says('Экран удержится в бою, после первого касания.');
  await drawn('call'); // The initiative is being collected and the fight has no order yet.
  await held(true);
  await drawn('other');
  await held(true);
  await plain.clock.fastForward(16_000);
  await leave();
  await back();
  await word.waitFor();
  await button.tap();
  assert.equal(await plain.evaluate(() => window.actions), 3);
  await word.getByRole('button').tap();
  await word.waitFor({ state: 'detached' });
  await plain.clock.fastForward(16_000);
  await leave();
  await back();
  await held(true);
  assert.equal(await word.count(), 0); // Once for this phone.
  await plain.evaluate(() => localStorage.clear());
  await enter();
  await plain.evaluate(() => { window.refuse = true; });
  await button.tap();
  await word.waitFor();
  await held(false);
  assert.deepEqual(issues, []);
  console.log('OK', engine, 'turn alerts, skipped participant, optional sound, no vibration fallback, reconnect, background, rejected and late locks, silent video at a plain address, one honest word');
} finally {
  await browser.close();
}
