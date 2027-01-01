import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { afterAll, afterEach, expect } from 'vitest';
import { portableCampaign } from '../src/archive.ts';
import type { Watch } from '../src/campaigns.ts';
import { undescribed } from '../src/fields.ts';
import { inspection } from '../src/journal.ts';
import { currentScene, type Campaign } from '../src/locations.ts';
import { runPointJob } from '../src/point-store.ts';
import { emptyCampaign } from '../src/points.ts';
import { registerTable, type Bench } from '../src/table.ts';
import type { HeroFileOfTable } from '@vtt/shared/table/hero.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';

// Every state any test saves consists of described fields and fits into a ZIP.
inspection.saving = snapshot => {
  const campaign = JSON.parse(snapshot);
  const extra = undescribed(campaign);
  if (extra.length) throw Error('Нет описания в fields.ts: ' + extra.join(', '));
  portableCampaign(campaign);
};

const apps = new Set<FastifyInstance>();
const directories = new Set<string>();
afterEach(async () => {
  for (const app of apps) await app.close();
  apps.clear();
  // In Windows a file stays in use until its process has ended, and a test ends its own processes after this.
  for (const directory of directories) try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    directories.delete(directory);
  } catch (error) { if (process.platform !== 'win32') throw error; }
  // Closing writes a backup point of every campaign in a worker each, and other lanes may be busy meanwhile.
}, 60_000);
// Whatever is held even now has not been closed by the table.
afterAll(() => { for (const directory of directories) rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); }, 60_000);

export async function connect(app: FastifyInstance) {
  const ws = await app.injectWS('/api/table');
  const traffic: Response[] = [];
  let view: View | undefined;
  // A browser answers a ping by itself, an injected line does not, and after ten seconds of a slow test it would be cut off.
  ws.on('ping', () => ws.pong());
  ws.on('message', data => {
    const message: Response = JSON.parse(String(data));
    traffic.push(message);
    if (message.type === 'view') view = message.view;
  });
  return {
    traffic,
    get view() {
      if (!view) throw Error('This connection has no table view');
      return view;
    },
    async send(cmd: Command) {
      const index = traffic.length;
      ws.send(JSON.stringify(cmd));
      await new Promise(resolve => setImmediate(resolve));
      // A copy may have been made meanwhile, and the GM is shown it at once.
      const response = traffic.slice(index).find(r => r.type === 'ack' || r.type === 'reject');
      if (!response) throw Error('Missing command response');
      return response;
    },
    async close() {
      const closed = new Promise<void>(resolve => ws.once('close', () => resolve()));
      ws.close();
      await closed;
      // An injected line has no network to end it, and the server would wait for thirty seconds.
      for (const socket of app.websocketServer.clients) if (socket.readyState === socket.CLOSING) socket.terminate();
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

const benches = new WeakMap<object, Bench>();
export async function setup(path = ':memory:', origin: Parameters<typeof registerTable>[2] = 'http://192.168.1.10:8080', watch?: Watch) {
  const app = Fastify();
  apps.add(app);
  app.addHook('onClose', async () => { apps.delete(app); });
  await app.register(websocket);
  let bench!: Bench;
  const key = registerTable(app, path, origin, undefined, watch, table => { bench = table; });
  await app.ready();
  const gm = await connect(app);
  benches.set(gm, bench);
  await gm.send({ type: 'login', key });
  const code = gm.view.invite?.slice(-4) ?? '';
  const tv = await connect(app);
  await tv.send({ type: 'login', key: gm.view.displayKey! });
  return { app, gm, tv, code, key, player: await connect(app), bench };
}

/** How many frames a screen has got. A copy is made at its own time and the GM is told of it:
 * a frame that differs from the former one in nothing else does not count. */
export function framesOf({ traffic }: Pick<Awaited<ReturnType<typeof connect>>, 'traffic'>) {
  let former: string | undefined, n = 0;
  for (const message of traffic) {
    if (message.type !== 'view' || !message.view.saved) { n++; continue; }
    const now = JSON.stringify({ ...message.view, saved: undefined });
    if (now !== former) n++;
    former = now;
  }
  return n;
}

type Served = Pick<Awaited<ReturnType<typeof setup>>, 'app' | 'key'>;
/** The hero in a file, as the window of the GM asks for him. */
export const fileFor = ({ app, key }: Served, id: string, auth = key) =>
  app.inject({ url: '/api/table/hero/file?id=' + id, headers: { authorization: 'Bearer ' + auth } });
/** His numbers there. undefined: the table has no file of him. */
export const liveOf = async (table: Served, id: string): Promise<HeroFileOfTable['live'] | undefined> => {
  const answer = await fileFor(table, id);
  return answer.statusCode === 200 ? answer.json<HeroFileOfTable>().live : undefined;
};

/** The saves of the open campaign, as the window of the GM asks for them. Without a payload: the list. */
export const savesOf = ({ app, gm, key }: Pick<Awaited<ReturnType<typeof setup>>, 'app' | 'gm' | 'key'>) =>
  (payload?: object, auth = key, remoteAddress = '127.0.0.1', game = gm.view.campaign!.id) => app.inject({ method: payload ? 'POST' : 'GET',
    url: '/api/table/saves' + (payload ? '' : '?game=' + game), remoteAddress, payload: payload && { game, ...payload }, headers: { authorization: 'Bearer ' + auth } });
/** A folder of its own with the database out of a copy, as --recover makes it. */
export function restore(file: string, id: string, game = 'home') {
  const { restored, warning } = runPointJob({ kind: 'restore', folder: join(dirname(file), 'autosaves', game), game, id, empty: emptyCampaign() });
  return { path: restored && join(restored, 'rehearsal.sqlite'), warning };
}

/** What a phone has while the map is closed to it: the own hero off the map, the sheet, and nothing of the scene.
 * asked: the question to the hero that is still open, without a trace of whoever has caused it. */
export function mapClosed({ view }: { view: View }, why: { curtain?: true; fogged?: true } = {}, asked?: Prompt[]) {
  const { self, sheet, tokens, locationId, clock, prompts, ...rest } = view;
  // Закрытая карта скрывает также название удара. Вопрос и весь выбор реакции остаются, итог удара невидимого не назван.
  expect(prompts).toEqual(asked?.map(({ by, target, strike, ...prompt }) =>
    by && by !== self && prompt.kind === 'response' ? { ...prompt, label: 'Удар из завесы' } : prompt));
  expect(rest).toEqual({ ...why, paused: true, map: null, turn: null });
  expect(tokens).toEqual([expect.objectContaining({ id: self, kind: 'hero', x: 0, y: 0, away: true })]);
  expect([typeof locationId, typeof clock]).toEqual(['string', 'number']);
}

export function ack(response: Response) {
  if (response.type !== 'ack') throw Error(`Expected ack, got ${JSON.stringify(response)}`);
  return response;
}

/** The campaign as the table has written it down last. */
export function lastSave(path: string): Campaign {
  const db = new DatabaseSync(path, { readOnly: true });
  const { snapshot } = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  db.close();
  return JSON.parse(String(snapshot));
}

/** Changes the last save of a closed database. */
export function edit(path: string, change: (campaign: Campaign, db: DatabaseSync) => void) {
  const db = new DatabaseSync(path);
  const { id, snapshot } = db.prepare('SELECT id, snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  const campaign: Campaign = JSON.parse(String(snapshot));
  change(campaign, db);
  db.prepare('UPDATE journal SET snapshot=? WHERE id=?').run(JSON.stringify(campaign), id!);
  db.close();
}

/** Мастер переставил фигуру и вернул обратно: предложенное мимо неё или ею самой перемещение снято. */
export async function shift(gm: Awaited<ReturnType<typeof connect>>, id: string, to: { x: number; y: number }) {
  const { x, y } = gm.view.tokens.find(t => t.id === id)!, home = { x, y };
  for (const [from, at] of [[home, to], [to, home]] as const) ack(await gm.send({ type: 'move', id, turn: gm.view.turn, from, at, relocate: true }));
}

/** «Начать бой» там, где группа стоит, на карте прошлого боя: номера фигур прежние, мобы уже бросили. */
export async function gather(gm: Awaited<ReturnType<typeof connect>>) {
  const scene = currentScene(benches.get(gm)!.campaign());
  scene.template ??= randomUUID();
  scene.status = 'done';
  ack(await gm.send({ type: 'startScene', id: scene.id }));
}

/** Текст без случайных номеров: внутри них попадаются «2d8» и «1d20». Убраны только полный uuid и номер карточки хода,
 * 43 знака в кавычках, всё остальное сравнивают как есть. */
export const withoutIds = (text: string) => text.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '').replace(/"[\w-]{43}"/g, '""').replace(/"[0-9a-f]{24,}"/g, '""');

export function database() {
  const directory = mkdtempSync(join(tmpdir(), 'vtt-rehearsal-'));
  directories.add(directory);
  return join(directory, 'table.sqlite');
}
