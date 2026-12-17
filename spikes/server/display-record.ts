/** node spikes/server/display-record.ts --out <dir> [--web-dist <dir>]
 * Requires a built packages/web/dist, Chromium, Playwright ffmpeg and ffmpeg in PATH.
 * The only source for the movie is the live /display tab. No seeking, clock
 * overrides, image reconstruction, caption overlays or cuts. */
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium } from 'playwright';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { profile } from './display-fixture.ts';
import { recordingTable, supply } from './display-faces.ts';
import { args, DATA, ensureDir } from './paths.ts';

const options = args();
const out = ensureDir(resolve(String(options.out ?? resolve(DATA, 'display-record'))));
const dist = resolve(String(options['web-dist'] ?? resolve(import.meta.dirname, '../../packages/web/dist')));
const app = Fastify();
await app.register(fastifyStatic, { root: dist });
await app.register(websocket);
const registerTable = await recordingTable();
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const sockets = new Set<Awaited<ReturnType<typeof app.injectWS>>>();
const errors: Error[] = [];
const viewport = { width: 1366, height: 768 };
const tv: Response[] = [];
async function seat() {
  const socket = await app.injectWS('/api/table');
  sockets.add(socket);
  const messages: Response[] = [];
  let view: View;
  socket.on('message', data => {
    const message: Response = JSON.parse(String(data));
    messages.push(message);
    if (message.type === 'view') view = message.view;
  });
  return {
    messages,
    get view() { return view; },
    async send(cmd: Command) {
      const index = messages.length;
      socket.send(JSON.stringify(cmd));
      await new Promise(resolve => setImmediate(resolve));
      const reply = messages[index];
      assert(reply?.type === 'ack', cmd.type + ' · ' + (reply?.type === 'reject' ? reply.reason : 'no ack'));
    },
  };
}

function events(messages: Response[]) {
  return messages.flatMap(m => m.type === 'view' && m.view.outcome ? [m.view.outcome] : []);
}

type Tick = {
  start: number; kind: string; who: string; face?: number; sum?: number; verdict?: number;
  impact?: number; travel: number; end: number;
};

try {
  const gm = await seat();
  await gm.send({ type: 'login', key });
  const code = gm.view.invite!.slice(-4);
  async function join(hero: HeroProfile, color: typeof colors[number]) {
    const client = await seat();
    const emblem = hero.name === 'Мира' ? 'bard' : hero.name === 'Лада' ? 'cleric' : hero.name === 'Ивар' ? 'monk' : 'fighter';
    await client.send({ type: 'join', color, emblem, name: hero.name, speed: hero.speed, profile: hero, code });
    return client;
  }
  const mageProfile = profile('Мира', 2, 0);
  mageProfile.attacksPerAction = 3;
  const mage = await join(mageProfile, colors[0]);
  const first = await join(profile('Лада', 4, 0), colors[1]);
  const second = await join(profile('Ивар', -1, 2), colors[2]);
  const third = await join(profile('Лев', 3, 20), colors[3]);
  const id = mage.view.self!, a = first.view.self!, b = second.view.self!, c = third.view.self!;
  async function place(id: string, x: number, y: number) {
    const from = gm.view.tokens.find(t => t.id === id)!;
    if (from.x !== x || from.y !== y) await gm.send({ type: 'move', id, turn: null,
      relocate: true, from: { x: from.x, y: from.y }, at: { x, y } });
  }
  await place(id, 2, 4);
  await place(a, 7, 4);
  await place(b, 8, 4);
  await place(c, 9, 4);
  await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: true,
    at: { x: 8, y: 3 }, name: 'Тайный дозор', hp: 50 });
  const hidden = gm.view.tokens.find(t => t.name === 'Тайный дозор')!.id;
  await place(gm.view.tokens.find(t => t.name === 'Дозорный')!.id, 12, 3);
  await gm.send({ type: 'invite', open: false });
  await gm.send({ type: 'turn', id });
  const context = await browser.newContext({ viewport, reducedMotion: 'no-preference', recordVideo: { dir: out, size: viewport } });
  const t0 = Date.now();
  const page = await context.newPage();
  const movie = page.video()!;
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error));
  page.on('websocket', socket => {
    if (!socket.url().endsWith('/api/table')) return;
    socket.on('framereceived', ({ payload }) => {
      const message: Response = JSON.parse(payload.toString());
      if (message.type === 'reject') errors.push(Error(message.reason));
      tv.push(message);
    });
  });
  await page.goto(origin + '/display#' + gm.view.displayKey);
  await page.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  const groupedNames = await page.locator('.piece .tag').evaluateAll(nodes =>
    nodes.filter(n => ['Лада', 'Ивар', 'Лев'].includes(n.textContent!))
      .map(n => ({ text: n.textContent, width: n.clientWidth, required: n.scrollWidth,
        left: n.getBoundingClientRect().left, right: n.getBoundingClientRect().right })));
  for (const [i, name] of groupedNames.entries()) {
    if (i) assert(name.left - groupedNames[i - 1]!.right >= 2, JSON.stringify(groupedNames));
  }
  assert.equal(groupedNames.length, 3);
  assert(groupedNames.every(n => n.required <= n.width + 1), JSON.stringify(groupedNames));
  // Observe the rendered projection at browser refresh rate without pausing
  // the tab. Record first visible times, not insertion of hidden text nodes.
  const tracking = await page.locator('main.display').evaluateHandle((root, start) => {
    const doc = root.ownerDocument;
    const win = doc.defaultView!;
    const ticks: Tick[] = [];
    let previous = root.querySelector('.dice-display'), x = 0;
    function observe() {
      const ms = Date.now() - start;
      const banner = root.querySelector('.dice-display');
      if (banner) {
        const die = banner.querySelector('.tv-face');
        if (previous !== banner) {
          x = die?.getBoundingClientRect().x ?? 0;
          ticks.push({ start: ms, kind: banner.getAttribute('data-stage') ?? '', end: ms, travel: 0,
            who: banner.querySelector('.tv-combat-heading strong')!.textContent! });
        }
        const tick = ticks.at(-1)!;
        tick.end = ms;
        const shown = (selector: string) => {
          const element = root.querySelector(selector);
          if (!element) return false;
          const style = win.getComputedStyle(element);
          return style.visibility === 'visible' && Number(style.opacity) > .5;
        };
        if (die) tick.travel = Math.max(tick.travel, Math.round(Math.abs(die.getBoundingClientRect().x - x)));
        if (shown('.tv-face b, .tv-face s')) tick.face ??= ms;
        if (shown('.tv-sum .dice-value')) tick.sum ??= ms;
        if (shown('.tv-verdict')) tick.verdict ??= ms;
        if (shown('.tv-impact')) tick.impact ??= ms;
      }
      previous = banner;
      if (banner || ticks.at(-1)?.kind !== 'undone') win.requestAnimationFrame(observe);
    }
    win.requestAnimationFrame(observe);
    return ticks;
  }, t0);

  function base() {
    const { sheet, initiative, locationId, tokens } = mage.view;
    const token = tokens.find(t => t.id === id)!;
    return { id, operation: randomUUID(), context: locationId, revision: sheet!.revision,
      initiativeRevision: initiative?.revision ?? null, slotRevision: token.slots!.revision,
      actionRevision: token.actions?.revision ?? 0 };
  }
  function attack(target: string, mode: 'normal' | 'advantage' | 'disadvantage') {
    return mage.send({ ...base(), type: 'act', request: { kind: 'attack', attackId: 'bow' }, aim: { target, mode } });
  }
  const names = new Map(gm.view.tokens.map(t => [t.id, t.name]));
  const now = () => Date.now() - t0;
  const sent: { ms: number; event: CombatEvent }[] = [];
  function confirm() {
    supply();
    const event = gm.view.outcome!;
    assert(event && !event.private && !event.pending);
    sent.push({ ms: now(), event });
  }
  const stages: { ms: number; stage: string; title: string; who: string; total: string; changes: string[] }[] = [];
  async function observe(stage: string, title: string, subject: string, total?: number, changes?: string[]) {
    const panel = page.locator('.dice-display[data-stage="' + stage + '"]');
    const verdict = panel.locator('.tv-verdict');
    await verdict.filter({ hasText: title }).waitFor();
    const who = await panel.locator('.tv-combat-heading strong').innerText();
    assert.equal(who, 'Мира → ' + subject);
    assert.equal(await verdict.innerText(), title);
    const sum = panel.locator('.dice-value');
    if (total !== undefined) await sum.waitFor();
    const value = total === undefined ? '' : await sum.innerText();
    assert.equal(value, total?.toString() ?? '');
    if (changes) await page.getByTestId('tv-impact').nth(changes.length - 1).waitFor();
    const impact = await page.locator('.tv-impact').allTextContents();
    if (changes) for (const [index, change] of changes.entries()) {
      assert(impact[index]?.includes(change), JSON.stringify({ change, impact }));
    }
    console.log(now(),stage,title);
    stages.push({ ms: now(), stage, title, who, total: value, changes: impact });
  }

  await delay(1200);
  supply(8, 14, 5);
  await attack(a, 'advantage');
  confirm();
  // Send a private free roll and another attack while the first one is playing.
  await delay(450);
  const counts = () => [tv, first.messages, second.messages, third.messages].map(t => t.length);
  const before = counts();
  await mage.send({ type: 'roll', visibility: 'gm', roll: { kind: 'physical', total: 7821 } });
  await delay(150);
  assert.deepEqual(counts(), before);
  supply(5, 17);
  await attack(b, 'disadvantage');
  confirm();
  await observe('attack', 'Попадание', 'Лада', 20);
  await observe('damage', 'Урон', 'Лада', 9, ['−9']);
  await observe('attack', 'Промах', 'Ивар', 11);
  supply(20, 7, 5);
  await attack(a, 'normal');
  confirm();
  await observe('attack', 'Критическое попадание', 'Лада', 26);
  await observe('damage', 'Урон', 'Лада', 16, ['−16']);
  await delay(1800);
  supply(3);
  await mage.send({ ...base(), type: 'cast', label: 'Лечащее слово', targets: [a],
    request: { spellId: 'healing-word', classId: 'bard', resourceId: null, source: 'spellcasting:1', ritual: false },
    resolve: { mode: 'normal' } });
  confirm();
  await observe('healing', 'Лечение', 'Лада', 7, ['+7']);
  await page.locator('.dice-display').waitFor({ state: 'detached' });
  await gm.send({ type: 'turn', id });
  supply(1, 4, 2, 3, 2, 3, 1, 4, 14, 8, 9, 17);
  await mage.send({ ...base(), type: 'cast', label: 'Огненный шар', targets: [],
    area: { kind: 'sphere', size: 20, origin: { x: 7, y: 4 }, width: 5, angle: 0 },
    request: { spellId: 'fireball', classId: 'bard', resourceId: null, source: 'spellcasting:3', ritual: false },
    resolve: { mode: 'normal' } });
  confirm();
  const hiddenHit = gm.view.outcome!.results.find(r => r.id === hidden);
  assert(hiddenHit?.save && hiddenHit.applied && hiddenHit.applied > 0);
  await observe('save', 'Успех', 'Лада', 18);
  await observe('save', 'Провал', 'Ивар', 7);
  await page.locator('.tv-combat-heading strong').getByText('Мира → Лев').waitFor();
  await observe('save', 'Провал', 'Лев', 12);
  await observe('damage', 'Общий урон', 'Лада, Ивар, Лев', 20, ['−10', '−18', '0']);
  await delay(2000);
  const dense = await page.locator('.tv-impact').evaluateAll(nodes => nodes.map(n => {
    const { x, y, width, height } = n.getBoundingClientRect();
    return { name: n.querySelector('.tv-impact-name')!.textContent, x, y, width, height };
  }));
  assert.deepEqual(dense.map(n => n.name), ['Лада', 'Ивар', 'Лев']);
  for (const [i, box] of dense.entries()) {
    if (i > 0) assert(box.x > dense[i - 1]!.x + dense[i - 1]!.width, JSON.stringify(dense));
  }
  await delay(3000);
  await gm.send({ type: 'undo', id: gm.view.undo!.id, context: gm.view.locationId });
  confirm();
  await observe('undone', 'Отменено', 'Лада, Ивар, Лев', undefined, ['+10', '+18', '+20']);
  assert.equal(await page.locator('.tv-face, [data-testid="tv-loss"]').count(), 0);
  await page.locator('.dice-display').waitFor({ state: 'detached' });
  await delay(600);
  const elapsed = now();
  const ticks = await tracking.jsonValue();
  assert.equal(ticks.length, stages.length, 'Dropped, duplicated, or unassigned animation');
  for (const [i, tick] of ticks.entries()) {
    assert.equal(tick.kind, stages[i]!.stage);
    assert.equal(tick.who, stages[i]!.who);
    if (tick.kind === 'undone') continue;
    assert(tick.travel > 10 && tick.face && tick.sum && tick.start < tick.face && tick.face < tick.sum);
    if (tick.kind === 'attack' || tick.kind === 'save') {
      assert(tick.verdict && tick.verdict > tick.sum && tick.end - tick.verdict > 1450);
      assert.equal(tick.impact, undefined);
    } else {
      assert(tick.impact && tick.impact > tick.sum && tick.end - tick.impact > 1500);
    }
  }
  const traffic = [tv, first.messages, second.messages, third.messages, mage.messages].map((messages, index) => {
    const wire = JSON.stringify(messages);
    const reports = events(messages);
    for (const secret of [hidden, 'Вожак', 'Тайный дозор', key, gm.view.displayKey!, '"participants"', ...(index === 4 ? [] : ['"total":7821'])]) {
      assert(!wire.includes(secret), 'Unexpected private field on stream ' + index);
    }
    if (index === 0) for (const secret of ['"health"', '"healthRevision"', '"sheet"', '"dc"', '"ac"', '"pending"', '"casts"']) {
      assert(!wire.includes(secret), 'Unexpected private field on TV');
    }
    assert.equal(reports.length, sent.length);
    for (const [i, report] of reports.entries()) {
      const event = sent[i]!.event;
      assert.equal(report.id, event.id);
      assert.equal(report.undone, event.undone);
      assert.deepEqual(report.shared, event.shared);
      assert.deepEqual(report.results, event.results.filter(r => r.id !== hidden));
    }
    return { role: ['ТВ', 'Лада', 'Ивар', 'Лев', 'Мира'][index], frames: messages.length, reports: reports.length };
  });
  assert.deepEqual(errors, []);
  await context.close();
  const raw = await movie.path();
  const output = resolve(out, 'display.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', raw, '-c:v', 'libx264', '-preset', 'fast',
    '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output]);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=width,height,codec_name,duration,nb_frames,avg_frame_rate', '-of', 'json', output], { encoding: 'utf8' }));
  const media = probe.streams[0];
  // Playwright pads its final still by at least one second on context.close().
  assert(Math.abs(Number(media.duration) * 1000 - elapsed - 1000) < 900, 'Video time differs from wall clock');
  unlinkSync(raw);
  const journal = sent.map(({ ms, event }) => ({
    ms, action: event.label, actor: names.get(event.actor), undone: event.undone, shared: event.shared,
    results: event.results.filter(r => r.id !== hidden).map(({ id, ...result }) => ({ name: names.get(id), ...result })),
  }));
  writeFileSync(resolve(out, 'display.json'), JSON.stringify({
    viewport, browser: browser.version(), elapsed, media, traffic, journal, stages, ticks, groupedNames, dense,
    checks: { privateRollSilent: true, hiddenTarget: true, matchesGM: true, rollbackCleared: true },
  }, null, 2));
  console.log('OK ·', output, media);
} finally {
  for (const socket of sockets) socket.terminate();
  await browser.close();
  await app.close();
}
