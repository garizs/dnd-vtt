/** node spikes/server/paired-record.ts <built web root> <output> [--check]
 * One uninterrupted screencast. Four localhost origins share only the table,
 * not the sheet database, admission credentials or session storage. */
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, type Frame } from 'playwright';
import { cols, rows, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { recordingTable, supply } from './display-faces.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';

const root = resolve(process.argv[2] ?? WEB_DIST);
const out = ensureDir(resolve(process.argv[3] ?? resolve(DATA, 'paired-film')));
const check = process.argv.includes('--check');
const pause = (ms: number) => wait(check ? 180 : ms);
const viewport = { width: 2048, height: 700 };
const party = [
  { kind: 'monk', name: 'Кира', sub: 'open-hand', role: 'Монах', spells: [], x: 5, y: 4 },
  { kind: 'wizard', name: 'Мира', sub: 'evocation', role: 'Волшебница', spells: ['fire-bolt', 'magic-missile', 'fireball', 'shatter'], x: 4, y: 3 },
  { kind: 'cleric', name: 'Лада', sub: null, role: 'Жрец', spells: ['sacred-flame', 'healing-word', 'guiding-bolt', 'cure-wounds'], x: 4, y: 5 },
] as const;
type Hero = typeof party[number];
function character({ kind, name, sub, spells }: Hero) {
  return {
    v: 1, id: kind, name, created: true, raceId: 'human',
    classes: [{ classId: kind, level: 5, subclassId: sub }],
    base: { str: 13, dex: kind === 'monk' ? 17 : 14, con: 15, int: kind === 'wizard' ? 17 : 10, wis: 17, cha: 10 },
    hp: { current: kind === 'monk' ? 22 : 30, temp: 0 },
    used: kind === 'monk' ? { ki: 1 } : {},
    spells: spells.map(id => ({ id, classId: kind, prepared: true })),
  };
}

// Labels and tap indicators belong to the recording. Neither game's layout
// nor its default dice timing is modified. Chromium composites both windows.
const stage = `<!doctype html><html lang="ru"><meta charset="utf-8">
<style>
*{box-sizing:border-box}body{background:#0b1315;color:#f5f3e9;margin:0;padding:0 20px;
font:23px/1.35 "Segoe UI",sans-serif;display:grid;grid-template-columns:932px 1056px;gap:20px}
header{height:80px;display:flex;align-items:center;gap:17px;font-weight:600}
header svg{width:32px;height:32px;stroke:#f5cf8f;stroke-width:1.7;fill:none}
header b{font-size:27px;font-weight:620}header span{color:#abc4c3;font-weight:500}
header i{height:25px;width:1px;background:#435454}
#phones,iframe{border:0;display:block;border-radius:12px}
#phones{position:relative;width:932px;height:430px}
#phones iframe{position:absolute;inset:0;width:932px;height:430px;visibility:hidden}
#phones iframe.on{visibility:visible}
#tv{width:1056px;height:594px}
#tv,#phones{outline:1px solid #39494a;overflow:hidden}
article{height:146px;margin-top:18px;background:#152326;border-radius:12px;padding:0 26px;
display:flex;align-items:center;gap:24px;border:1px solid #2a4144}
#step{color:#f6d194;display:grid;place-items:center;min-width:72px;height:72px;
border-radius:50%;border:1px solid #a78b59;font:600 32px Georgia}
h2{font:600 32px/1.2 Georgia;color:#ffe0a5;margin:0 0 9px}
p{margin:0;color:#deebea;line-height:1.28}
#cover{position:fixed;inset:0;background:black;pointer-events:none;z-index:20}
</style>
<section><header><svg viewBox="0 0 28 28"><rect x="1" y="6" width="26" height="16" rx="3"/><path d="M23 11v6"/></svg>
<b>Телефон</b><i></i><span id="who"></span></header><div id="phones">${party.map(h =>
  '<iframe id="' + h.kind + '" name="' + h.kind + '" allow="fullscreen"></iframe>').join('')}</div>
<article><div id="step"></div><div><h2></h2><p></p></div></article></section>
<section><header><svg viewBox="0 0 28 28"><rect x="1" y="3" width="26" height="18" rx="2"/><path d="M14 21v4m-7 0h14"/></svg>
<b>Телевизор</b><i></i><span>Общий обзор группы</span></header><iframe id="tv" name="tv"></iframe></section>
<div id="cover"></div></html>`;

const app = Fastify();
await app.register(fastifyStatic, { root });
await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const registerTable = await recordingTable();
const key = registerTable(app, ':memory:', () => origin);
app.get('/paired', (_, reply) => reply.type('text/html; charset=utf-8').send(stage));
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const address = (id: string) => origin.replace('127.0.0.1', id + '.localhost');
const gm = await app.injectWS('/api/table');
const errors: string[] = [];
let view: View;
gm.on('message', raw => {
  const m: Response = JSON.parse(String(raw));
  if (m.type === 'view') view = m.view;
  if (m.type === 'reject') errors.push('GM ' + m.reason);
});
async function until(test: () => unknown, reason: string) {
  for (let i = 0; !test() && !errors.length && i < 240; ++i) await wait(25);
  assert.deepEqual(errors, []);
  assert(test(), reason);
}
async function send(command: Command) {
  const previous = view;
  gm.send(JSON.stringify(command));
  await until(() => view !== previous, command.type);
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({
  viewport, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block',
  recordVideo: check ? undefined : { dir: out, size: viewport },
});
const page = await context.newPage();
page.setDefaultTimeout(7000);
const movie = page.video();
const events = new Map<string, Map<string, CombatEvent>>();
const submissions: string[] = [];
page.on('pageerror', e => errors.push(e.message));
page.on('websocket', ws => {
  const role = new URL(ws.url()).hostname.split('.')[0]!;
  ws.on('framesent', ({ payload }) => {
    const cmd: Command = JSON.parse(payload.toString());
    if (cmd.type === 'act' || cmd.type === 'cast') submissions.push(role);
  });
  ws.on('framereceived', ({ payload }) => {
    const msg: Response = JSON.parse(payload.toString());
    if (msg.type === 'reject') errors.push(role + ' ' + msg.reason);
    if (msg.type !== 'view') return;
    const event = msg.view.outcome;
    if (!event) return;
    if (!events.has(event.id)) events.set(event.id, new Map());
    events.get(event.id)!.set(role, event);
  });
});
const stamp: { ms: number; action: string; chapter?: true }[] = [];
let start = 0;
function mark(action: string, chapter?: true) {
  const ms = Date.now() - start;
  stamp.push({ ms, action, chapter });
  console.log(ms, action);
}
const caption = (text: string) => page.locator('article p').evaluate((el, s) => { el.textContent = s; }, text);
async function show(hero: Hero, i: number, title: string, text: string) {
  await page.locator('body').evaluate((body, data) => {
    const doc = body.ownerDocument;
    for (const el of doc.querySelectorAll('#phones iframe')) el.classList.toggle('on', el.id === data.hero.kind);
    doc.querySelector('#who')!.textContent = data.hero.name + ' · ' + data.hero.role;
    doc.querySelector('#step')!.textContent = '0' + data.i;
    doc.querySelector('h2')!.textContent = data.title;
    doc.querySelector('article p')!.textContent = data.text;
  }, { hero, i, title, text });
}
async function join(hero: Hero) {
  const { kind, name } = hero;
  await show(hero, 1, '', '');
  const frame = page.frame({ name: kind })!;
  await frame.goto(address(kind) + '/sheet/?code=' + view.invite!.slice(-4));
  const picker = page.waitForEvent('filechooser');
  await frame.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(character(hero))) });
  await frame.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await frame.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await frame.getByTestId('sheet-open-session').tap();
  await frame.getByTestId('sheet-join').tap();
  await frame.getByTestId('lobby-waiting').waitFor();
  await until(() => view.lobby?.requests[0]?.verification, 'join');
  const request = view.lobby!.requests[0]!;
  assert.equal(request.name, name);
  await send({ type: 'decide', request: request.request, accept: true });
  await frame.getByTestId('sheet-connected').waitFor();
  const token = view.tokens.find(t => t.name === name)!;
  assert.equal(token.figure?.emblem, kind);
  await frame.locator('.bottomnav').getByText('Лист', { exact: true }).tap();
  await send({ type: 'move', id: token.id, turn: null, relocate: true, from: { x: token.x, y: token.y },
    at: { x: hero.x, y: hero.y } });
  await frame.locator('body').evaluate(body => {
    body.ownerDocument.addEventListener('pointerdown', (event: { clientX: number; clientY: number }) => {
      const ring = body.ownerDocument.createElement('span');
      ring.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;width:44px;height:44px;border:2px solid #ffe095;background:#ffd56936;border-radius:50%;box-shadow:0 0 3px 1px #12272c;';
      ring.style.left = event.clientX - 22 + 'px';
      ring.style.top = event.clientY - 22 + 'px';
      body.append(ring);
      ring.animate([{ transform: 'scale(.42)' }, { transform: 'scale(1.25)', opacity: 0 }], { duration: 520 }).onfinish = () => ring.remove();
    }, true);
  });
  console.log('Ready', name);
  return { frame, id: token.id };
}
const checked: { label: string; summary: string; count: number }[] = [];
let lengthMs = 0;
const hp = (id: string) => view.tokens.find(t => t.id === id)!.health!.current;
const map = (f: Frame) => f.getByTestId('table-map');
const aim = (f: Frame) => f.getByTestId('spell-map');
const piece = (id: string) => '.piece[data-id="' + id + '"]';
async function openSpell(frame: Frame, id: string) {
  await frame.getByTestId('hud-spells').tap();
  const card = frame.locator('[data-spell="' + id + '"]');
  await card.waitFor();
  await pause(1350);
  await card.tap();
  await pause(1650);
  if (await frame.getByTestId('aim-expand').isVisible()) await frame.getByTestId('aim-expand').tap();
  await aim(frame).waitFor();
  await pause(1050);
}

async function resolveAction(seat: { frame: Frame; id: string }, role: Hero['kind'], label: string, faces: number[], stages: string[]) {
  const tv = page.frame({ name: 'tv' })!;
  const submit = seat.frame.getByTestId(role === 'monk' ? 'attack-submit' : 'sheet-cast');
  assert(await submit.isEnabled(), label);
  const before = view.outcome?.id;
  supply(...faces);
  await submit.tap();
  mark(label + ' · подтверждение');
  await until(() => view.outcome && view.outcome.id !== before, label);
  const event = view.outcome!;
  supply();
  assert.equal(event.label, label);
  assert.equal(event.actor, seat.id);
  assert(!event.private && !event.pending && event.results.every(r => !r.pending));
  await until(() => events.get(event.id)?.has('tv') && events.get(event.id)?.has(role), 'same event');
  const copies = events.get(event.id)!;
  const visible = copies.get(role)!;
  assert.deepEqual(visible, copies.get('tv'));
  assert.deepEqual(visible.results, event.results);
  assert.deepEqual(visible.shared, event.shared);
  assert(!visible.participants);
  const result = seat.frame.getByTestId('aim-outcome');
  await result.getByText(label, { exact: true }).waitFor();
  const summary = (await result.innerText()).replace(/\s+×$/, '').replace(/\n+/g, ' / ');
  checked.push({ label, summary, count: copies.size });
  for (const [index, stage] of stages.entries()) {
    const banner = tv.locator('.dice-display[data-stage="' + stage + '"]');
    if (stage === 'save') {
      const target = view.tokens.find(t => t.id === event.results[index]!.id)!.name;
      await banner.locator('strong').filter({ hasText: target }).first().waitFor();
      await caption('На ТВ идёт спасбросок Ловкости. Цель — ' + target + '.');
    } else {
      await banner.waitFor();
      if (stage === 'attack') await caption('На телефоне уже виден итог. На ТВ идёт бросок на попадание.');
      if (stage === 'damage') await caption(event.shared && event.results.length > 1
        ? 'Один бросок урона для всей области. У каждой цели свой итог.'
        : role === 'monk' ? 'Кира попала. Теперь на ТВ виден бросок урона.' : 'Страж провалил спасбросок. На ТВ идёт бросок урона.');
      if (stage === 'healing') await caption('Кира восстанавливает 8 хитов. У Лады осталось основное действие.');
    }
    mark(label + ' · ' + stage);
    await banner.locator('.dice-value').waitFor();
    if (stage === 'damage' || stage === 'healing') {
      const impacts = tv.getByTestId('tv-impact');
      await impacts.nth(event.results.length - 1).waitFor();
      for (const r of event.results) {
        const token = view.tokens.find(t => t.id === r.id)!;
        const hit = impacts.filter({ hasText: token.name });
        assert((await hit.innerText()).includes((stage === 'healing' ? '+' : '−') + r.applied));
        assert(summary.includes(token.name));
      }
      if (check) {
        await wait(1800);
        await page.screenshot({ path: resolve(out, 'result-' + checked.length + '.png') });
      }
    }
  }
  await tv.locator('.dice-display').waitFor({ state: 'detached', timeout: 10000 });
  console.log(summary);
  await seat.frame.getByRole('button', { name: 'Закрыть результат' }).tap();
  await pause(850);
}
try {
  await send({ type: 'login', key });
  for (const t of view!.tokens) await send({ type: 'remove', id: t.id, context: view!.locationId });
  await page.goto(address('stage') + '/paired');
  const monk = await join(party[0]);
  const wizard = await join(party[1]);
  const cleric = await join(party[2]);
  await send({ type: 'invite', open: false });
  for (const [monster, name, hp, x, y] of [
    ['guard', 'Страж', 30, 7, 4], ['guard', 'Дозорный', 30, 10, 4], ['wolf', 'Волк', 11, 12, 5],
  ] as const) {
    await send({ ...monsterDetails(monster)!.mob, name, hp, type: 'add', hidden: false, at: { x, y } });
  }
  const enemy = view!.tokens.find(t => t.name === 'Страж')!;
  const tv = page.frame({ name: 'tv' })!;
  await tv.goto(address('tv') + '/display#' + view!.displayKey);
  await tv.locator('.piece').nth(5).waitFor();
  await show(party[0], 1, 'Безоружный удар', 'Кира подходит к стражу на расстояние удара.');
  await send({ type: 'turn', id: monk.id });
  assert.deepEqual(view!.initiative!.order.slice(0, 3), [monk.id, wizard.id, cleric.id]);
  const ready = async (frame: Frame, name: string) => {
    await frame.getByTestId('table-map').getByText('Ваш ход', { exact: true }).waitFor();
    await tv.locator('[data-initiative-role=current]').getByText(name, { exact: true }).waitFor();
    await frame.getByTestId('hud-turn').waitFor();
  };
  await ready(monk.frame, 'Кира');
  await wait(700);
  await page.locator('#cover').evaluate(el => el.remove());
  start = Date.now();
  mark('Кира · Безоружный удар', true);
  const shot = (label: string) => page.screenshot({ path: resolve(out, label + '.png') });
  if (check) await shot('ready');
  const actor = monk.frame;
  await pause(2100);
  const board = (await map(actor).locator('.board').boundingBox())!;
  await page.touchscreen.tap(board.x + 6.5 * board.width / cols, board.y + 4.5 * board.height / rows);
  await actor.getByTestId('move-confirm').waitFor();
  await pause(1500);
  await actor.getByTestId('move-confirm').tap();
  await until(() => view.tokens.find(t => t.id === monk.id)?.x === 6, 'move');
  await tv.locator(piece(monk.id) + '[title*="G5"]').waitFor();
  mark('Кира · шаг на 5 футов');
  await pause(1250);
  await actor.getByTestId('hud-attacks').tap();
  await pause(1400);
  await actor.locator('#combat-attacks .li.tap').filter({ hasText: 'Безоружный удар' }).tap();
  await pause(900);
  await aim(actor).locator(piece(enemy.id)).tap();
  await pause(1550);
  await resolveAction(monk, 'monk', 'Безоружный удар', [16, 5], ['attack', 'damage']);
  assert.equal(hp(enemy.id), 21);

  await map(actor).getByRole('button', { name: 'Завершить ход' }).tap();
  await until(() => view.turn === wizard.id, 'wizard turn');
  await show(party[1], 2, 'Огненный шар', 'Мира наводит огненный шар. Пока она выбирает область, её видит только игрок.');
  await ready(wizard.frame, 'Мира');
  mark('Мира · Огненный шар', true);
  await pause(1650);
  await openSpell(wizard.frame, 'fireball');
  await aim(wizard.frame).getByRole('button', { name: /Сфера/ }).tap();
  await pause(450);
  const layer = (await aim(wizard.frame).locator('.area-aim').boundingBox())!;
  await page.touchscreen.tap(layer.x + 12 * layer.width / cols, layer.y + 5 * layer.height / rows);
  const hits = wizard.frame.getByTestId('spell-hits');
  await hits.filter({ hasText: 'Дозорный' }).waitFor();
  assert.match(await hits.innerText(), /Волк/);
  assert.doesNotMatch(await hits.innerText(), /Кира|Страж|Лада|Мира/);
  await pause(2200);
  if (check) await shot('aim');
  await resolveAction(wizard, 'wizard', 'Огненный шар', [4, 3, 6, 4, 2, 3, 5, 1, 16, 4], ['save', 'save', 'damage']);
  assert.equal(hp(enemy.id), 21);
  assert.equal(hp(monk.id), 22);
  await map(wizard.frame).getByRole('button', { name: 'Завершить ход' }).tap();
  await until(() => view.turn === cleric.id, 'cleric turn');
  await show(party[2], 3, 'Лечащее слово', 'Лада выбирает раненую Киру и тратит бонусное действие.');
  await ready(cleric.frame, 'Лада');
  mark('Лада · Лечащее слово', true);
  await pause(1450);
  await openSpell(cleric.frame, 'healing-word');
  await aim(cleric.frame).locator(piece(monk.id)).tap();
  await pause(1450);
  await resolveAction(cleric, 'cleric', 'Лечащее слово', [4], ['healing']);
  assert.equal(hp(monk.id), 30);
  await show(party[2], 4, 'Священное пламя', 'В тот же ход Лада атакует стража заговором. Ячейка не нужна.');
  mark('Лада · Священное пламя', true);
  await pause(1100);
  await openSpell(cleric.frame, 'sacred-flame');
  await aim(cleric.frame).locator(piece(enemy.id)).tap();
  await pause(1550);
  await resolveAction(cleric, 'cleric', 'Священное пламя', [6, 4, 8], ['save', 'damage']);
  assert.equal(hp(enemy.id), 9);
  assert.equal(view!.initiative!.round, 1);
  assert.deepEqual(submissions, ['monk', 'wizard', 'cleric', 'cleric']);
  assert.equal(events.size, 4);
  await caption('За один ход Лада вылечила Киру и нанесла стражу 12 урона.');
  await pause(1800);
  await map(cleric.frame).getByRole('button', { name: 'Завершить ход' }).tap();
  await tv.locator('[data-initiative-role=current]').getByText('Страж', { exact: true }).waitFor();
  await pause(1650);
  lengthMs = Date.now() - start;
  assert.deepEqual(errors, []);
} catch (err) {
  console.error(errors);
  throw err;
} finally {
  gm.terminate();
  await context.close();
  await browser.close();
  await app.close();
}
await writeFile(resolve(out, 'checks.json'), JSON.stringify({ viewport, lengthMs, stamp, checked }, null, 2));
if (movie) {
  const raw = await movie.path();
  const duration = (file: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }));
  // Only trim the setup, which stays completely black, and Playwright's
  // held last frame. No retiming or separate edits of either client.
  const samples = execFileSync('ffmpeg', ['-loglevel', 'error', '-threads', '2', '-i', raw,
    '-vf', 'fps=25,scale=1:1:flags=area,format=gray', '-t', String(duration(raw) - lengthMs / 1000 + 2),
    '-f', 'rawvideo', '-']);
  const black = samples.findIndex((value, i) => value < 5 && i >= 8 && samples[i - 8]! < 5);
  assert(black >= 0, 'Missing black lead-in');
  const first = samples.findIndex((value, i) => i > black && value > 24);
  assert(first > black && duration(raw) - first / 25 >= lengthMs / 1000 - .25);
  const chapters = stamp.filter(s => s.chapter);
  assert.equal(chapters.length, 4);
  const meta = resolve(out, 'timeline.txt');
  await writeFile(meta, [';FFMETADATA1', 'title=Каменная переправа · Телефон и телевизор',
    ...chapters.flatMap(({ ms, action }, i) => ['[CHAPTER]', 'TIMEBASE=1/1000', 'START=' + (i ? ms : 0),
      'END=' + (chapters[i + 1]?.ms ?? lengthMs), 'title=' + action]), ''].join('\n'));
  const mp4 = resolve(out, 'paired.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-threads', '2', '-ss', String(first / 25), '-i', raw,
    '-i', meta, '-map', '0:v:0', '-map_metadata', '1', '-map_chapters', '1', '-t', String(lengthMs / 1000),
    '-c:v', 'libx264', '-threads', '3', '-crf', '14', '-preset', 'fast', '-g', '50', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', '-an', mp4]);
  assert(Math.abs(duration(mp4) - lengthMs / 1000) < .25, 'Unexpected duration');
  await unlink(raw);
  console.log('OK', mp4, duration(mp4));
}
