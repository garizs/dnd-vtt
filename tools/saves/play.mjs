// The program, its screens and a fight without an end for kill.mjs. Everything here talks to the table from outside,
// as a browser does. The database is only read.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { replyLimit } from '../../packages/web/src/table/reply-limit.ts';
import { monsterDetails } from '../../packages/server/src/srd/catalog.ts';
import { colors } from '../../packages/shared/src/table/protocol.ts';

const start = join(import.meta.dirname, '../../packages/desktop/src/start.mjs');
export const sha = text => createHash('sha256').update(text).digest('hex');

/** A small generator with a seed, so a run can be repeated. */
export function chance(seed) {
  let n = seed >>> 0;
  const next = () => {
    n = n + 0x6d2b79f5 >>> 0;
    let t = Math.imul(n ^ n >>> 15, 1 | n);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 2 ** 32;
  };
  return {
    next, below: limit => Math.floor(next() * limit),
    shuffle(list) {
      const rows = [...list];
      for (let i = rows.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [rows[i], rows[j]] = [rows[j], rows[i]];
      }
      return rows;
    },
  };
}

export async function until(check, what, ms = 20_000, every = 5) {
  for (const end = performance.now() + ms; ;) {
    const result = await check();
    if (result) return result;
    if (performance.now() > end) throw Error('Не дождались: ' + what);
    await pause(every);
  }
}

// ── The program ──

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** The watchman of the sources with his table, as the GM starts them. */
export class Program {
  lines = [];
  errors = '';
  constructor(home) { this.home = home; }
  async open(port = this.port ?? 0) {
    const from = this.lines.length;
    const child = this.watchman = spawn(process.execPath, [start, '--home', this.home, '--local', '--no-browser', '--port', String(port)],
      { stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: child.stdout }).on('line', line => this.lines.push(line));
    child.stderr.setEncoding('utf8').on('data', text => { this.errors += text; });
    this.closed = once(child, 'close').then(([code]) => code);
    this.origin = await until(() => {
      assert.equal(child.exitCode, null, 'Программа не открылась: ' + this.errors);
      return this.lines.slice(from).join('\n').match(/^Стол запущен\. .*(http:\/\/127\.0\.0\.1:\d+)$/m)?.[1];
    }, 'запуск стола', 60_000);
    this.port = Number(new URL(this.origin).port);
    return this;
  }
  get file() { return join(this.home, 'rehearsal.sqlite'); }
  get gmKey() { return JSON.parse(readFileSync(this.file + '.keys.json', 'utf8')).gm; }
  /** The child of our own watchman that is the table. undefined between a fall and the next start. */
  get table() {
    let rows = '';
    try { rows = execFileSync('ps', ['-o', 'pid=,args=', '--ppid', String(this.watchman.pid)], { encoding: 'utf8' }); } catch { /* It has no children now. */ }
    const row = rows.split('\n').find(line => line.includes('table.mjs'));
    return row && Number.parseInt(row, 10);
  }
  /** Ends with everything written, as Ctrl+C does. */
  async stop() {
    this.watchman.stdin.end();
    assert.equal(await this.closed, 0, 'Программа закрылась с ошибкой: ' + this.errors);
  }
  /** The watchman alone. The table has to notice it and to leave by itself. */
  async behead() {
    const { table } = this;
    this.watchman.kill('SIGKILL');
    await this.closed;
    return () => alive(table);
  }
  /** After a failure. Without its watchman the table closes by itself. */
  end() { this.watchman?.kill('SIGKILL'); }
}

// ── The screens ──

/** What belongs to this moment of the line or of the disk and not to the game. */
const passing = new Set(['saved', 'restarted', 'online', 'links', 'trail', 'impacts', 'outcome', 'signal', 'arrival', 'leveled', 'undone', 'hold', 'without', 'campaigns']);
const still = view => JSON.stringify(view, (key, value) => passing.has(key) ? undefined : value);

/** A screen that behaves as web/src/table/connection.ts: it comes back by itself and sends the unanswered command once more
 * with the same number. */
export class Screen {
  view; flight; connected = false; ready = false; over = false;
  attempts = 0; unopened = 0; frames = 0; repeats = 0;
  /** Words that must never come here. */
  secrets = [];
  leaked = 0;
  constructor(origin, name, key) {
    this.origin = origin;
    this.name = name;
    this.key = key;
    this.phone = name !== 'ГМ' && name !== 'ТВ';
    this.connect();
  }
  connect() {
    clearTimeout(this.timer);
    const ws = this.ws = new WebSocket(this.origin.replace('http:', 'ws:') + '/api/table');
    let waits = !!this.key;
    if (this.phone) this.limit(this.connected || this.key || this.flight ? Math.min(1250 * 2 ** this.unopened++, 6000) : 12_000);
    ws.onopen = () => {
      if (this.ws !== ws) return;
      clearTimeout(this.timeout);
      this.unopened = 0;
      if (this.key) {
        if (this.phone) this.limit(1500);
        ws.send(JSON.stringify({ type: 'login', key: this.key }));
      } else if (this.flight) this.transmit(ws);
    };
    ws.onmessage = ({ data }) => {
      if (this.ws !== ws) return;
      this.frames++;
      if (this.secrets.some(word => data.includes(word))) this.leaked++;
      const message = JSON.parse(data);
      if (message.type === 'view') {
        clearTimeout(this.timeout);
        waits = false;
        this.view = message.view;
        this.connected = true;
        if (!this.ready) {
          this.ready = true;
          this.since = performance.now();
        }
        this.attempts = 0;
        if (this.flight && this.flight.ws !== ws) {
          this.repeats++;
          this.transmit(ws);
        }
        this.seen?.();
      } else if (message.type === 'reject' && ['login', 'taken', 'campaign'].includes(message.reason)) {
        this.lost = message.reason;
      } else if (message.type === 'ack' && waits) {
        if (message.key) this.key = message.key;
      } else if (message.type === 'ack' || message.type === 'reject') {
        if (message.drag) {
          this.heard?.();
          return;
        }
        if (message.key) this.key = message.key;
        clearTimeout(this.timeout);
        const { flight } = this;
        if (!flight || flight.ws !== ws) return;
        this.flight = undefined;
        flight.answered?.(message);
        flight.done(message);
      }
    };
    ws.onclose = () => { if (this.ws === ws) this.failure(); };
  }
  limit(ms) {
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => this.failure(), ms);
  }
  failure() {
    const { ws } = this;
    this.ws = undefined;
    this.ready = false;
    clearTimeout(this.timeout);
    ws?.close();
    if (!this.over) this.timer = setTimeout(() => this.connect(), Math.min(300 * 2 ** this.attempts++, 2500));
  }
  transmit(ws) {
    this.flight.ws = ws;
    if (this.phone) this.limit(replyLimit(this.connected, this.flight.frame.length));
    ws.send(this.flight.frame);
  }
  /** answered hears the answer before anything else can happen. */
  send(cmd, answered) {
    assert(!this.flight, this.name + ' ещё ждёт ответа');
    return new Promise(done => {
      const entry = cmd.type === 'join';
      this.flight = { frame: JSON.stringify({ ...cmd, ...!entry && { context: this.view.locationId, requestId: cmd.requestId ?? randomUUID() } }), answered, done };
      if (this.ws?.readyState === WebSocket.OPEN && (this.ready || entry)) this.transmit(this.ws);
    });
  }
  /** Asks for nothing and is answered in turn. false: the line has been lost meanwhile. */
  async probe() {
    const { ws } = this;
    let heard = false;
    this.heard = () => { heard = true; };
    ws.send(JSON.stringify({ type: 'drag', id: null, context: this.view.locationId }));
    await until(() => heard || this.ws !== ws, 'ответ стола', 20_000, 1);
    return heard;
  }
  get still() { return still(this.view); }
  get id() { return this.view.self; }
  token(id = this.id) { return this.view.tokens.find(t => t.id === id); }
  close() {
    this.over = true;
    clearTimeout(this.timer);
    clearTimeout(this.timeout);
    this.ws?.close();
    this.ws = undefined;
  }
}

// ── The heroes ──

const stats = { str: 1, dex: 3, con: 2, int: 0, wis: 4, cha: 0 };
const spell = { classId: 'cleric', resourceId: null, fixedSlot: null, ritual: false, ritualOnly: false, concentration: false, feature: null, attack: null, save: null };
const hero = (characterId, name, more) => ({
  version: 1, characterId, name, level: 5, ac: 13, speed: 30, initiative: 3, hp: { current: 900, max: 999, temp: 0 },
  slots: { max: [4, 3, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, pact: { level: 1, max: 2, used: 0 },
  resources: [{ id: 'reserve', max: 1, used: 0, reset: 'short', unlimited: false }], checks: stats, saves: stats, mods: stats,
  skills: { acrobatics: 3, 'animal-handling': 4, arcana: 0, athletics: 1, deception: 0, history: 0, insight: 4, intimidation: 0,
    investigation: 0, medicine: 4, nature: 0, perception: 4, performance: 0, persuasion: 0, religion: 0, 'sleight-of-hand': 3, stealth: 3, survival: 4 },
  attacksPerAction: 1, concentration: null, attacks: [], abilities: [], spells: [],
  inventory: [{ uid: 'arrows', baseId: null, magicId: null, custom: { name: 'Стрелы', desc: 'Обычные' }, qty: 900_000, equipped: false, attuned: false }],
  money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 100, ...more,
});
const mira = hero('mira', 'Мира', { spells: [{ ...spell, id: 'shield', level: 1, economy: 'reaction' }, { ...spell, id: 'bless', level: 1, economy: 'action', concentration: true }] });
const lev = hero('lev', 'Лев', { ac: 16, attacks: [{ id: 'bow', toHit: 9, critFrom: 20, offHand: false, damageType: 'piercing',
  range: { normal: 150, long: 600 }, damage: '1d8+4', magical: true }] });

const sheets = { mira, lev };

/** The numbers of the hero now, as his sheet shows them. */
function profileNow(phone, base) {
  const { sheet } = phone.view, token = phone.token(), used = Array(9).fill(0);
  for (const row of token.slots.levels) used[row.level - 1] = row.max - row.current;
  return { ...base, hp: { current: token.health.current, max: token.health.max, temp: token.health.temp }, slots: { max: base.slots.max, used },
    pact: sheet.pact, resources: sheet.resources, inventory: sheet.inventory, money: sheet.money, xp: sheet.xp, concentration: sheet.concentration };
}

// ── The game ──

/** What may be asked again with fresh numbers: somebody else has been faster, or the fight waits for a phone. */
const again = new Set(['stale', 'waiting', 'answer', 'pending', 'paused', 'access']);

export class Game {
  acked = [];
  /** What the journal has got since the game began, by the kind of the command. */
  rows = new Map(); lastRow = 0;
  rounds = 0; fights = 0; rests = 0; burns = 0; shields = 0;
  constructor(program, random) {
    this.program = program;
    this.random = random;
  }
  get screens() { return [this.gm, this.tv, ...this.phones]; }
  read(run) {
    const db = new DatabaseSync(this.program.file, { readOnly: true, timeout: 5000 });
    try { return run(db); } finally { db.close(); }
  }
  /** The last row of the journal, and its state. */
  last() {
    return this.read(db => {
      const { id, action, snapshot } = db.prepare('SELECT id, action, snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
      return { id: Number(id), action: String(action), snapshot: String(snapshot), hash: sha(String(snapshot)) };
    });
  }
  /** What has been written since this row. */
  since(row) {
    return this.read(db => db.prepare('SELECT id, action FROM steps WHERE id>? ORDER BY id').all(row).map(({ id, action }) => ({ id: Number(id), action: String(action) })));
  }
  /** Rows are thinned out when they are older than the last 200, so they are counted on the way. */
  count() {
    for (const { id, action } of this.since(this.lastRow)) {
      assert.equal(id, this.lastRow + 1, 'В журнале пропала строка');
      this.rows.set(action, (this.rows.get(action) ?? 0) + 1);
      this.lastRow = id;
    }
  }
  /** Every confirmed command has its receipt, and every command is in the journal once. Returns what is lost. */
  audit() {
    this.count();
    const sent = Map.groupBy(this.acked, row => row.type);
    for (const [type, rows] of sent) {
      // The lava strikes under the same name as the command that has put it there. The table itself also writes the
      // steps of a rest, when the phones come and go.
      const written = (this.rows.get(type) ?? 0) - (type === 'place' ? this.burns : 0);
      if (type === 'rest') assert(written >= rows.length, 'Отдых: в журнале меньше подтверждённого');
      else assert.equal(written, rows.length, 'В журнале «' + type + '» не столько же раз, сколько подтверждено');
    }
    return this.read(db => {
      const receipt = db.prepare('SELECT 1 FROM receipts WHERE key=?');
      return this.acked.filter(({ actor, id }) => !receipt.get(sha(actor + ':' + id))).map(({ type }) => type);
    });
  }

  /** One command of a screen. make is asked again when the table has moved on. tag tells a killer what is going on. */
  async act(screen, make, tag = 'fight') {
    for (let tries = 0; ; tries++) {
      const cmd = await make();
      if (!cmd) return undefined;
      const requestId = cmd.type === 'act' || cmd.type === 'cast' ? cmd.operation : randomUUID(), sent = { ...cmd, requestId };
      const reply = await this.killer?.(screen, sent, tag) ?? await screen.send(sent);
      if (reply.type === 'ack') {
        this.acked.push({ actor: screen.phone ? screen.id : 'gm', id: requestId, type: cmd.type });
        if (this.acked.length % 100 === 0) this.count();
        await this.calm();
        return reply;
      }
      assert(again.has(reply.reason) && tries < 100, `${screen.name}, ${cmd.type}: отказ ${reply.reason}`);
      await pause(tries < 5 ? 10 : 100);
    }
  }
  /** Everybody has been shown the last step. The table sends all the frames of a step at once and hears nobody meanwhile, so an
   * answer to the master that comes after it means that they are all here. */
  async calm() {
    for (let answered = false; !answered;) {
      await until(() => this.screens.every(s => s.ready && s.ws?.readyState === WebSocket.OPEN), 'все экраны на связи');
      answered = await this.gm.probe();
    }
    await pause(1);
    await pause(1);
  }

  async open() {
    const { origin, gmKey } = this.program;
    this.gm = new Screen(origin, 'ГМ', gmKey);
    await until(() => this.gm.ready, 'вход мастера');
    this.tv = new Screen(origin, 'ТВ', this.gm.view.displayKey);
    this.phones = [];
    await until(() => this.tv.ready, 'вход ТВ');
    const { gm } = this, code = gm.view.invite.slice(-4);
    this.count();
    for (const { id } of [...gm.view.tokens]) await this.act(gm, () => ({ type: 'remove', id }));
    for (const [i, name] of ['Мира', 'Лев', 'Ивар'].entries()) {
      const profile = [mira, lev][i], phone = new Screen(origin, name);
      this.phones.push(phone);
      const reply = await phone.send({ type: 'join', code, name, speed: 30, color: colors[i], ...profile && { profile } });
      assert.equal(reply.type, 'ack', 'Вход: ' + reply.reason);
      await until(() => phone.ready, 'вход игрока');
      await this.calm();
    }
    [this.mira, this.lev, this.ivar] = this.phones;
    await this.act(gm, () => ({ type: 'health', id: this.ivar.id, revision: gm.token(this.ivar.id).healthRevision ?? 0, change: { kind: 'set', current: 500, max: 900, temp: 0 } }));
    if (gm.view.curtain) await this.act(gm, () => ({ type: 'curtain', closed: false }));
    // They have come to neighbouring cells, so everybody makes room first.
    for (const row of [7, 0]) for (const [i, phone] of this.phones.entries()) await this.put(phone.id, row ? 6 + i : 2, row || 4 + 2 * i);
    for (const [key, at] of [['foe', { x: 3, y: 4 }], ['runner', { x: 10, y: 2 }]]) {
      this[key] = (await this.act(gm, () => ({ ...monsterDetails('goblin').mob, type: 'add', hidden: false, at, hp: 9999 }))).id;
    }
    await this.lava();
    return this;
  }
  /** It goes away together with the map it lies on. */
  async lava() {
    const { gm } = this;
    if (gm.view.field?.length) return;
    await this.act(gm, () => ({ type: 'place', revision: gm.view.fieldRevision ?? 0, change: { kind: 'put', what: { preset: 'lava' }, cells: [11, 12, 13].map(x => ({ x, y: 2 })) } }));
  }
  async put(id, x, y) {
    await this.act(this.gm, () => {
      const from = this.gm.token(id);
      if (from.x !== x || from.y !== y) return { type: 'move', id, turn: this.gm.view.turn, relocate: true, from: { x: from.x, y: from.y }, at: { x, y } };
    });
  }

  // ── A fight ──
  async turn(id) {
    const { gm } = this;
    if (gm.view.turn !== id) await this.act(gm, () => ({ type: 'turn', id }));
  }
  /** Heroes answer for themselves: «Щит» or not, concentration by the dice of the table. */
  async answers() {
    const { gm } = this;
    for (let n = 0; gm.view.prompts?.length; n++) {
      assert(n < 50, 'Вопросы не кончаются');
      const { to, kind } = gm.view.prompts[0], phone = this.phones.find(p => p.id === to) ?? gm;
      const own = await until(() => phone.view.prompts?.find(q => q.to === to), 'вопрос на телефоне');
      const uses = own.choices.filter(c => !c.pass), pass = own.choices.find(c => c.pass);
      const choice = kind === 'response' && pass && this.random.below(5) > 1 ? pass : uses[this.random.below(uses.length)] ?? pass;
      if (kind === 'response') {
        this.shields++;
        await this.asked?.(own);
      }
      await this.act(phone, () => gm.view.prompts?.some(q => q.id === own.id)
        && { type: 'answerPrompt', id: to, prompt: own.id, choice: choice.id }, kind === 'response' ? 'answer' : 'save');
    }
  }
  async strike() {
    const { gm, foe, mira } = this;
    await this.act(gm, () => ({ type: 'turn', id: foe }));
    await this.act(gm, () => ({ type: 'creatureAttack', id: foe, target: mira.id, attack: 0, mode: 'normal', revision: gm.token(foe).actions?.revision ?? 0,
      initiativeRevision: gm.view.initiativeRevision, healthRevision: gm.token(mira.id).healthRevision ?? 0 }), 'strike');
    await this.answers();
  }
  /** Through three cells of lava, there or back. Each cell is a link of its own. */
  async walk() {
    const { gm, runner } = this;
    await this.act(gm, () => ({ type: 'turn', id: runner }));
    const { x } = gm.token(runner), to = x === 10 ? 14 : 10, way = Math.sign(to - x), hp = gm.token(runner).health.current;
    const before = this.lastEntry();
    await this.act(gm, () => ({ type: 'move', id: runner, turn: gm.view.turn, from: { x, y: 2 }, at: { x: to, y: 2 }, waypoints: [1, 2, 3].map(i => ({ x: x + i * way, y: 2 })),
      revision: gm.token(runner).actions?.revision ?? 0, initiativeRevision: gm.view.initiativeRevision, override: true }), 'chain');
    await until(() => gm.token(runner).x === to, 'конец пути через лаву');
    await this.calm();
    const burns = this.entries(before).filter(e => e.cause === 'place');
    assert.equal(burns.length, 3, 'Лава сработала не по разу на клетку');
    this.burns += burns.length;
    assert(gm.token(runner).health.current < hp, 'Лава не обожгла');
    await this.mend(runner);
  }
  /** The two goblins are here for the whole run: a quick machine plays a thousand rounds, and the arrows alone would finish one of them. */
  async mend(id) {
    const { gm } = this;
    if (gm.token(id).health.current < 1000) await this.act(gm, () => ({ type: 'health', id, revision: gm.token(id).healthRevision ?? 0, change: { kind: 'heal', amount: 9000 } }));
  }
  lastEntry() { return this.read(db => Number(db.prepare('SELECT max(id) id FROM log').get().id ?? 0)); }
  entries(after) { return this.read(db => db.prepare('SELECT event FROM log WHERE id>? ORDER BY id').all(after).map(row => JSON.parse(String(row.event)))); }

  heroCommand(phone) {
    return { id: phone.id, operation: randomUUID(), revision: phone.view.sheet.revision, initiativeRevision: phone.view.initiative?.revision ?? null,
      slotRevision: phone.token().slots.revision, actionRevision: phone.token().actions?.revision ?? 0 };
  }
  async bless() {
    const { gm, mira, lev, ivar } = this;
    if (!mira.token().slots.levels[0].current) {
      await this.act(gm, () => ({ type: 'slots', id: mira.id, revision: gm.token(mira.id).slots.revision, change: { kind: 'restoreAll' } }));
    }
    await this.turn(mira.id);
    await this.act(mira, () => ({ ...this.heroCommand(mira), type: 'cast', label: 'Благословение', targets: [lev.id, ivar.id],
      request: { spellId: 'bless', classId: 'cleric', resourceId: null, source: 'spellcasting:1', ritual: false } }), 'cast');
    for (const { operation } of [...gm.view.casts ?? []]) await this.act(gm, () => ({ type: 'resolveCast', operation, show: false, revision: gm.view.areaRevision ?? 0 }));
    await this.act(gm, () => ({ type: 'effect', change: { kind: 'add', targets: [lev.id, ivar.id], what: { known: 'bless' }, from: mira.id, concentration: true } }));
  }
  async shoot() {
    const { lev, foe } = this;
    await this.turn(lev.id);
    await this.act(lev, () => ({ ...this.heroCommand(lev), type: 'act', request: { kind: 'attack', attackId: 'bow' }, aim: { target: foe, mode: 'normal' } }));
    await this.answers();
    await this.mend(foe);
    await this.act(lev, () => ({ type: 'inventory', id: lev.id, revision: lev.view.sheet.revision, money: lev.view.sheet.money,
      inventory: lev.view.sheet.inventory.map(i => i.uid === 'arrows' ? { ...i, qty: i.qty - 1 } : i) }), 'things');
  }
  /** A step of the hero, and a hit the GM names himself: the sum has to be exact. */
  async ivarMoves() {
    const { gm, ivar } = this;
    await this.turn(ivar.id);
    await this.act(ivar, () => {
      const { x, y, actions } = ivar.token();
      return { type: 'move', id: ivar.id, turn: ivar.view.turn, from: { x, y }, at: { x: x === 2 ? 3 : 2, y }, revision: actions?.revision ?? 0, initiativeRevision: ivar.view.initiative.revision };
    });
    const { current } = gm.token(ivar.id).health, change = current < 100 ? { kind: 'heal', amount: 700 } : { kind: 'damage', amount: 3 };
    await this.act(gm, () => ({ type: 'health', id: ivar.id, revision: gm.token(ivar.id).healthRevision ?? 0, change }), 'damage');
    assert.equal(gm.token(ivar.id).health.current, change.kind === 'heal' ? current + 700 : current - 3, 'Урон прошёл не один раз');
  }
  async askSave() {
    const { gm, lev } = this;
    await this.act(gm, () => ({ type: 'askCheck', ids: [lev.id], save: 'dex', dc: 12, secret: false }));
    await this.answers();
  }
  async round() {
    const steps = [() => this.strike(), () => this.strike(), () => this.walk(), () => this.shoot(), () => this.ivarMoves(), () => this.askSave()];
    if (this.rounds % 3 === 0) steps.push(() => this.bless());
    for (const step of this.random.shuffle(steps)) await step();
    const { round } = this.gm.view.initiative;
    // The one whose turn it is now hands it on until the round is over.
    while (this.gm.view.initiative.round === round) await this.act(this.gm, () => ({ type: 'advance', id: this.gm.view.turn, revision: this.gm.view.initiative.revision }));
    await this.answers();
    this.rounds++;
  }
  async fight(rounds = 12) {
    await this.turn(this.foe);
    while (this.gm.view.initiative.round <= rounds) await this.round();
    await this.act(this.gm, () => ({ type: 'turn', id: null }));
    this.fights++;
  }

  // ── Between the fights ──
  /** The short rest: a call, an agreement, a hit die, a choice, and the end for all at once. */
  async rest() {
    const { gm, mira, lev, ivar } = this, rest = () => gm.view.rest;
    const ask = (phone, change) => this.act(phone, () => ({ type: 'rest', id: phone.id, change: { ...change, ...change.kind !== 'call' && { rest: rest().id } } }), 'rest');
    await ask(mira, { kind: 'call', what: 'short' });
    // A lost phone is not waited for: the table may have begun without it.
    for (const phone of [lev, ivar]) if (rest().heroes.find(h => h.id === phone.id).state === 'wait') await ask(phone, { kind: 'join' });
    await until(() => rest()?.phase === 'rest', 'начало отдыха');
    const { id } = rest(), hp = gm.token(mira.id).health.current;
    const going = () => rest()?.id === id && rest().phase === 'rest';
    await ask(mira, { kind: 'die', die: 8 });
    const thrown = () => mira.view.rest.dice.reduce((sum, { face }) => sum + face + stats.con, 0);
    const result = (phone, base, heal, done) => this.act(phone, () => {
      if (!going()) return undefined;
      const now = profileNow(phone, base), token = phone.token();
      return { type: 'rest', id: phone.id, change: { kind: 'result', rest: id, done, result: { own: '{"hitDiceUsed":{"8":1}}',
        base: { sheet: phone.view.sheet.revision, health: token.healthRevision ?? 0, slots: token.slots.revision },
        profile: { ...now, hp: { ...now.hp, current: Math.min(now.hp.max, now.hp.current + heal) }, pact: { ...now.pact, used: 0 }, resources: now.resources.map(r => ({ ...r, used: 0 })) } } } };
    }, 'rest');
    await result(mira, sheets.mira, thrown(), false);
    await result(mira, sheets.mira, thrown(), true);
    await result(lev, sheets.lev, 0, true);
    if (going()) await this.act(ivar, () => going() && { type: 'rest', id: ivar.id, change: { kind: 'result', rest: id, result: { heal: 0 }, done: true } }, 'rest');
    await until(() => rest()?.id !== id || rest().phase === 'over', 'конец отдыха');
    await this.calm();
    assert(gm.token(mira.id).health.current > hp, 'Отдых не вернул хиты');
    assert.equal(mira.view.sheet.rests.filter(r => r.id === id).length, 1, 'Отдых записан не один раз');
    // The next one is another rest, and the hit points must not reach the top.
    await this.act(gm, () => ({ type: 'health', id: mira.id, revision: gm.token(mira.id).healthRevision ?? 0, change: { kind: 'set', current: 700, max: 999, temp: 0 } }));
    this.rests++;
  }
  close() { for (const screen of this.screens) screen?.close(); }
}

