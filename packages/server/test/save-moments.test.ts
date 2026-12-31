import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import type { RestChange } from '@vtt/shared/table/rest.ts';
import type { SaveAbout } from '@vtt/shared/table/saves.ts';
import { GameLog } from '../src/game-log.ts';
import { journal, thin } from '../src/journal.ts';
import { loadCampaign, type Campaign } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { createPlayClock } from '../src/play-clock.ts';
import { createTables } from '../src/schema.ts';
import { answer } from './battle-play.ts';
import { battle, profile, token } from './battle-fixture.ts';
import { ack, database, setup } from './table-fixture.ts';

afterEach(() => { vi.useRealTimers(); });

function read<T>(path: string, run: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return run(db); } finally { db.close(); }
}
const steps = (path: string) => read(path, db => db.prepare('SELECT * FROM steps ORDER BY id').all()
  .map(row => ({ id: Number(row.id), action: String(row.action), played: Number(row.played), log: Number(row.log),
    about: JSON.parse(String(row.about)) as SaveAbout })));
/** A mark leaves its table as soon as the copy is ready, so the test writes down each of them. */
function noted() {
  const path = database(), db = new DatabaseSync(path);
  createTables(db, true);
  db.exec(`CREATE TABLE noted (id INTEGER PRIMARY KEY, row INTEGER, kind TEXT);
    CREATE TRIGGER note AFTER INSERT ON marks BEGIN INSERT INTO noted (row, kind) VALUES (NEW.row, NEW.kind); END`);
  db.close();
  return path;
}
const marks = (path: string) => read(path, db => db.prepare('SELECT row, kind FROM noted ORDER BY id').all()
  .map(row => [String(row.kind), Number(row.row)] as const));
const kinds = (path: string) => marks(path).map(([kind]) => kind);
const snapshot = (path: string, row: number): Campaign =>
  read(path, db => JSON.parse(String(db.prepare('SELECT snapshot FROM journal WHERE id=?').get(row)!.snapshot)));
const last = (path: string) => steps(path).at(-1)!;
/** The marks the command has left, with the row before it and its own. */
async function marked(path: string, command: () => Promise<unknown>) {
  const before = marks(path).length, was = last(path).id;
  await command();
  return { before: was, after: last(path).id, marks: marks(path).slice(before) };
}
const shownFight = (campaign: Campaign) => {
  const scene = campaign.scenes.find(s => s.id === campaign.activeId)!;
  return !!(scene.initiative || scene.initiativeCall);
};
/** Время идёт и само, на нём запускается сервер, а проматывается вместе с часами компьютера. */
const clockwork = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true, now: Date.parse('2026-12-24T18:00:00') });
const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
const minutes = (ms: number) => Math.round(ms / 60_000);

it('перед боем отмечена строка до команды, конец боя — сама строка; обычный бой отметок не ставит', async () => {
  const path = noted(), { gm, hero, foe, turn, strike, step, settle } = await battle({ path });
  const start = await marked(path, () => turn(hero));
  expect(start.marks).toEqual([['fight', start.before]]);
  expect(shownFight(snapshot(path, start.before))).toBe(false);
  expect((await marked(path, async () => { await turn(foe); await settle(); ack(await strike()); await settle(); await turn(hero); await settle(); ack(await step()); await settle(); })).marks).toEqual([]);
  const end = await marked(path, () => turn(null));
  expect(end.marks).toEqual([['fought', end.after]]);
  expect(shownFight(snapshot(path, end.after))).toBe(false);
  expect(token(gm, hero)).toBeDefined();
});

it('начало заготовки поверх прежнего запуска, показ сцены и удаления', async () => {
  const path = noted(), { gm, hero, friend } = await battle({ path });
  const home = gm.view.activeId!;
  const crypt = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  /** Герои встают, бросают инициативу, бой идёт и кончается. */
  async function fight() {
    const context = gm.view.locationId!, call = () => gm.view.initiativeCall!.id;
    for (const [n, id] of [hero, friend].entries()) {
      ack(await gm.send({ type: 'placeHero', id, at: { x: 1, y: 1 + 2 * n }, call: gm.view.muster!.call, context }));
      ack(await gm.send({ type: 'initiativeRoll', context, call: call(), id, previous: null, roll: { kind: 'physical', total: 10 } }));
    }
    ack(await gm.send({ type: 'finishInitiative', context, start: true, call: call(), revision: gm.view.initiativeCall!.revision }));
    ack(await gm.send({ type: 'turn', id: null }));
  }
  for (const round of [1, 2]) {
    ack(await gm.send({ type: 'showScene', id: home }));
    const start = await marked(path, async () => ack(await gm.send({ type: 'startScene', id: crypt })));
    expect([round, start.marks]).toEqual([round, [['fight', start.before]]]);
    expect(shownFight(snapshot(path, start.before))).toBe(false);
    const started = gm.view.locationId!;
    const away = await marked(path, async () => ack(await gm.send({ type: 'showScene', id: home })));
    expect(away.marks).toEqual([['scene', away.before]]);
    // Бой в запуске кончают, чтобы заготовку можно было начать заново.
    ack(await gm.send({ type: 'showScene', id: started }));
    await fight();
  }
  const gone = await marked(path, async () => ack(await gm.send({ type: 'remove', id: friend })));
  expect(gone.marks).toEqual([['delete', gone.before]]);
  ack(await gm.send({ type: 'showScene', id: home }));
  const deleted = await marked(path, async () => ack(await gm.send({ type: 'deleteScene', id: crypt })));
  expect(deleted.marks).toEqual([['delete', deleted.before]]);
  expect(token(gm, hero)).toBeDefined();
});

it('показ сцены, где бой начат заранее, отмечен как «перед боем», а не как переход', async () => {
  const path = noted(), { gm } = await battle({ path });
  const crypt = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id: crypt }));
  const mob = ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: false, at: { x: 8, y: 8 } })).id!;
  ack(await gm.send({ type: 'turn', id: mob }));
  expect(kinds(path)).not.toContain('fight');
  const show = await marked(path, async () => ack(await gm.send({ type: 'showScene', id: crypt })));
  expect(show.marks).toEqual([['fight', show.before]]);
  expect(shownFight(snapshot(path, show.before))).toBe(false);
});

it('сбор на отдых ставит одну отметку на строку до, переход сбора в отдых второй не даёт', async () => {
  const path = noted(), { gm, hero, friend, player, guest } = await battle({ path });
  const rest = (client: typeof player, id: string, change: RestChange) =>
    client.send({ type: 'rest', id, change, context: client.view.locationId });
  const call = await marked(path, async () => ack(await rest(player, hero, { kind: 'call', what: 'short' })));
  expect([gm.view.rest!.phase, call.marks]).toEqual(['gather', [['rest', call.before]]]);
  const join = await marked(path, async () => ack(await rest(guest, friend, { kind: 'join', rest: gm.view.rest!.id })));
  expect([gm.view.rest!.phase, join.marks]).toEqual(['rest', []]);
});

it('новый уровень героя отмечен на строке до него, а разрешение уровня отметки не ставит', async () => {
  const path = noted(), { gm, hero, player } = await battle({ path });
  const grant = await marked(path, async () => ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [hero] } })));
  expect(grant.marks).toEqual([]);
  const up = await marked(path, async () => ack(await player.send({ type: 'hero', id: hero,
    base: { sheet: player.view.sheet!.revision, health: token(gm, hero).healthRevision ?? 0, slots: token(player, hero).slots!.revision },
    profile: { ...profile, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, xp: 0, level: 6 } })));
  expect([player.view.sheet!.level, up.marks]).toEqual([6, [['level', up.before]]]);
});

it('описание строки: сцена, раунд, ход, хиты и номер записи журнала', async () => {
  const path = noted(), { gm, hero, foe, turn, strike } = await battle({ path });
  await turn(foe);
  ack(await strike());
  const row = last(path), mine = token(gm, hero);
  expect(row.about).toMatchObject({ round: 1, turn: token(gm, foe).name, scene: expect.any(String) });
  expect(row.about.heroes.find(h => h.id === hero)).toEqual({ id: hero, name: mine.name, level: 5,
    hp: { current: mine.health!.current, max: mine.health!.max } });
  expect(row.log).toBe(read(path, db => Number(db.prepare('SELECT max(id) AS n FROM log').get()!.n)));
});

it('отказ записи не оставляет ни строки, ни описания, ни отметки', async () => {
  const path = noted(), { gm, hero } = await battle({ path });
  const db = new DatabaseSync(path);
  db.exec("CREATE TRIGGER full BEFORE INSERT ON marks BEGIN SELECT RAISE(FAIL, 'full'); END");
  db.close();
  const rows = () => read(path, reader => ['journal', 'steps', 'marks', 'noted', 'log']
    .map(table => reader.prepare('SELECT count(*) AS n FROM ' + table).get()!.n));
  const before = rows();
  expect((await gm.send({ type: 'turn', id: hero })).type).toBe('reject');
  expect(rows()).toEqual(before);
});

it('игроки ушли: отмечено один раз, когда пропал последний, и минуты до ухода вошли в часы игры', async () => {
  clockwork();
  const path = noted(), { gm, hero, guest, player, health } = await battle({ path });
  ack(await health(hero, { kind: 'temp', amount: 1 }));
  const played = last(path).played;
  await wait(9 * 60);
  await guest.close();
  await wait(12);
  expect(kinds(path)).not.toContain('left');
  await player.close();
  await wait(12);
  expect(marks(path).filter(([kind]) => kind === 'left')).toEqual([['left', last(path).id]]);
  const tail = last(path).played;
  expect(minutes(tail - played)).toBe(9);
  // Назавтра мастер готовится один.
  await wait(20 * 3600);
  for (const amount of [2, 3]) {
    await wait(600);
    ack(await health(hero, { kind: 'temp', amount }));
    if (gm.view.prompts?.length) ack(await answer(gm, String(amount)));
  }
  expect(steps(path).slice(-2).map(s => s.played)).toEqual([tail, tail]);
  expect(gm.view.tokens.length).toBeGreaterThan(0);
});

it('часы игры идут, пока телефон на связи, и не больше десяти минут за раз', async () => {
  clockwork();
  const path = noted(), { gm, hero, health } = await battle({ path });
  ack(await health(hero, { kind: 'temp', amount: 1 }));
  const from = last(path).played, grown: number[] = [];
  for (const [amount, after] of [1, 5, 60].entries()) {
    await wait(after * 60);
    ack(await health(hero, { kind: 'temp', amount: amount + 2 }));
    if (gm.view.prompts?.length) ack(await answer(gm, String(amount + 2)));
    grown.push(minutes(last(path).played - from));
  }
  expect(grown).toEqual([1, 6, 16]);
});

it('запуски без телефонов не играют и никого не теряют', async () => {
  clockwork();
  const path = noted(), first = await battle({ path });
  await first.app.close();
  const played = last(path).played, left = kinds(path).filter(kind => kind === 'left').length;
  for (let n = 0; n < 10; n++) {
    const { app, gm } = await setup(path);
    await wait(15);
    ack(await gm.send({ type: 'health', id: first.hero, revision: token(gm, first.hero).healthRevision ?? 0, change: { kind: 'temp', amount: n + 1 } }));
    if (gm.view.prompts?.length) ack(await answer(gm, String(n + 1)));
    await app.close();
  }
  expect([last(path).played, kinds(path).filter(kind => kind === 'left').length]).toEqual([played, left]);
// Одиннадцать запусков стола: на свободной машине секунды, на занятой дольше обычного предела.
}, 60_000);

it('уход в другую кампанию отмечает прежнюю как закрытую, а не как брошенную игроками', async () => {
  const path = noted(), { app, gm, key, tv } = await battle({ path });
  const { version } = gm.view.campaign!;
  const { statusCode } = await app.inject({ method: 'POST', url: '/api/table/campaigns', payload: { kind: 'create', name: 'Вторая', rules: '' },
    headers: { authorization: 'Bearer ' + key, 'if-match': String(version) } });
  expect([statusCode, marks(path).at(-1)]).toEqual([204, ['switched', last(path).id]]);
  expect(kinds(path)).not.toContain('left');
});

it('после чистки живы последние 200 строк, отмеченная и её описание; журнал уходит целыми пятисотнями', () => {
  const db = new DatabaseSync(':memory:');
  createTables(db);
  const save = journal(db, new GameLog(db), undefined, createPlayClock(0)), state = loadCampaign();
  for (let n = 1; n <= 350; n++) save.run('move', state);
  save.mark('own', 'Перед мостом', 20);
  while (thin(db));
  const ids = (table: string) => db.prepare('SELECT id FROM ' + table + ' ORDER BY id').all().map(row => Number(row.id));
  const kept = [20, ...Array.from({ length: 200 }, (_, i) => 151 + i)];
  expect([ids('journal'), ids('steps')]).toEqual([kept, kept]);
  const insert = db.prepare("INSERT INTO log VALUES (?, '{}', '[]')");
  for (let n = 1; n <= 5999; n++) insert.run(n);
  thin(db);
  expect(ids('log')[0]).toBe(501);
  db.close();
});
