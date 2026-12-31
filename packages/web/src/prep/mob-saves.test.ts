import { blankMob, editBody } from '@garizs/dnd-core/mob';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { colors } from '@vtt/shared/table/protocol.ts';
import { LibraryError, type OwnMobItem } from '@vtt/shared/table/library.ts';
import { joined, MobSaves } from './mob-saves.ts';

vi.mock('../table/connection.ts', () => ({ libraryFetch() {} }));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const first: OwnMobItem = { id: 'm', kind: 'mob', name: 'Волк', color: colors[1], note: '', image: null, speed: 30, reach: 5, hp: 10, ac: 12, updatedAt: 1, usedAt: null, recipe: blankMob() };
const ac = (value: number) => (mob: OwnMobItem): OwnMobItem => ({ ...mob, recipe: editBody(mob.recipe, { set: 'ac', value }) });
const str = (value: number) => (mob: OwnMobItem): OwnMobItem => ({ ...mob, recipe: editBody(mob.recipe, { set: 'score', id: 'str', value }) });
const called = (name: string) => (mob: OwnMobItem): OwnMobItem => ({ ...mob, name });

/** Одна библиотека на все окна. Как сервер, чужую версию не принимает, имя пишет без пробелов по краям, готовые числа считает по рецепту. */
function shelf() {
  let mob: OwnMobItem | undefined = structuredClone(first), down: 'before' | 'after' | undefined;
  const taken: OwnMobItem[] = [];
  const client = {
    async mob() { if (down) throw TypeError(); if (!mob) throw new LibraryError('Удалён', 404); return structuredClone(mob); },
    async save(item: OwnMobItem) {
      if (down === 'before') throw TypeError();
      if (!mob) throw new LibraryError('Удалён', 404);
      if (item.updatedAt !== mob.updatedAt) throw new LibraryError('Изменён в другом окне', 409);
      mob = structuredClone({ ...item, name: item.name.trim(), ac: item.recipe.ac as number, updatedAt: mob.updatedAt + 1 });
      taken.push(mob);
      if (down === 'after') throw TypeError();
      const { recipe, image, ...rest } = mob;
      return { ...rest, preview: null, stuck: [] };
    },
  };
  return { client, taken, now: () => mob!, drop() { mob = undefined; }, /** Из файла, с прежним номером. */ back() { mob = { ...structuredClone(first), updatedAt: 50 }; }, set down(value: typeof down) { down = value; } };
}
const settle = () => vi.advanceTimersByTimeAsync(4000);

it('правки подряд: на экране сразу, в библиотеку уходит последняя, набранное за время ответа не теряется', async () => {
  const { client, taken, now } = shelf(), saves = new MobSaves(client);
  await saves.open('m');
  for (let n = 13; n < 33; n++) saves.edit('m', ac(n));
  expect([saves.line('m')!.mob.recipe.ac, saves.unsaved()]).toEqual([32, true]);
  const answer = saves.flush('m');
  saves.edit('m', called('Старый волк'));
  // Кто ждёт записи, дожидается и набранного после неё: так «Дублировать» берёт последнее.
  await saves.flush('m');
  expect(saves.unsaved()).toBe(false);
  await answer;
  expect([now().recipe.ac, now().name, saves.unsaved(), taken.length]).toEqual([32, 'Старый волк', false, 2]);
  for (let n = 0; n < 21; n++) saves.undo('m');
  await settle();
  expect([now().recipe.ac, now().name, saves.line('m')!.past.length]).toEqual([12, 'Волк', 0]);
});

it('связь пропала до записи и после неё: правка цела, повтор идёт сам и ничего не удваивает', async () => {
  const shop = shelf(), saves = new MobSaves(shop.client);
  await saves.open('m');
  for (const down of ['before', 'after'] as const) {
    shop.down = down;
    const n = down === 'before' ? 17 : 19;
    saves.edit('m', ac(n));
    await vi.advanceTimersByTimeAsync(500);
    expect([saves.line('m')!.trouble, saves.line('m')!.mob.recipe.ac, saves.unsaved()]).toEqual([{ kind: 'link' }, n, true]);
    saves.edit('m', str(n));
    shop.down = undefined;
    await settle();
    expect([shop.now().recipe.ac, shop.now().recipe.scores.str, saves.line('m')!.trouble, saves.unsaved(), saves.line('m')!.clash]).toEqual([n, n, undefined, false, undefined]);
  }
});

it('ответ на запись потерялся: своя правка не становится чужой, отмена доходит до библиотеки', async () => {
  async function lost(...changes: ((mob: OwnMobItem) => OwnMobItem)[]) {
    const shop = shelf(), saves = new MobSaves(shop.client);
    await saves.open('m');
    shop.down = 'after';
    for (const change of changes) saves.edit('m', change);
    await vi.advanceTimersByTimeAsync(500);
    shop.down = undefined;
    return { shop, saves, seen: () => [shop.now().recipe.ac, saves.line('m')!.mob.recipe.ac, saves.unsaved(), saves.line('m')!.clash, saves.line('m')!.trouble] };
  }
  // Отмена до повтора: на экране снова прежнее, но в библиотеке ещё нет.
  const early = await lost(ac(19));
  early.saves.undo('m');
  expect(early.saves.unsaved()).toBe(true);
  await settle();
  expect(early.seen()).toEqual([12, 12, false, undefined, undefined]);
  // Отмена после того, как повтор прошёл сам. Список мобов узнаёт о записи и без ответа.
  const late = await lost(ac(19)), before = late.saves.saved();
  await settle();
  expect([...late.seen(), late.saves.saved() > before]).toEqual([19, 19, false, undefined, undefined, true]);
  late.saves.undo('m');
  await settle();
  expect(late.seen()).toEqual([12, 12, false, undefined, undefined]);
  // То же число и то же имя меняют дальше: спорить не с кем.
  const on = await lost(ac(19), called('Старый '));
  on.saves.edit('m', ac(20));
  on.saves.edit('m', called('Старый волк'));
  await settle();
  expect([...on.seen(), on.shop.now().name]).toEqual([20, 20, false, undefined, undefined, 'Старый волк']);
  // Связь пропадает несколько раз подряд, и записано не последнее отправленное.
  const twice = await lost(ac(19));
  twice.shop.down = 'before';
  twice.saves.edit('m', ac(21));
  await vi.advanceTimersByTimeAsync(500);
  twice.shop.down = undefined;
  twice.saves.undo('m');
  twice.saves.undo('m');
  await settle();
  expect(twice.seen()).toEqual([12, 12, false, undefined, undefined]);
});

it('поверх записи без ответа успело написать другое окно: его правка остаётся, своя отменяется', async () => {
  const shop = shelf(), left = new MobSaves(shop.client), right = new MobSaves(shop.client), bite = first.recipe.acts[0]!;
  await left.open('m');
  shop.down = 'after';
  left.edit('m', mob => ({ ...mob, recipe: { ...mob.recipe, ac: 19, acts: [] } }));
  await vi.advanceTimersByTimeAsync(500);
  shop.down = undefined;
  await right.open('m');
  right.edit('m', mob => ({ ...str(20)(mob), recipe: { ...str(20)(mob).recipe, acts: [{ ...bite, act: { ...bite.act, id: 'other' } }] } }));
  await right.flush('m');
  left.undo('m');
  await settle();
  const { recipe } = shop.now();
  expect([recipe.ac, recipe.scores.str, recipe.acts.map(({ act }) => act.id), left.line('m')!.clash, left.unsaved()]).toEqual([12, 20, [bite.act.id, 'other'], undefined, false]);
  // Чужое в том же числе остаётся чужим: последним пишет это окно и говорит об этом.
  shop.down = 'before';
  left.edit('m', ac(15));
  await vi.advanceTimersByTimeAsync(500);
  shop.down = undefined;
  await right.open('m');
  right.edit('m', ac(16));
  await right.flush('m');
  await settle();
  expect([shop.now().recipe.ac, left.line('m')!.clash]).toEqual([15, true]);
});

it('два окна правят одного моба: остаются обе правки, отмена своей не трогает чужую', async () => {
  const { client, now } = shelf(), left = new MobSaves(client), right = new MobSaves(client);
  await Promise.all([left.open('m'), right.open('m')]);
  left.edit('m', ac(18));
  left.edit('m', called('Вожак'));
  right.edit('m', str(20));
  await settle();
  await left.open('m');
  for (const mob of [now(), left.line('m')!.mob, right.line('m')!.mob]) expect([mob.recipe.ac, mob.name, mob.recipe.scores.str]).toEqual([18, 'Вожак', 20]);
  left.undo('m');
  left.undo('m');
  await settle();
  expect([now().recipe.ac, now().name, now().recipe.scores.str]).toEqual([12, 'Волк', 20]);
  // Одно и то же число: остаётся последнее, и окно об этом говорит.
  await right.open('m');
  left.edit('m', ac(15));
  await settle();
  right.edit('m', ac(16));
  await settle();
  expect([now().recipe.ac, right.line('m')!.clash]).toEqual([16, true]);
});

it('действия, добавленные в двух окнах, стоят рядом, удалённое не возвращается', () => {
  const act = (id: string, name = id) => ({ act: { ...first.recipe.acts[0]!.act, id, name } }), withActs = (...acts: OwnMobItem['recipe']['acts']) => ({ ...first, recipe: { ...first.recipe, acts } });
  const { mob, clash } = joined(withActs(act('a'), act('b')), withActs(act('a', 'Укус'), act('b'), act('c')), withActs(act('a'), act('d')));
  expect([mob.recipe.acts.map(({ act }) => act.name), clash]).toEqual([['Укус', 'c', 'd'], false]);
});

it('моба удалили в другом окне: правка не пропадает молча и сама не повторяется', async () => {
  const { client, drop, back, taken, now } = shelf(), saves = new MobSaves(client);
  await saves.open('m');
  drop();
  saves.edit('m', ac(14));
  await settle();
  expect([saves.line('m')!.trouble, saves.line('m')!.mob.recipe.ac, saves.troubled().length, taken.length]).toEqual([{ kind: 'gone' }, 14, 1, 0]);
  // Моба вернули из файла и открыли: набранное ложится на него.
  back();
  await saves.open('m');
  await settle();
  expect([saves.troubled().length, now().recipe.ac]).toEqual([0, 14]);
});
