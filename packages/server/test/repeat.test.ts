import { commandFor } from './battle-play.ts';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { colors, type Command } from '@vtt/shared/table/protocol.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { ack, connect, database, restore, savesOf, setup } from './table-fixture.ts';
import { battle, token, type Client } from './battle-fixture.ts';

const goblin = monsterDetails('goblin')!.mob;
const written = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return Number(db.prepare('SELECT count(*) AS n FROM journal').get()!.n); } finally { db.close(); }
};

it('повтор возвращает номер созданного сразу, после перезапуска и из копии', async () => {
  const path = database();
  const first = await setup(path);
  const { gm, app, key } = first;
  const context = gm.view.locationId!;
  // Каждая команда, которая отвечает номером созданного.
  const commands: Command[] = [
    { ...goblin, type: 'add', hidden: false, count: 3, at: { x: 5, y: 5 }, context },
    { type: 'addHero', name: 'Лия', color: colors[0], speed: 30, at: { x: 0, y: 0 }, context },
    { type: 'roll', visibility: 'public', roll: { kind: 'physical', total: 12 }, context },
    { type: 'copyScene', id: context, context },
  ];
  const frames = commands.map(cmd => ({ ...cmd, requestId: randomUUID() }));
  const ids: string[] = [];
  for (const frame of frames) {
    const { id } = ack(await gm.send(frame));
    expect(id, frame.type).toMatch(/^[0-9a-f-]{36}$/);
    ids.push(id!);
    if (frame.type === 'copyScene') ack(await gm.send({ type: 'selectScene', id: context }));
  }
  const before = structuredClone(gm.view), rows = written(path);
  async function again(master: Client) {
    for (const [i, frame] of frames.entries()) expect(await master.send(frame), frame.type).toEqual({ type: 'ack', id: ids[i] });
  }
  await again(gm);
  expect(gm.view).toEqual(before);
  expect(written(path)).toBe(rows);
  // Тот же номер с другим содержимым не выдаёт чужой ответ.
  expect(await gm.send({ ...frames[0]!, at: { x: 1, y: 1 } } as Command)).toEqual({ type: 'reject', reason: 'invalid' });

  const { rows: saved } = (await savesOf(first)({ kind: 'save' })).json().info;
  const { path: restored } = restore(path, saved[0].id);
  await app.close();
  for (const file of [path, restored!]) {
    const next = await setup(file);
    await again(next.gm);
    expect(next.gm.view.tokens).toEqual(before.tokens);
    await next.app.close();
  }
});

// Обрыв бывает до сервера и после него. В обоих случаях телефон входит снова и шлёт тот же кадр.
it.each(['до сервера', 'после сервера'])('обрыв %s: каждая команда игрока выполнена ровно один раз', async lost => {
  const { app, gm, login, hero, foe, health, turn, player } = await battle();
  await turn(hero);
  ack(await health(foe, { kind: 'set', max: 90, current: 90, temp: 0 }));
  const own = () => token(gm, hero);
  const base = () => ({ id: hero, context: gm.view.locationId, revision: own().actions!.revision, initiativeRevision: gm.view.initiative!.revision });
  const cases: [string, () => Command, () => unknown][] = [
    ['выстрел', () => commandFor(phone, hero, 'bow', { targets: [foe] }),
      () => [own().actions!.action, phone.view.sheet!.operation]],
    ['бонусное действие', () => ({ ...base(), type: 'action', change: { kind: 'bonus' } }), () => own().actions!.bonus],
    ['шаг', () => ({ ...base(), type: 'move', turn: hero, from: { x: own().x, y: own().y }, at: { x: own().x, y: own().y + 1 } }),
      () => [own().y, own().movement!.spent]],
    ['ячейка', () => ({ type: 'slots', id: hero, revision: own().slots!.revision, change: { kind: 'spend', level: 1 } }),
      () => own().slots!.levels[0]!.current],
    ['урон себе', () => ({ type: 'health', id: hero, revision: own().healthRevision ?? 0, change: { kind: 'damage', amount: 3 } }),
      () => own().health!.current],
    ['бросок', () => ({ type: 'roll', visibility: 'public', roll: { kind: 'digital', formula: '1d20+4', mode: 'normal' } }),
      () => gm.view.rolls?.length],
    ['конец хода', () => ({ type: 'advance', id: hero, revision: gm.view.initiative!.revision }), () => gm.view.turn],
  ];
  let phone = player;
  for (const [title, make, read] of cases) {
    const command = make();
    const frame = { ...command, requestId: 'operation' in command ? command.operation : randomUUID() };
    const before = read();
    if (lost === 'после сервера') ack(await phone.send(frame));
    await phone.close();
    phone = await connect(app);
    ack(await phone.send({ type: 'login', key: login.key! }));
    const reply = ack(await phone.send(frame));
    const after = read();
    expect(after, title).not.toEqual(before);
    expect(ack(await phone.send(frame)), title).toEqual(reply);
    expect(read(), title).toEqual(after);
    // Автор видит свой бросок и после входа заново, иначе окно кости ждало бы вечно.
    if (command.type === 'roll') expect(phone.view.rolls?.map(r => r.id)).toContain(reply.id);
  }
  expect(gm.view.rolls).toHaveLength(1);
  expect(own().health!.current).toBe(57);
  expect(own().slots!.levels[0]!.current).toBe(3);
});
