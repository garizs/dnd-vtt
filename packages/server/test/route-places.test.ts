import type { OnField } from '@garizs/dnd-core/mechanic';
import { onField } from './battle-place-fixture.ts';
import type { Campaign } from '../src/locations.ts';
import { afterEach, expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import type { PlaceChange } from '@vtt/shared/table/field.ts';
import { planMove, type MovePlan } from '@vtt/shared/table/movement.ts';
import { coord, defaultGrid, type Cell, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import type { Wall } from '@vtt/shared/table/terrain.ts';
import type { Scene } from '../src/locations.ts';
import { handlers } from '../src/modules.ts';
import { customPlaced, putPlace } from '../src/places.ts';
import { battle, token, type Client } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

const push = handlers.place!;
afterEach(() => { handlers.place = push; });

const cells = (path?: readonly Cell[]) => path?.map(({ x, y }) => [x, y]);
/** Путь, как его считают телефон героя и экран мастера: каждый по своему виду. */
function planOf(client: Client, id: string, at?: Cell, waypoints?: Cell[]): MovePlan {
  const { view } = client, { ground, strictness, alternating, field } = view, gm = view.fogRevision != null;
  return planMove(view.tokens, token(client, id), view.turn, at, gm, view.grid, gm ? undefined : view.fog, { ground, strictness, alternating, field, waypoints });
}
function stepTo(client: Client, id: string, at: Cell, waypoints?: Cell[]): Command {
  const { view } = client, { x, y, ...me } = token(client, id), plan = planOf(client, id, at, waypoints), gm = view.fogRevision != null;
  const risk = gm ? view.opportunities !== false && plan.exits.length > 0 : !!view.riskyCells?.includes(coord(at));
  return { type: 'move', id, turn: view.turn, from: { x, y }, at, context: view.locationId, waypoints, revision: actionsOf(me as Token).revision,
    initiativeRevision: view.initiative!.revision, preview: { path: plan.path!.cells.map(({ x, y }) => ({ x, y })), cost: plan.path!.cost, risk } };
}
/** Лия в (2, 4), Ивар в (2, 6), гоблин в (3, 4). */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle(options), { gm, foe } = game;
  const place = (change: PlaceChange) => gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change });
  return {
    ...game,
    lava: async (drawn: Cell[], secret?: true) => ack(await place({ kind: 'put', what: { preset: 'lava' }, cells: drawn, ...(secret && { secret }) })).id!,
    /** Прямо в черновик обычной команды: сохранение и виды настоящие. */
    run: async (work: (scene: Scene, put: (one: Omit<OnField, 'uid' | 'since' | 'power'>) => void, campaign: Campaign) => void) => {
      handlers.place = (_cmd, { campaign, scene, notes }) => { work(scene, one => putPlace(campaign, scene, { power: 0, ...one }, notes), campaign); };
      ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', what: {preset:'smoke'}, cells: [{x:0,y:0}] } }));
      handlers.place = push;
    },
  };
}
const column = (x: number, from: number, to: number): Cell[] => Array.from({ length: to - from + 1 }, (_, i) => ({ x, y: from + i }));

it('видимую лаву игрок и мастер обходят одинаково, и сервер ведёт той же дорогой', async () => {
  const { gm, player, hero, foe, put, turn, lava } = await table();
  await put(foe, 12, 8);
  await lava(column(4, 2, 5));
  await turn(hero);
  const plan = planOf(player, hero, { x: 6, y: 4 });
  expect([plan.path?.cost, plan.hazards]).toEqual([20, []]);
  expect(cells(planOf(gm, hero, { x: 6, y: 4 }).path?.cells)).toEqual(cells(plan.path?.cells));
  ack(await player.send(stepTo(player, hero, { x: 6, y: 4 })));
  expect(token(gm, hero)).toMatchObject({ x: 6, y: 4, health: { current: 60 }, movement: { spent: 20 } });
});

// Правило 14.1: про область, которую игрок не видит, стол не предупреждает и в обход не ведёт.
it('скрытую лаву путь игрока не выдаёт, мастер её обходит, а ТВ его дорогу не показывает', async () => {
  const { gm, tv, player, hero, foe, put, turn, lava } = await table();
  await put(foe, 12, 8);
  await lava(column(4, 2, 5), true);
  await turn(hero);
  const at = { x: 6, y: 4 }, blind = planOf(player, hero, at), seen = planOf(gm, hero, at);
  expect([cells(blind.path?.cells), blind.hazards, blind.dangerous().size]).toEqual([[[2, 4], [3, 4], [4, 4], [5, 4], [6, 4]], [], 0]);
  expect([seen.path?.cost, seen.hazards]).toEqual([20, []]);
  expect(planOf(gm, hero, at, [{ x: 4, y: 4 }]).hazards).toMatchObject([{ name: 'Лава', count: 1 }]);
  const trails = () => tv.traffic.filter(m => m.type === 'view' && m.view.trail).length, before = trails();
  ack(await gm.send(stepTo(gm, hero, at)));
  expect([token(gm, hero).x, trails()]).toEqual([6, before]);
  // Дорогу, где знание ничего не меняет, ТВ видит как всегда.
  ack(await gm.send(stepTo(gm, hero, { x: 7, y: 4 })));
  expect(trails()).toBe(before + 1);
  // Игрок идёт прямо, стол его дорогу принимает.
  await put(hero, 2, 4);
  await turn(hero);
  expect(await player.send(stepTo(player, hero, at))).toEqual({ type: 'ack' });
});

it('о досягаемости 10 игрок узнаёт только по отмеченным клеткам', async () => {
  const { gm, player, hero, foe, put, turn, run } = await table();
  await run(scene => { scene.tokens.find(t => t.id === foe)!.reach = 10; });
  await put(foe, 4, 2);
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  await turn(hero);
  const at = { x: 7, y: 4 };
  expect(token(player, foe)).not.toHaveProperty('reach');
  expect([planOf(player, hero, at).exits, player.view.riskyCells]).toEqual([[], expect.arrayContaining(['H5'])]);
  ack(await player.send(stepTo(player, hero, at)));
  expect(gm.view.pendingMove).toMatchObject({id:hero,exits:[{id:foe}]});
  expect(player.view.pendingMove).not.toHaveProperty('exits');
  expect(token(player, foe)).not.toHaveProperty('reach');
});

// PHB RU, с. 280: место «Стража веры» занято, бьёт полоса вокруг.
it('«Страж веры» закрыт для прохода, а полосу вокруг видно только на открытых клетках', async () => {
  const { gm, player, hero, friend, foe, put, turn, run } = await table();
  const mask = paintFog(fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', points: column(6, 0, 8), radius: 0 }, false);
  await run((scene, _put, campaign) => {
    scene.fog = mask;
    onField(campaign, scene, hero, 'guardian-of-faith', undefined, [hero, friend], { x: 8, y: 4 });
  });
  const [full] = gm.view.field!, [open] = player.view.field!;
  expect(full).toMatchObject({ closed: true, hurts: true, once: true, spares: expect.arrayContaining([hero, friend]) });
  expect(full!.near).toHaveLength(6 * 6 - 4);
  expect(open!.near).toHaveLength(6 * 5 - 4);
  expect(open!.near!.some(c => c.x === 6)).toBe(false);
  await put(foe, 11, 4);
  await turn(foe);
  expect(planOf(gm, foe, { x: 10, y: 4 })).toMatchObject({ hazards: [{ name: 'Страж веры', count: 1 }] });
  expect(planOf(gm, foe, { x: 9, y: 5 }).reason).toBe('blocked');
});

it('200 случайных досок: дорогу с телефона сервер принимает клетка в клетку', async () => {
  const { gm, player, hero, friend, foe, turn, run } = await table({ sheet: false, hp: { current: 900, max: 900, temp: 0 } });
  await turn(hero);
  let seed = 20140907, warned = 0, around = 0;
  const next = () => (seed = seed * 1103515245 + 12345 & 0x7fffffff) / 0x7fffffff, pick = (n: number) => Math.floor(next() * n);
  const { cols, rows } = defaultGrid, fire = customPlaced({ name: 'Лава', art: 'damage:fire', damage: { dice: '1', type: 'fire' }, height: 0 });
  const pool = Array.from({ length: cols * rows }, (_, i) => ({ x: i % cols, y: Math.floor(i / cols) }));
  for (let n = 0; n < 200; n++) {
    if (gm.view.prompts?.length) ack(await gm.send({ type:'undo', id:gm.view.combatUndo! }));
    await run((scene, put) => {
      const free = [...pool], take = () => free.splice(pick(free.length), 1)[0]!, some = (count: number) => Array.from({ length: count }, () => pool[pick(pool.length)]!);
      const [me, mob] = [hero, foe].map(id => scene.tokens.find(t => t.id === id)!) as [Token, Token];
      scene.tokens = scene.tokens.filter(t => [hero, friend, foe].includes(t.id));
      for (let i = 0; i < 5; i++) scene.tokens.push({ ...structuredClone(mob), id: crypto.randomUUID() });
      for (const t of scene.tokens) {
        Object.assign(t, take());
        t.movement = { speed: 30, spent: 0 };
        if (t.kind !== 'mob') continue;
        delete t.defeated;
        delete t.reach;
        if (next() < .4) t.defeated = true;
        else if (next() < .6) t.reach = 10;
      }
      Object.assign(scene.initiative!, { order: scene.tokens.map(t => t.id), scores: {} });
      for (const key of ['field', 'engine', 'waiting', 'fog'] as const) delete scene[key];
      const walls = some(8).map(({ x, y }): Wall => ({ kind: 'wall', from: { x, y }, to: next() < .5 ? { x: x + 1, y } : { x, y: y + 1 } }));
      scene.terrain = { walls };
      if (n % 3 === 0) scene.fog = some(8).filter(c => c.x !== me.x || c.y !== me.y)
        .reduce((fog, c) => paintFog(fog, defaultGrid, { kind: 'brush', points: [c], radius: 0 }, false), fillFog(defaultGrid, true));
      put({ what: fire, at: { x: 0, y: 0 }, cells: some(24) });
      put({ what: { ...fire, disguised: true }, at: { x: 0, y: 0 }, cells: some(8) });
    });
    const plan = planOf(player, hero), ways = [...plan.reachable.values()];
    if (!ways.length) continue;
    const { at } = ways[pick(ways.length)]!, chosen = planOf(player, hero, at);
    warned += chosen.hazards.length ? 1 : 0;
    around += planMove(player.view.tokens, token(player, hero), hero, at, false, player.view.grid, player.view.fog, { ground: player.view.ground }).path?.cost !== chosen.path?.cost ? 1 : 0;
    expect([cells(plan.reachable.get(coord(at))?.cells), plan.dangerous().has(coord(at))], `доска ${n}`).toEqual([cells(chosen.path?.cells), chosen.hazards.length > 0]);
    const answer = await player.send(stepTo(player, hero, at));
    expect(answer, `доска ${n}, ${coord(at)}`).not.toEqual({ type: 'reject', reason: 'stale' });
    expect(['ack', 'blocked']).toContain(answer.type === 'ack' ? 'ack' : answer.reason);
  }
  expect(gm.view.fieldRevision).toBeGreaterThan(0);
  expect([warned > 5, around > 5]).toEqual([true, true]);
}, 60_000);
