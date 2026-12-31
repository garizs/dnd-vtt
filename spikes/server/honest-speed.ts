/**
 * How long a step through three places takes on a full field: 30 mobs, 6 heroes, three places of 100 cells, a real base on the disk.
 *
 *   node spikes/server/honest-speed.ts [--runs 30] [--places 5]
 *   06, З-8, 14.1. Проверка с пятью местами. Два дополнительных места занимают по 100 клеток за путём.
 *
 * Measured from the command till the GM has seen the last of the frames, all of them parsed. Nobody has to build the table first.
 */
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '@vtt/server/app.ts';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { colors, defaultGrid, type Cell, type Command } from '@vtt/shared/table/protocol.ts';
import { args, DATA, ensureDir } from './paths.ts';
import { Seat } from './seat.ts';

const runs = Number(args().runs) || 30, folder = ensureDir(resolve(DATA, 'honest-speed-' + randomUUID())), db = resolve(folder, 'table.sqlite');
const open = () => createApp({ root: folder, db, port: 0, address: '127.0.0.1' });
const block = (x: number, y: number): Cell[] => Array.from({ length: 100 }, (_, i) => ({ x: x + i % 10, y: y + Math.floor(i / 10) }));
const show = (what: string, all: number[]) => {
  const list = all.toSorted((a, b) => a - b), at = (part: number) => list[Math.min(list.length - 1, Math.floor(list.length * part))]!.toFixed(1);
  console.log(`${what}: медиана ${at(.5)} мс, 95 % ${at(.95)} мс, худший ${list.at(-1)!.toFixed(1)} мс, замеров ${list.length}`);
};

let host = await open();
try {
  await new Seat(host.origin).send({ type: 'login', key: host.gm });
  await host.app.close();
  // A map with a file of its own would only add its picture to the first frame.
  const base = new DatabaseSync(db), row = base.prepare('SELECT id, snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  const saved = JSON.parse(String(row.snapshot)) as { scenes: { grid?: object }[] };
  saved.scenes[0]!.grid = { ...defaultGrid, cols: 40, rows: 30 };
  base.prepare('UPDATE journal SET snapshot=? WHERE id=?').run(JSON.stringify(saved), row.id!);
  base.close();

  host = await open();
  const gm = new Seat(host.origin), { origin } = host;
  await gm.send({ type: 'login', key: host.gm });
  for (const { id } of gm.view.tokens) await gm.send({ type: 'remove', id });
  for (const [i, kind] of ['goblin', 'wolf', 'veteran'].entries())
    await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', count: 10, hidden: false, at: { x: 2 + 12 * i, y: 24 }, hp: 900 } as Command);
  const code = gm.view.invite!.slice(-4), players: Seat[] = [];
  for (let i = 0; i < 6; i++) {
    const seat = new Seat(origin);
    await seat.send({ type: 'join', code, name: 'Герой ' + (i + 1), color: colors[i]!, speed: 30 });
    players.push(seat);
  }
  await gm.settle();
  // Every cell of the way lies in the first one, the others are there to be looked through.
  const places = Number(args().places) === 5 ? ['Лава', 'Кислота', 'Ток', 'Жар', 'Холод'] : ['Лава', 'Кислота', 'Ток'];
  for (const [i, name] of places.entries()) await gm.send({ type: 'place', revision: gm.view.fieldRevision!,
    change: { kind: 'put', cells: block([5, 16, 27][i % 3]!, i < 3 ? 5 : 16), what: { custom: { name, art: 'damage:fire', damage: { dice: '1', type: 'fire' } } } } });
  if (gm.view.field?.length !== places.length || gm.view.tokens.filter(t => t.kind === 'mob').length !== 30) throw Error('Поле заполнено не полностью');
  const mob = gm.view.tokens.find(t => t.kind === 'mob')!.id, me = () => gm.view.tokens.find(t => t.id === mob)!;
  await gm.send({ type: 'turn', id: mob });
  console.log(`Поле ${gm.view.grid!.cols} × ${gm.view.grid!.rows}, мобов ${gm.view.tokens.filter(t => t.kind === 'mob').length}, героев ${gm.view.tokens.filter(t => t.kind === 'hero').length}, `
    + `мест ${gm.view.field!.length}, вид ГМа ${Math.round(JSON.stringify(gm.view).length / 1024)} КБ`);

  async function steps(title: string) {
    const all: number[] = [];
    for (let i = 0; i < runs; i++) {
      // One place, three cells: three strikes, each with its own save and its own frame.
      const { x, y } = me(), from = { x: 4, y: 10 };
      await gm.send({ type: 'move', id: mob, turn: mob, from: { x, y }, at: from, relocate: true });
      await gm.send({ type: 'turn', id: mob });
      const before = me().health!.current, start = performance.now();
      await gm.send({ type: 'move', id: mob, turn: mob, from, at: { x: 7, y: 10 }, revision: actionsOf(me()).revision, initiativeRevision: gm.view.initiative!.revision,
        waypoints: [{ x: 5, y: 10 }, { x: 6, y: 10 }] });
      while (me().x !== 7 || me().health!.current > before - 3) await gm.settle();
      all.push(performance.now() - start);
    }
    show(title, all);
  }
  /** A signal saves nothing: this is the frame of the GM alone, with the way there and back. */
  async function frames(title: string) {
    const all: number[] = [];
    for (let i = 0; i < runs; i++) {
      const start = performance.now();
      await gm.send({ type: 'signal', points: [{ x: i % 40, y: 1 }] });
      all.push(performance.now() - start);
    }
    show(title, all);
  }
  await steps('Ход с тремя касаниями, за столом ГМ и шестеро');
  for (const seat of players) seat.close();
  await new Promise(done => setTimeout(done, 300));
  await steps('Ход с тремя касаниями, один ГМ');
  await frames('Вид ГМа целиком, до разбора на экране');
  gm.close();
} finally {
  await host.app.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
