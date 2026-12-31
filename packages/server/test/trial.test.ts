import { play } from './battle-play.ts';
import type { Client } from './battle-fixture.ts';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { afterEach, expect, it } from 'vitest';
import { addKit } from '@garizs/dnd-core/mob-acts';
import { libraryClient } from '@vtt/shared/table/library.ts';
import { colors, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import type { TrialStart } from '@vtt/shared/table/trial.ts';
import { registerTable, type Bench } from '../src/table.ts';
import { registerTrial } from '../src/trial.ts';
import { ack } from './table-fixture.ts';
import { profile } from './battle-fixture.ts';

/* «Испытать»: второй стол в памяти рядом с настоящим. */

const apps = new Set<ReturnType<typeof Fastify>>();
afterEach(async () => { for (const app of apps) await app.close(); apps.clear(); });

async function host() {
  const app = Fastify();
  apps.add(app);
  await app.register(websocket);
  let bench: Bench | undefined;
  const key = registerTable(app, ':memory:', 'http://192.168.1.10:8080', undefined, undefined, table => { bench = table; });
  await registerTrial(app, bench!, key);
  await app.ready();
  async function line(path: string, remoteAddress = '127.0.0.1') {
    const ws = await app.injectWS(path, { socket: { remoteAddress } } as never), traffic: Response[] = [];
    let view: View | undefined;
    ws.on('ping', () => ws.pong());
    ws.on('message', data => { const message: Response = JSON.parse(String(data)); traffic.push(message); if (message.type === 'view') view = message.view; });
    return { traffic, get view() { return view!; }, async send(cmd: Command) {
      const from = traffic.length;
      ws.send(JSON.stringify(cmd));
      await new Promise(resolve => setImmediate(resolve));
      return traffic.slice(from).find(r => r.type === 'ack' || r.type === 'reject')!;
    } };
  }
  const gm = await line('/api/table');
  ack(await gm.send({ type: 'login', key }));
  const api = (method: 'POST' | 'DELETE' | 'GET', url: string, payload?: object, auth = key) => app.inject({ method, url, payload, headers: { authorization: 'Bearer ' + auth } });
  const library = libraryClient(async (url, init = {}) => {
    const answer = await app.inject({ method: (init.method ?? 'GET') as 'GET', url, payload: init.body as string | undefined, headers: { ...init.headers as Record<string, string>, authorization: 'Bearer ' + key } });
    return new globalThis.Response(answer.statusCode === 204 ? null : answer.body, { status: answer.statusCode });
  });
  const attempt = async (mob: string) => {
    const answer = await api('POST', '/api/table/trial', { mob });
    expect(answer.statusCode, answer.body).toBe(200);
    const { key: own, twin } = answer.json<TrialStart>(), trial = await line('/trial/api/table');
    ack(await trial.send({ type: 'login', key: own }));
    return { own, twin, trial };
  };
  return { app, key, gm, line, api, library, attempt, bench: bench! };
}
const mobOf = async ({ library }: Awaited<ReturnType<typeof host>>, book = 'ogre') => library.make({ book });

it('моб ходит первым против копии группы, а в кампании, библиотеке, у игрока и на ТВ не меняется ни байта', async () => {
  const table = await host(), { app, gm, line, key, bench, api, library, attempt } = table;
  for (const { id } of [...gm.view.tokens]) ack(await gm.send({ type: 'remove', id }));
  const player = await line('/api/table'), tv = await line('/api/table');
  ack(await player.send({ type: 'join', code: gm.view.invite!.slice(-4), name: 'Лия', speed: 30, color: colors[0], profile: { ...profile, hp: { current: 7, max: 60, temp: 0 } } }));
  ack(await tv.send({ type: 'login', key: gm.view.displayKey! }));
  const mob = await mobOf(table), made = addKit(mob.recipe, 'dagger')!;
  await library.save({ ...mob, recipe: made.recipe });
  const state = async () => JSON.stringify([bench.campaign(), await library.mob(mob.id), (await api('GET', '/api/table/library')).json(), (await api('GET', '/api/table/log')).json()]);
  const before = await state(), counts = [gm, player, tv].map(({ traffic }) => traffic.length);

  const { trial, twin, own } = await attempt(mob.id), { view } = trial, foe = view.tokens.find(t => t.kind === 'mob')!, hero = view.tokens.find(t => t.kind === 'hero')!;
  expect([twin, view.turn, view.initiative!.round, view.tokens.length]).toEqual([false, foe.id, 1, 2]);
  // Герой отдохнувший и под своим номером только здесь.
  expect([hero.name, hero.health!.current, hero.id === player.view.self]).toEqual(['Лия', 60, false]);
  ack(await trial.send({ type: 'move', id: foe.id, turn: foe.id, relocate: true, from: { x: foe.x, y: foe.y }, at: { x: hero.x + 1, y: hero.y } }));
  ack(await play(trial as unknown as Client, foe.id, c => c.category === 'creature' && c.aim.kind === 'target', { targets: [hero.id] }));
  expect(trial.view.log!.some(entry => entry.cause === 'battle')).toBe(true);

  expect(await state()).toBe(before);
  expect([gm, player, tv].map(({ traffic }) => traffic.length)).toEqual(counts);
  // Ключ одного стола другому не подходит, гостей на пробу не зовут.
  expect((await (await line('/trial/api/table')).send({ type: 'login', key })).type).toBe('reject');
  // С другого компьютера и с телефона пробы нет вовсе.
  expect((await app.inject({ url: '/trial/api/table/library', remoteAddress: '192.168.1.20', headers: { authorization: 'Bearer ' + own } })).statusCode).toBe(404);
  await expect(line('/trial/api/table', '192.168.1.20')).rejects.toThrow('404');
  expect((await Promise.all(['/trial/play', '/trial/display', '/trial/j/1234'].map(url => api('GET', url)))).map(({ statusCode }) => statusCode)).toEqual([404, 404, 404]);
});

it('группы нет — моб встречает двойника, проба за пробой идут на том же столе, правка видна сразу', async () => {
  const table = await host(), { gm, library, attempt, api } = table;
  for (const { id } of [...gm.view.tokens]) ack(await gm.send({ type: 'remove', id }));
  const mob = await mobOf(table), first = await attempt(mob.id);
  expect(first.twin).toBe(true);
  expect(first.trial.view.tokens.map(({ name, figure }) => [name, figure!.side, figure!.facing])).toEqual([[mob.name, 'enemy', 0], [mob.name + ' 2', 'party', 0]]);
  expect(first.trial.view.turn).toBe(first.trial.view.tokens[0]!.id);
  const was = first.trial.view.campaign!.id;
  await library.save({ ...mob, name: 'Громила' });
  const second = await attempt(mob.id);
  expect([second.own, second.trial.view.tokens[0]!.name, second.trial.view.campaigns!.length]).toEqual([first.own, 'Громила', 2]);
  // Окно прошлой пробы видит уже новую.
  expect(first.trial.view.campaign!.id).not.toBe(was);
});

it('любого размера моб помещается, а чужим, удалённым и выдуманным проба не открывается', async () => {
  const table = await host(), { api, library, attempt } = table;
  for (const book of ['tarrasque', 'adult-red-dragon', 'rat', 'swarm-of-bats']) expect((await attempt((await mobOf(table, book)).id)).trial.view.turn, book).toBeTruthy();
  const mob = await mobOf(table);
  await library.remove(mob);
  expect((await api('POST', '/api/table/trial', { mob: mob.id })).statusCode).toBe(404);
  expect((await api('POST', '/api/table/trial', { mob: 'x' })).statusCode).toBe(400);
  expect((await api('POST', '/api/table/trial', { mob: mob.id }, 'other')).statusCode).toBe(403);
});
