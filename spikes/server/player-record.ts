/** Record four real player interactions against disposable campaigns.
 * node spikes/server/player-record.ts <built web root> <empty scratch directory>
 * Touch-emulated Chromium, a real sheet and WebSocket, fixed combat dice only. */
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { unlink, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices } from 'playwright';
import { colors, cols, rows, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { profile } from './display-fixture.ts';
import { recordingTable, supply } from './display-faces.ts';
import { execFileSync } from 'node:child_process';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { hud } from './hud.ts';

const root = process.argv[2] ? resolve(process.argv[2]) : WEB_DIST;
const screens = ensureDir(resolve(process.argv[3] ?? resolve(DATA, 'player-film')));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const registerTable = await recordingTable();
const viewport = { width: 932, height: 430 };
const scenes = [
  { tag: 'monk', kind: 'monk', name: 'Кира', sub: 'open-hand', spell: '', title: 'Монах · Безоружный удар' },
  { tag: 'wizard', kind: 'wizard', name: 'Мира', sub: 'evocation', spell: 'fireball', title: 'Волшебница · Огненный шар' },
  { tag: 'cleric', kind: 'cleric', name: 'Лада', sub: null, spell: 'healing-word', title: 'Жрец · Лечащее слово' },
] as const;
const report: object[] = [];
const quick = process.argv.includes('--quick');
const pause = (ms: number) => wait(quick ? 150 : ms);

async function record(scene: typeof scenes[number]) {
  const { kind, name, tag: label, sub } = scene;
  const magic = kind === 'wizard' ? ['fire-bolt', 'magic-missile', 'fireball', 'shatter']
    : kind === 'cleric' ? ['sacred-flame', 'healing-word', 'guiding-bolt', 'cure-wounds'] : [];
  const hero = {
    v: 1, id: kind, name, created: true, raceId: 'human',
    classes: [{ classId: kind, level: 5, subclassId: sub }],
    base: { str: 13, dex: kind === 'monk' ? 17 : 14, con: 15, int: kind === 'wizard' ? 17 : 10, wis: 17, cha: 10 },
    hp: { current: 30, temp: 0 },
    used: kind === 'monk' ? { ki: 1 } : {},
    spells: magic.map(id => ({ id, classId: kind, prepared: true })),
  };
  const app = Fastify();
  await app.register(fastifyStatic, { root });
  await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
  const key = registerTable(app, ':memory:', () => origin);
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const gm = await app.injectWS('/api/table');
  let view: View;
  const errors: string[] = [];
  gm.on('message', raw => {
    const m: Response = JSON.parse(String(raw));
    if (m.type === 'view') view = m.view;
    if (m.type === 'reject') errors.push(JSON.stringify(m));
  });
  async function until(condition: () => unknown, name: string) {
    for (let i = 0; !condition() && !errors.length && i < 180; ++i) await wait(20);
    assert.deepEqual(errors, []);
    assert(condition(), label + ' · ' + name);
  }
  async function send(command: Command) {
    const previous = view;
    gm.send(JSON.stringify(command));
    await until(() => view !== previous, command.type);
  }
  const friend = await app.injectWS('/api/table');
  friend.on('message', raw => {
    const m: Response = JSON.parse(String(raw));
    if (m.type === 'reject') errors.push(m.reason);
  });
  const phone = await browser.newPage({
    ...devices['Pixel 7'], viewport, recordVideo: quick ? undefined : { dir: screens, size: viewport }, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  phone.setDefaultTimeout(5000);
  const test = (id: string) => phone.getByTestId(id);
  const map = test('table-map');
  const aim = test('spell-map');
  const sent: Command[] = [];

  phone.on('pageerror', e => errors.push(e.message));
  phone.on('websocket', ws => {
    ws.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    ws.on('framereceived', ({ payload }) => {
      const frame: Response = JSON.parse(payload.toString());
      if (frame.type === 'reject') errors.push(frame.reason);
    });
  });
  await phone.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  const snap = (tag: string) => phone.screenshot({path: resolve(screens, label + '-' + tag + '.png')});
  try {
    await send({ type: 'login', key });
    await phone.goto(origin + '/sheet/?code=' + view!.invite!.slice(-4));
    const picker = phone.waitForEvent('filechooser');
    await phone.getByRole('button', { name: /Загрузить героя/ }).tap();
    await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
    await phone.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
    await phone.getByRole('button', { name: 'Скрыть', exact: true }).tap();
    await test('sheet-open-session').tap();
    await test('sheet-join').tap();
    await test('lobby-waiting').waitFor();
    await until(() => view.lobby?.requests[0]?.verification, 'request');
    const request = view!.lobby!.requests[0]!;
    assert.equal(request.name, hero.name);
    await send({ type: 'decide', request: request.request, accept: true });
    await test('sheet-connected').waitFor();
    const self = view!.tokens.find(t => t.name === hero.name)!;
    assert.equal(self.figure?.emblem, kind);
    for (const t of view!.tokens.filter(t => t.kind === 'mob')) {
      await send({type:'remove', id:t.id, context:view!.locationId});
      if (t.hidden) continue;
      await send({...monsterDetails(t.name === 'Волк' ? 'wolf' : 'guard')!.mob,
        type:'add', name:t.name, at:{x:t.x,y:t.y}, hidden:false });
    }
    const partner = profile('Ивар', 2, 0);
    partner.hp.current = 17;
    friend.send(JSON.stringify({ type: 'join', color: colors[2], emblem: 'bard', name: partner.name, speed: partner.speed,
      profile: partner, code: view!.invite!.slice(-4) }));
    await until(() => view.tokens.some(t => t.name === partner.name), 'Ивар');
    const ally = view!.tokens.find(t => t.name === partner.name)!;
    async function place(t: typeof self, x: number, y: number) {
      if (t.x !== x || t.y !== y) await send({ type:'move', id:t.id, turn:null, relocate:true, from:{ x:t.x, y:t.y }, at:{x,y} });
    }
    await place(ally, 4, 5);
    await place(self, 5, 4);
    await send({ ...monsterDetails('guard')!.mob, hp: 30,
      figure: { size: 'medium', side: 'enemy', facing: 0, emblem: 'fighter' },
      type: 'add', name: 'Страж', at: { x: kind === 'monk' ? 7 : 9, y: 4 }, hidden: false });
    const enemy = view!.tokens.find(t => t.name === 'Страж')!;
    await send({ type: 'invite', open: false });
    await phone.locator('.bottomnav').getByText('Лист', { exact: true }).tap();
    await send({ type:'turn', id:self.id });
    await map.getByText('Ваш ход', { exact:true }).waitFor();
    await wait(580);
    await map.locator('.piece[data-id="' + self.id + '"] [data-emblem="' + kind + '"]').waitFor();
    await map.locator('.piece[data-id="' + enemy.id + '"] [data-emblem=fighter]').waitFor();
    await phone.locator('body').evaluate(body => {
      const document = body.ownerDocument;
      document.addEventListener('pointerdown', (event: { clientX: number; clientY: number }) => {
        const ring = document.createElement('span');
        ring.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;width:44px;height:44px;border:2px solid #ffe095;background:#ffd56936;border-radius:50%;box-shadow:0 0 3px 1px #12272c;';
        ring.style.left = event.clientX - 22 + 'px';
        ring.style.top = event.clientY - 22 + 'px';
        document.body.append(ring);
        ring.animate([{transform:'scale(.42)'},{transform:'scale(1.25)',opacity:0}], {duration:510}).onfinish = () => ring.remove();
      }, true);
    });
    const start = Date.now();
    await snap('01');
    if (kind === 'monk') {
      await pause(1550);
      await hud(phone, 'turn');
      const legend = test('figure-legend');
      await pause(880);
      await legend.locator('summary').tap();
      await legend.getByText('Монах', { exact: true }).waitFor();
      await legend.scrollIntoViewIfNeeded();
      await pause(700);
      assert.equal(await legend.locator('.piece-key i').evaluateAll(nodes => new Set(nodes.map(n =>
        n.ownerDocument.defaultView!.getComputedStyle(n).backgroundColor)).size), 3);
      await snap('legend');
      await pause(2650);
      await hud(phone, 'map');
    }
    const actions = [];
    const sequence = kind === 'cleric' ? [scene.spell, 'sacred-flame'] : [scene.spell];
    for (const [i, spell] of sequence.entries()) {
      const allyCast = spell === 'healing-word';
      const offset = Date.now() - start;
      await pause(i ? 750 : 2250);
      if (kind === 'monk') {
        const board = (await map.locator('.board').boundingBox())!;
        await phone.touchscreen.tap(board.x + 6.5 * board.width / cols, board.y + 4.5 * board.height / rows);
        await test('move-confirm').waitFor();
        await pause(1550);
        await test('move-confirm').tap();
        await until(() => view.tokens.find(t => t.id === self.id)?.x === 6, 'move');
        await pause(1250);
        await hud(phone,'attacks');
        await pause(1850);
        await phone.locator('#combat-attacks .li.tap').filter({hasText:'Безоружный удар'}).tap();
      } else {
        await hud(phone,'spells');
        await pause(1750);
        const card = phone.locator('[data-spell="' + spell + '"]');
        await card.tap();
        await pause(2000);
        if (await test('aim-expand').isVisible()) await test('aim-expand').tap();
      }
      await aim.waitFor();
      await pause(1350);
      if (kind === 'wizard') {
        await aim.getByRole('button',{name:/Сфера/}).tap();
        await wait(230);
        const layer = (await aim.locator('.area-aim').boundingBox())!;
        await phone.touchscreen.tap(layer.x + 11 * layer.width / cols, layer.y + 5 * layer.height / rows);
        await test('spell-hits').filter({hasText:'Страж'}).waitFor();
      } else {
        await aim.locator('.piece[data-id="' + (allyCast ? ally : enemy).id + '"]').tap();
      }
      await pause(2250);
      await snap('aim-' + i);
      const submit = test(kind === 'monk' ? 'attack-submit' : 'sheet-cast');
      assert(await submit.isEnabled(), await test('aim-dialog').innerText());
      if (kind === 'monk') supply(16, 5);
      else if (kind === 'wizard') supply(4, 3, 6, 4, 2, 3, 5, 1, 16, 4, 3);
      else if (allyCast) supply(4);
      else supply(6, 4, 8);
      await submit.tap();
      await test('aim-outcome').waitFor();
      const result = await test('aim-outcome').innerText();
      const stock = await test('hud-resources').innerText();
      console.log(label, result, stock);
      assert(result.includes(allyCast ? 'Ивар' : 'Страж'));
      assert.equal(sent.filter(c => c.type === 'cast' || c.type === 'act').length, i + 1);
      if (allyCast) assert.equal(view!.tokens.find(t => t.id === ally.id)?.health?.current, 25);
      if (kind === 'monk') assert.match(result, /Безоружный удар[\s\S]+Урон 9/);
      if (spell === 'sacred-flame') assert.match(result, /Спасбросок провален · Урон 12/);
      if (kind === 'wizard') assert.equal(result.match(/Спасбросок/g)?.length, 3);
      actions.push({ offset, title: i ? 'Жрец · Священное пламя' : scene.title, result, stock });
      assert.deepEqual(errors, []);
      supply();
      await pause(780);
      await snap('result-' + i);
      await pause(3200);
      await phone.getByRole('button',{name:'Закрыть результат'}).tap();
      await pause(1650);
    }
    const length = Date.now() - start;
    const movie = phone.video();
    await phone.context().close();
    if (movie) {
      const raw = await movie.path();
      // Skip the transition from the out-of-combat sheet. Account for
      // the still frame Playwright appends at context shutdown.
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-sseof', '-' + (length + 390) / 1000,
        '-i', raw, '-t', String((length - 560) / 1000),
        '-c:v','libx264','-threads','3','-preset','fast','-crf','15','-pix_fmt','yuv420p',
        '-movflags','+faststart','-an',resolve(screens,label+'.mp4')]);
      await unlink(raw);
    }
    report.push({ label, actions, length });
  } catch (e) {
    if (!phone.isClosed()) {
      await snap('fail');
      console.log((await phone.locator('body').innerText()).slice(-420));
    }
    console.log(errors);
    throw e;
  } finally {
    gm.terminate();
    friend.terminate();
    if (!phone.isClosed()) await phone.context().close();
    await app.close();
  }
}
try {
  for (const scene of scenes) {
    await record(scene);
  }
  await writeFile(resolve(screens,'player.json'),JSON.stringify({viewport, report},null,2));
} finally { await browser.close(); }
