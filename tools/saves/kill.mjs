// node tools/saves/kill.mjs [--seed N] [--times 20] [--only kills,copy,return,watchman,disk,second,damage]
// The program is killed wherever it hurts, and the game has to go on from the last confirmed action. It takes minutes and is no part
// of vitest. Linux only: `ps`, and `mount` for the full disk. Only our own children are killed, each folder is a new one.
// The seed names the places of the kills and the order of the fight. The dice are those of the table, and the times are real.
// The one line of the result has no paths, no keys and no names.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, watch, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setImmediate as breathe, setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { defaults } from '../../packages/desktop/src/watch.mjs';
import { defaultGrid } from '../../packages/shared/src/table/protocol.ts';
import { scratch } from '../windows/scratch.mjs';
import { chance, Game, Program, sha, until } from './play.mjs';

const sharp = createRequire(join(import.meta.dirname, '../../packages/server/package.json'))('sharp');
const { values } = parseArgs({ options: { seed: { type: 'string' }, times: { type: 'string', default: '20' }, only: { type: 'string' } } });
const seed = Number(values.seed ?? randomInt(1, 1_000_000)), times = Number(values.times);
assert(Number.isInteger(seed) && Number.isInteger(times) && times > 0, 'Проверьте --seed и --times');
const random = chance(seed);
/** Everybody has to be back by then. */
const patience = 10_000;
const report = { seed, kills: 0, backMs: 0, lost: 0 };
const opened = new Set(), mounts = new Set();

/** The program on a folder of its own, with a game in it. */
async function begin(name, home = scratch(tmpdir(), 'vtt-kill-' + name + '-')) {
  const program = new Program(home), game = new Game(program, random);
  opened.add(game);
  await program.open();
  await game.open();
  return game;
}
async function finish(game) {
  lose(game.audit());
  game.close();
  await game.program.stop();
  assert.equal(game.program.lines.at(-1), 'Стол остановлен.');
  opened.delete(game);
}
function lose(rows) {
  report.lost = Math.max(report.lost, rows.length);
  assert.deepEqual(rows, [], 'Потеряно подтверждённое');
}

/** Where two frames differ first. */
function differs(before, after, path = '') {
  if (Object.is(before, after)) return;
  if (typeof before !== 'object' || typeof after !== 'object' || !before || !after) return `${path}: ${JSON.stringify(before)?.slice(0, 200)} → ${JSON.stringify(after)?.slice(0, 200)}`;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const found = differs(before[key], after[key], path + '.' + key);
    if (found) return found;
  }
}
/** Everybody is shown exactly this. */
function same(screens, before) {
  screens.forEach((screen, i) => {
    if (screen.still !== before[i]) assert.fail(`${screen.name} видит другое: ${differs(JSON.parse(before[i]), JSON.parse(screen.still))}`);
  });
}

/** Kills the table and waits until everybody is back by himself, with an answer to what was sent. */
async function fell(game, at, more = async () => {}) {
  const { program, screens } = game;
  report.kills++;
  await more();
  await until(() => screens.every(s => s.ready && s.since > at && !s.flight), 'возвращение всех', 60_000);
  const back = Math.max(...screens.map(s => s.since)) - at;
  report.backMs = Math.max(report.backMs, Math.round(back));
  assert(back <= patience, `Возвращались ${Math.round(back)} мс`);
  assert(!screens.some(s => s.lost), 'Экран потерял место');
  await game.calm();
  const { origin } = program;
  assert.equal((await fetch(origin + '/api/health')).status, 200, 'Адрес стола другой');
  assert(!program.lines.some(line => line.startsWith('Порт') || line.startsWith('Стол не открывается')), 'Стол сменил порт или не открылся');
}
const shoot = pid => {
  assert(pid, 'Стол не найден среди детей сторожа');
  process.kill(pid, 'SIGKILL');
  return performance.now();
};

/** The last state the dead table has left. It has to be there afterwards. */
function kept(game, { id, hash }) {
  const now = game.read(db => db.prepare('SELECT snapshot FROM journal WHERE id=?').get(id));
  assert.equal(now && sha(String(now.snapshot)), hash, 'Последнее записанное состояние изменилось');
}

// ── The diary ──

/** The player writes all the time. As the phone does, a text goes out again until the table has said yes. */
function diary(game) {
  const word = 'секрет' + randomBytes(6).toString('hex');
  for (const screen of game.screens) if (screen !== game.mira) screen.secrets.push(word);
  let n = 0, seen = 0, confirmed = '', over = false, resent = 0;
  // Of its own: this loop and the fight run side by side.
  const sent = new Set(['']), own = chance(seed + 1);
  const call = async (method, body) => {
    const { sheet } = game.mira.view;
    const res = await fetch(game.program.origin + '/api/table/hero/texts', { method, signal: AbortSignal.timeout(20_000), body: body && JSON.stringify(body),
      headers: { authorization: 'Bearer ' + game.mira.key, 'x-hero-root': sheet.root + ' ' + sheet.epoch, ...body && { 'content-type': 'application/json' } } });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const work = (async () => {
    for (; !over; n++) {
      let text = `${word} запись ${n}`;
      sent.add(text);
      for (let tries = 0; ; tries++) {
        const { status, body } = await call('PUT', { set: { notes: { text, n: seen } } }).catch(() => ({}));
        if (status === 200) { seen = body.texts.notes; confirmed = text; break; }
        if (status === 409) {
          // The answer to the text before this one has been lost, and nobody else writes here.
          assert(body.texts?.notes && sent.has(body.texts.notes.text), 'Спор о дневнике с чужим текстом');
          seen = body.texts.notes.n;
          continue;
        }
        assert(status === undefined || status === 503, 'Дневник не принят: ' + status);
        assert(tries < 200, 'Дневник не принимают');
        resent++;
        // Some go on writing meanwhile.
        if (own.below(2)) sent.add(text = `${word} запись ${++n}`);
        await pause(200);
      }
      await pause(50 + own.below(200));
    }
  })();
  // Nobody waits for it until the end.
  let failed;
  work.catch(error => { failed = error; });
  return {
    word,
    async check() {
      if (failed) throw failed;
      const least = confirmed, { status, body } = await until(() => call('GET').catch(() => undefined), 'дневник');
      assert.equal(status, 200);
      const number = text => text ? Number(text.split(' ').at(-1)) : -1, now = body.texts.notes?.text ?? '';
      assert(sent.has(now) && number(now) >= number(least), 'Последний подтверждённый дневник потерян');
      assert(!game.screens.some(s => s.leaked), 'Дневник виден на чужом экране');
    },
    async stop() {
      over = true;
      await work;
      await this.check();
      return { texts: n, resent };
    },
  };
}

// ── Twenty kills in a fight ──

async function kills() {
  const game = await begin('fight'), notes = diary(game), counts = { idle: 0, answered: 0, written: 0, unwritten: 0, refused: 0 };
  // In what the dead table has left: a chain with links to come, a question, a rest that goes on.
  const cut = { chain: 0, question: 0, rest: 0 };
  function look({ snapshot }) {
    const { scenes, rest } = JSON.parse(snapshot);
    if (scenes.some(s => s.chain?.length)) cut.chain++;
    if (scenes.some(s => s.prompts?.length)) cut.question++;
    if (rest?.phase === 'gather' || rest?.phase === 'rest') cut.rest++;
  }
  const fits = { shield: [], answer: ['answer'], rest: ['rest'], chain: ['chain'], before: null, ack: null, idle: null };
  const kinds = ['shield', 'rest', 'chain', 'before', 'ack', 'answer', 'idle', 'rest', 'chain', 'shield'];
  const plan = random.shuffle(Array.from({ length: times }, (_, i) => kinds[i % kinds.length]));
  const where = {};
  // Two falls in a row, then so much calm work that the watchman forgets them: three within a minute are another case, the repair page.
  let left = 2, due = 0, skip = 0, killing = false;
  const now = kind => !killing && plan.length && performance.now() >= due && plan[0] === kind;
  function done() {
    where[plan[0]] = (where[plan[0]] ?? 0) + 1;
    plan.shift();
    killing = false;
    skip = random.below(8);
    if (--left) due = performance.now() + random.below(2000);
    else {
      left = 2;
      due = performance.now() + defaults.calm + 1500;
    }
  }
  /** Nothing is on its way: after the return everybody sees what he has seen, with the same question. */
  async function idle() {
    killing = true;
    await game.calm();
    const before = game.last(), views = game.screens.map(s => s.still);
    await fell(game, shoot(game.program.table), async () => { assert.equal(game.last().id, before.id); });
    // Only the fight that has waited for a phone, or its rest.
    const extra = game.since(before.id).map(r => r.action).filter(a => a !== 'link');
    assert.deepEqual(extra, [], 'Стол сам что-то сделал');
    same(game.screens, views);
    kept(game, before);
    look(before);
    await notes.check();
    counts.idle++;
    done();
  }
  game.asked = async prompt => {
    if (!now('shield')) return;
    await idle();
    assert.equal(game.mira.view.prompts?.find(p => p.to === game.mira.id)?.id, prompt.id, 'Вопрос другой');
  };
  game.killer = async (screen, cmd, tag) => {
    const kind = plan[0];
    if (!now(kind) || kind === 'shield' || fits[kind] && !fits[kind].includes(tag) || skip-- > 0) return undefined;
    if (kind === 'idle') {
      await idle();
      return screen.send(cmd);
    }
    killing = true;
    const before = game.last(), pid = game.program.table, after = kind === 'ack' || kind === 'chain' || random.below(2);
    const wait = kind === 'ack' ? 0 : random.next() * (kind === 'chain' ? 20 : 10);
    let at, ack;
    const answered = new Promise(done => { ack = done; });
    const reply = screen.send(cmd, () => {
      // Before anything else that is in the line already can be heard.
      if (kind === 'ack') at = shoot(pid);
      ack();
    });
    if (after) await answered;
    if (!at) {
      for (const end = performance.now() + wait; performance.now() < end;) await breathe();
      at = shoot(pid);
    }
    const early = !screen.flight;
    let dead;
    await fell(game, at, async () => { dead = game.last(); });
    const answer = await reply;
    kept(game, before);
    kept(game, dead);
    look(dead);
    if (early) assert(dead.id > before.id || answer.type === 'reject', 'Подтверждённое не записано');
    const own = game.since(before.id).filter(r => r.action === cmd.type).length;
    if (answer.type === 'ack') assert(cmd.type === 'rest' || cmd.type === 'place' ? own >= 1 : own === 1, `Команда ${cmd.type} выполнена ${own} раз`);
    counts[answer.type === 'reject' ? 'refused' : early ? 'answered' : dead.id > before.id ? 'written' : 'unwritten']++;
    await notes.check();
    done();
    return answer;
  };
  while (plan.length) {
    await game.fight();
    await game.rest();
    lose(game.audit());
  }
  const { texts, resent } = await notes.stop();
  Object.assign(report, { fight: { at: where, ...counts, cut, rounds: game.rounds, rests: game.rests, shields: game.shields, commands: game.acked.length, texts, resent } });
  await finish(game);
}

// ── Saves ──

const autosaves = game => join(game.program.home, 'autosaves', 'home');
const points = folder => existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.point')) : [];
async function saves(game, cmd, path = '') {
  const url = game.program.origin + '/api/table/saves', id = game.gm.view.campaign.id;
  const res = await fetch(cmd ? url : url + path + (path.includes('?') ? '&' : '?') + 'game=' + id, { method: cmd ? 'POST' : 'GET', body: cmd && JSON.stringify({ game: id, ...cmd }),
    headers: { authorization: 'Bearer ' + game.gm.key, ...cmd && { 'content-type': 'application/json' } } });
  const body = await res.json();
  return { ok: res.ok, status: res.status, body };
}
async function save(game, name) {
  const { ok, body } = await saves(game, { kind: 'save', name });
  assert(ok, 'Сохранение не принято: ' + body.message);
  return body.info.rows.find(row => row.name === name);
}
const list = async game => (await saves(game)).body.rows;
/** Every copy opens. */
async function readable(game, rows) {
  for (const { id } of rows) {
    const { ok, body } = await saves(game, undefined, '/preview?id=' + id);
    assert(ok, 'Сохранение не читается: ' + body.message);
  }
}
/** A new map of noise: it does not shrink, so its copy takes a while. */
async function bigMap(game, size) {
  const height = size * 9 / 16, raw = { width: size, height, channels: 3 }, image = await sharp(randomBytes(size * height * 3), { raw }).png({ compressionLevel: 0 }).toBuffer();
  const { gm, program } = game;
  const res = await fetch(program.origin + '/api/table/maps', { method: 'POST', body: image,
    headers: { authorization: 'Bearer ' + gm.key, 'content-type': 'application/octet-stream' } });
  assert(res.ok, 'Карта не принята');
  const { id } = await res.json();
  await game.act(gm, () => ({ type: 'calibrate', asset: id, grid: { ...defaultGrid, cellPx: size / 16 }, revision: gm.view.mapRevision }));
  await game.lava();
}
/** The next file in the folder with such a name. */
function appears(folder, test) {
  mkdirSync(folder, { recursive: true });
  let watcher;
  const seen = new Promise(done => {
    watcher = watch(folder, (_, name) => { if (name && test(name)) done(name); });
  });
  return { seen, close: () => watcher.close() };
}
/** The watchman counts the falls in a row, and here they are not the matter. */
async function forget(game) {
  await game.program.stop();
  await game.program.open();
  await until(() => game.screens.every(s => s.ready), 'возвращение после обычной остановки', 30_000);
  await game.calm();
}

async function copy() {
  const game = await begin('copy');
  let interrupted = 0;
  for (let i = 0; i < 3; i++) {
    await game.fight(1);
    const before = (await list(game)).filter(row => row.kind !== 'step');
    await bigMap(game, 2560);
    const name = 'Своё ' + i, partial = appears(autosaves(game), file => file.endsWith('.partial')), pid = game.program.table;
    const asked = saves(game, { kind: 'save', name }).then(({ ok }) => ok, () => false);
    await partial.seen;
    await pause(random.below(60));
    const at = shoot(pid);
    partial.close();
    if (!await asked) interrupted++;
    await fell(game, at);
    const rows = await until(async () => {
      const rows = await list(game);
      return rows.some(row => row.name === name) && !game.gm.view.saved.busy && rows;
    }, 'отмеченное сохранение после запуска', 60_000);
    assert.equal(rows.filter(row => row.name === name).length, 1);
    for (const { id } of before) assert(rows.some(row => row.id === id), 'Прежняя копия пропала');
    await readable(game, rows);
    assert.deepEqual(readdirSync(autosaves(game)).filter(file => file.endsWith('.partial')), [], 'Остались обрывки');
    await forget(game);
  }
  report.copy = { interrupted };
  await finish(game);
}

/** What the players would notice first. */
function gist(snapshot) {
  const { scenes, activeId } = JSON.parse(snapshot), { initiative, turn, tokens, field } = scenes.find(s => s.id === activeId);
  return { round: initiative?.round, order: initiative?.order, turn, field: field?.map(({ uid, cells }) => [uid, cells]), tokens: tokens.map(({ id, x, y, health, slots, effects }) =>
    [id, x, y, health, slots?.levels, effects?.map(e => e.name)]).sort() };
}
async function back() {
  const game = await begin('return'), { gm, mira } = game, notes = diary(game);
  await game.turn(game.foe);
  for (let i = 0; i < 3; i++) await game.round();
  const then = game.last(), point = await save(game, 'Раунд 3');
  await game.round();
  const folder = autosaves(game), steps = ['sent', 'curtain', 'partial', 'copied', 'written', 'random', 'answer'], found = { present: 0, returned: 0 };
  for (const [i, step] of steps.entries()) {
    await game.round();
    // Something heavy to put into «Перед возвратом».
    if (step === 'partial' || step === 'random') await bigMap(game, 2560);
    await game.calm();
    const before = game.last(), pid = game.program.table, rows = await list(game);
    const curtain = until(() => mira.view.curtain, 'занавес', 30_000, 1);
    const partial = appears(folder, file => file.endsWith('.partial')), copied = appears(folder, file => file.endsWith('.point'));
    const asked = saves(game, { kind: 'return', id: point.id }).then(({ ok }) => ok, () => false);
    const written = () => until(() => game.last().action === 'return', 'возврат', 30_000, 1);
    curtain.catch(() => {});
    if (step === 'sent') await pause(random.below(5));
    if (step === 'curtain') await curtain;
    if (step === 'partial') await partial.seen;
    if (step === 'copied') await copied.seen;
    if (step === 'written') await written();
    if (step === 'random') await pause(random.below(400));
    if (step === 'answer') assert(await asked, 'Возврат отклонён');
    const at = shoot(pid);
    partial.close();
    copied.close();
    await asked;
    await fell(game, at);
    const last = game.read(db => db.prepare("SELECT id, action, snapshot FROM journal WHERE action IN ('return', 'returning') OR id=? ORDER BY id DESC LIMIT 1").get(before.id));
    const returned = last.action === 'return' && last.id > before.id;
    assert.deepEqual(gist(String(last.snapshot)), gist(returned ? then.snapshot : before.snapshot), 'После убийства на шаге «' + step + '» ни нынешняя игра, ни точка возврата');
    if (step === 'answer' || step === 'written') assert(returned, 'Записанный возврат пропал');
    found[returned ? 'returned' : 'present']++;
    // The present game has become a save, and nothing that was there has gone.
    await until(() => !gm.view.saved.busy, 'копии после запуска', 60_000);
    const now = await list(game);
    for (const { id } of rows) assert(now.some(row => row.id === id), 'Прежняя копия пропала');
    if (returned) assert(now.some(row => row.kind === 'return' && row.row >= before.id || row.row === before.id), 'Нет сохранения «Перед возвратом»');
    await notes.check();
    // Begun and not written: the present game, and the players and the TV see nothing of it. A written return, or one that has
    // not begun, leaves the curtain as it was before the button, that is up.
    const begun = last.action === 'returning', where = 'После убийства на шаге «' + step + '»';
    if (step === 'curtain' || step === 'partial' || step === 'copied') assert(begun, where + ' возврат уже не «начат и не записан»');
    for (const screen of [gm, game.tv, mira]) assert.equal(!!screen.view.curtain, begun, `${where} ${screen.name}: занавес ${begun ? 'пропал' : 'остался'}`);
    if (begun) assert.equal(game.tv.view.tokens.length, 0, where + ' на ТВ видны фигуры под занавесом');
    // The GM raises the curtain and plays on.
    if (gm.view.curtain) await game.act(gm, () => ({ type: 'curtain', closed: false }));
    await game.answers();
    if (i % 2) await forget(game);
  }
  assert((await saves(game, { kind: 'return', id: point.id })).ok, 'Возврат после убийств отклонён');
  await game.calm();
  assert.deepEqual(gist(game.last().snapshot), gist(then.snapshot));
  await notes.stop();
  report.return = found;
  await finish(game);
}

async function watchman() {
  const game = await begin('watchman');
  await game.fight(2);
  await game.turn(game.foe);
  await game.calm();
  const before = game.last(), views = game.screens.map(s => s.still), started = performance.now();
  const lives = await game.program.behead();
  // The GM does not wait and starts it again at once.
  const again = game.program.open();
  await until(() => !lives(), 'стол без сторожа закрылся', 40_000);
  report.orphanMs = Math.round(performance.now() - started);
  await again;
  await until(() => game.screens.every(s => s.ready && s.since > started && !s.flight), 'возвращение ко второму сторожу', 60_000);
  await game.calm();
  assert.deepEqual(game.since(before.id).map(r => r.action).filter(a => a !== 'link'), []);
  kept(game, before);
  same(game.screens, views);
  await until(async () => (await list(game)).some(row => row.kind === 'closed'), 'сохранение при закрытии');
  await game.fight(2);
  await finish(game);
}

// ── Disks ──

const health = ({ origin }) => fetch(origin + '/api/health').then(async res => ({ status: res.status, repair: (await res.json()).repair }), () => ({}));
/** The page in place of a table that does not open, when it has this button. */
async function repairPage(program, act) {
  await until(async () => (await health(program)).repair, 'страница починки', 60_000, 50);
  const shown = performance.now(), html = await until(async () => {
    const html = await fetch(program.origin + '/gm').then(res => res.text());
    return html.includes(`data-act="${act}"`) && html;
  }, 'кнопка на странице починки', 30_000, 200);
  return { html, shown, async press(act, id) {
    const key = html.match(/data-key="([0-9a-f]+)"/)[1];
    const res = await fetch(program.origin + '/api/repair', { method: 'POST', body: JSON.stringify({ key, act, id }), headers: { origin: program.origin } });
    assert.equal(res.status, 202, 'Кнопка починки не нажалась');
    await until(async () => (await health(program)).status === 200, 'стол после починки', 60_000, 50);
  } };
}

/** Not 20 MB but more: the program writes no copies where fewer than 64 MiB are free. */
async function disk() {
  const home = scratch(tmpdir(), 'vtt-kill-disk-'), place = join(home, 'disk');
  mkdirSync(place);
  try { execFileSync('mount', ['-t', 'tmpfs', '-o', 'size=120m', 'tmpfs', place], { stdio: 'pipe' }); }
  catch {
    report.disk = 'пропущено: нет прав на mount';
    return;
  }
  mounts.add(place);
  const game = await begin('disk', place), { gm, ivar } = game, filler = join(place, 'filler');
  await game.fight(2);
  await save(game, 'До беды');
  await until(() => !gm.view.saved.busy, 'копии');
  const fd = openSync(filler, 'w'), block = Buffer.alloc(1 << 20, 1);
  /** To the last byte. */
  function fill() {
    for (const size of [block.length, 4096]) try { for (;;) writeSync(fd, block, 0, size); } catch (error) { assert.equal(error.code, 'ENOSPC'); }
  }
  const heal = () => ({ type: 'health', id: ivar.id, revision: gm.token(ivar.id).healthRevision ?? 0, change: { kind: 'damage', amount: 1 } });
  let refused, before;
  for (let i = 0; !refused; i++) {
    assert(i < 2000, 'Полный диск не заметен');
    fill();
    await game.calm();
    before = { row: game.last(), hp: gm.token(ivar.id).health.current };
    const cmd = heal(), reply = await gm.send({ ...cmd, requestId: crypto.randomUUID() });
    if (reply.type === 'reject') refused = reply.reason;
    else {
      await game.calm();
      assert.equal(gm.token(ivar.id).health.current, before.hp - 1);
    }
  }
  assert.equal(refused, 'save');
  await until(() => gm.view.saved.bad?.startsWith('Последнее действие не записалось'), 'красная отметка');
  await game.calm();
  assert.equal(game.last().id, before.row.id);
  assert.equal(gm.token(ivar.id).health.current, before.hp);
  assert.equal(game.read(db => db.prepare('PRAGMA integrity_check').get().integrity_check), 'ok');
  const { ok, body } = await saves(game, { kind: 'save', name: 'Не поместится' });
  assert(!ok && /диск|мест/.test(body.message), 'Отказ в сохранении без причины');
  // Fallen now, the table cannot open. The page says why and offers to try again, and nothing is lost.
  shoot(game.program.table);
  const page = await repairPage(game.program, 'retry');
  assert.match(page.html, /Освободите место на диске/);
  closeSync(fd);
  rmSync(filler);
  await page.press('retry');
  await until(() => game.screens.every(s => s.ready && s.since > page.shown && !s.flight), 'возвращение на освобождённый диск', 60_000);
  await game.calm();
  kept(game, before.row);
  assert.equal(gm.token(ivar.id).health.current, before.hp);
  game.rows.clear();
  game.lastRow = game.last().id;
  game.acked = [];
  game.burns = 0;
  await game.act(gm, heal);
  assert.equal(gm.token(ivar.id).health.current, before.hp - 1, 'Освободили место, а игра не идёт');
  await save(game, 'После беды');
  // This disk never has a gigabyte, and the mark goes on saying so.
  await until(() => gm.view.saved.bad?.startsWith('Осталось'), 'отметка о беде ушла', 90_000);
  await readable(game, await list(game));
  await game.fight(2);
  await finish(game);
  execFileSync('umount', [place]);
  mounts.delete(place);
  report.disk = 'пройдено';
}

async function second() {
  const game = await begin('second'), stick = scratch(tmpdir(), 'vtt-kill-stick-'), away = stick + '-away', { gm } = game;
  await bigMap(game, 2560);
  await save(game, 'Первое');
  const state = async () => (await saves(game)).body.second?.state;
  assert((await saves(game, { kind: 'second', path: stick })).ok, 'Вторая папка не принята');
  await until(async () => await state() === 'ok', 'первый проход', 60_000, 50);
  const [table] = readdirSync(join(stick, 'DndVtt-автокопии')), far = join('DndVtt-автокопии', table, 'home');
  // A new map, so that something heavy is on its way when the stick goes.
  await bigMap(game, 2560);
  const writing = appears(join(stick, far), () => true);
  await save(game, 'Второе');
  await writing.seen;
  await pause(random.below(20));
  renameSync(stick, away);
  writing.close();
  await until(async () => await state() === 'lost', 'папка пропала', 90_000, 50);
  await game.fight(1);
  await save(game, 'Без флешки');
  assert.match(gm.view.saved.bad, /^Вторая папка/, 'О пропавшей папке не сказано');
  assert(!existsSync(stick), 'Стол завёл папку на месте пропавшей');
  renameSync(away, stick);
  await until(async () => await state() === 'ok', 'папка вернулась', 100_000, 100);
  const own = (await list(game)).filter(row => row.kind !== 'auto').map(row => row.id), there = new Set(points(join(stick, far)).map(name => basename(name, '.point')));
  for (const id of own) assert(there.has(id), 'Недостающее не докопировано');
  assert(!readdirSync(join(stick, far)).some(name => name.endsWith('.partial')), 'Остались обрывки');
  report.second = 'пройдено';
  await finish(game);
}

/** The middle of the file is zeros while the game goes on. */
async function damage() {
  const game = await begin('damage'), { program, gm, screens } = game;
  // Until the most of it has gone from the WAL into the file itself.
  while (statSync(program.file).size < 3_000_000) await game.fight(4);
  await save(game, 'Последнее');
  await until(() => !gm.view.saved.busy, 'копия');
  const { size } = statSync(program.file), zeros = Buffer.alloc(Math.floor(size / 2 / 4096) * 4096), fd = openSync(program.file, 'r+');
  writeSync(fd, zeros, 0, zeros.length, Math.floor(size / 4 / 4096) * 4096);
  closeSync(fd);
  // Whatever is asked first, a command or a copy, has to notice it.
  const started = performance.now();
  await until(async () => {
    if ((await health(program)).repair) return true;
    void saves(game, { kind: 'save' }).catch(() => {});
    if (gm.ready && !gm.flight) void gm.send({ type: 'health', id: game.ivar.id, revision: gm.token(game.ivar.id).healthRevision ?? 0, change: { kind: 'damage', amount: 1 } });
  }, 'страница починки', 60_000, 300);
  const at = Math.round(performance.now() - started), { html, shown, press } = await repairPage(program, 'copy');
  await press('copy', html.match(/data-act="copy" data-id="([0-9a-f]+)"/)[1]);
  await until(() => screens.every(s => s.ready && s.since > shown && !s.flight), 'возвращение после починки', 30_000);
  await game.calm();
  const mended = Math.round(performance.now() - shown);
  assert(mended < 60_000, 'Починка дольше минуты');
  assert.equal(game.read(db => db.prepare('PRAGMA integrity_check').get().integrity_check), 'ok');
  assert(readdirSync(join(program.home, 'damaged')).length > 0, 'Испорченный файл не отложен');
  assert.equal(gm.view.tokens.length, 5, 'Не все на поле');
  game.rows.clear();
  game.lastRow = game.last().id;
  game.acked = [];
  game.burns = 0;
  if (gm.view.curtain) await game.act(gm, () => ({ type: 'curtain', closed: false }));
  await game.fight(2);
  await game.rest();
  report.damage = { noticedMs: at, mendedMs: mended };
  await finish(game);
}

const parts = { kills, copy, return: back, watchman, disk, second, damage };
try {
  for (const name of values.only?.split(',') ?? Object.keys(parts)) await parts[name]();
  console.log(JSON.stringify(report));
} catch (error) {
  console.error('--seed ' + seed);
  console.error(error);
  for (const { program } of opened) if (program.errors) console.error('Окно программы:', program.errors.slice(-3000));
  console.error(JSON.stringify(report));
  process.exitCode = 1;
} finally {
  for (const game of opened) {
    game.close();
    game.program.end();
  }
  for (const place of mounts) {
    await pause(3000);
    try { execFileSync('umount', [place]); } catch { console.error('Остался временный диск, снимите его umount.'); }
  }
}
process.exit();
