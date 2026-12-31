import { expect, it } from 'vitest';
import { fromFlags } from './effects.ts';
import type { PlaceView } from './field.ts';
import { planMove, riskyDestinations, type RouteOptions } from './movement.ts';
import { colors, type Cell, type Token } from './protocol.ts';

/* Rule 14.1: a place strikes for every cell, so the table leads around it while the movement is enough,
 * and names what is left before the first step. */

const cell = (x: number, y = 0): Cell => ({ x, y });
const column = (x: number, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => cell(x, from + i));
const row = (y: number, ...xs: number[]) => xs.map(x => cell(x, y));
const hero = (more: Partial<Token> = {}): Token => ({
  id: 'hero', name: 'Лия', kind: 'hero', x: 0, y: 3, color: colors[0], portrait: null, movement: { speed: 30, spent: 0 }, ...more,
});
const mob = (id: string, at: Cell, more: Partial<Token> = {}): Token => hero({ id, name: id, kind: 'mob', ...at, ...more });
const large = { figure: { size: 'large', side: 'enemy', facing: 0 } } as const;
const place = (name: string, cells: Cell[], more: Partial<PlaceView> = {}): PlaceView =>
  ({ uid: name + JSON.stringify(cells[0]), kind: 'zone', name, art: 'damage:fire', at: cells[0]!, cells, height: 5, ...more });
const lava = (...cells: Cell[]) => place('Лава', cells, { hurts: true, height: 0 });
const speed = (n: number) => ({ movement: { speed: n, spent: 0 } });

const board = { cols: 5, rows: 7 }, wall = lava(...column(2, 0, 5));
const route = (actor: Token, to: Cell, field: PlaceView[], { others = [], turn = actor.id, grid = board, ...options }:
  RouteOptions & { others?: Token[]; turn?: string | null; grid?: typeof board } = {}) =>
  planMove([actor, ...others], actor, turn, to, false, grid, undefined, { field, ...options });
const lane = (cols: number) => ({ cols, rows: 1 });

it('leads around the lava while the movement is enough, and warns when it is not', () => {
  const around = route(hero(), cell(4, 3), [wall]);
  expect(around.path).toMatchObject({ cost: 30 });
  expect(around.path!.cells.some(c => c.x === 2 && c.y < 6)).toBe(false);
  expect(around.hazards).toEqual([]);
  // The lava itself is dangerous, and so is what lies behind it farther than the way around.
  expect(['E4', 'D4', 'C7', 'C4', 'E3'].map(key => around.dangerous().has(key))).toEqual([false, false, false, true, true]);
  // The cells on the screen, the line and the server have one and the same way.
  expect(around.reachable.get('E4')).toBe(around.path);
  expect(around.paths.get('E4')).toBe(around.path);

  const through = route(hero(speed(25)), cell(4, 3), [wall]);
  expect(through.path).toMatchObject({ cost: 20 });
  expect(through.hazards).toEqual([{ uid: wall.uid, name: 'Лава', art: 'damage:fire', count: 1, cells: [expect.objectContaining({ x: 2 })] }]);
  expect(through.reachable.get('E4')).toBe(through.path);
  expect(through.dangerous().has('E4')).toBe(true);
  // Without turns nothing limits the way.
  expect(route(hero(speed(25)), cell(4, 3), [wall], { turn: null })).toMatchObject({ path: { cost: 30 }, hazards: [] });
  // The points of the player stay: the way through them cannot avoid it.
  expect(route(hero(), cell(4, 3), [wall], { waypoints: [cell(2, 3)] })).toMatchObject({ path: { cost: 20 }, hazards: [{ count: 1 }] });
  // The rules of movement are off: the straight way, and the lava is still named.
  expect(route(hero(), cell(4, 3), [wall], { strictness: 'off' })).toMatchObject({ path: { cost: 20 }, hazards: [{ count: 1 }] });
});

it('counts a strike for every step, once for a large figure, one name once on a cell', () => {
  const start = hero({ y: 0 });
  expect(route(start, cell(4), [lava(...row(0, 1, 2, 3))], { grid: lane(5) }).hazards).toMatchObject([{ name: 'Лава', count: 3, cells: row(0, 1, 2, 3) }]);
  // The cell of the start and the step out are free.
  expect(route(start, cell(2), [lava(cell(0))], { grid: lane(3) }).hazards).toEqual([]);
  const ogre = mob('Огр', cell(0), large);
  expect(route(ogre, cell(4), [lava(cell(3), cell(3, 1))], { grid: { cols: 6, rows: 2 } }).hazards).toMatchObject([{ count: 2 }]);
  // Two spots of one name overlap on the second cell, the gas there is another place.
  const mixed = [lava(cell(1), cell(2)), lava(cell(2), cell(3)), place('Газ', [cell(2)], { hurts: true })];
  expect(route(start, cell(4), mixed, { grid: lane(5) }).hazards.map(h => [h.name, h.count])).toEqual([['Лава', 3], ['Газ', 1]]);
  // Smoke threatens nobody.
  expect(route(start, cell(4), [place('Дым', [cell(2)], { heavy: true })], { grid: lane(5) }).hazards).toEqual([]);
});

it('of the ways of one price takes the one with fewer strikes, then the one past the enemy', () => {
  // Nobody gets to the other side but through two cells of lava above or one below.
  const grid = { cols: 4, rows: 2 }, field = [lava(...row(0, 1, 2), cell(1, 1))];
  expect(route(hero({ y: 0 }), cell(3), field, { grid })).toMatchObject({ path: { cost: 15 }, hazards: [{ count: 1 }] });
  const guard = mob('Волк', cell(1)), walk = (others: Token[]) => route(hero({ y: 1 }), cell(3, 2), [], { grid: { cols: 4, rows: 5 }, others }).path!;
  const past = walk([guard]);
  expect([past.cost, walk([]).cost]).toEqual([15, 15]);
  expect(planMove([hero({ y: 2 }), mob('Волк', cell(2, 0))], hero({ y: 2 }), 'hero', cell(4, 2), false, { cols: 5, rows: 4 }))
    .toMatchObject({ path: { cost: 20 }, exits: [] });
});

it('14.1 и 7.8. Два входа за ход отличаются от двух шагов внутри. За проход через тьму урона нет', () => {
  const walk = (more: Partial<PlaceView>) => route(hero({ y: 0 }), cell(6),
    [place('Область', row(0, 1, 2, 4, 5), { hurts: true, ...more })], { grid: lane(7) });
  expect(walk({ once: true }).hazards).toMatchObject([{ count: 1, cells: [cell(1)] }]);
  expect(walk({ once: true, everyEntry: true }).hazards).toMatchObject([{ count: 2, cells: [cell(1), cell(4)] }]);
  expect(walk({ turnOnly: true }).hazards).toEqual([]);
  expect(walk({ turnOnly: true }).dangerous().size).toBe(0);
});

it('a spell strikes for the entry only, and its owner walks free in it', () => {
  const aura = place('Духовные стражи', row(0, 2, 3, 4), { hurts: true, once: true, follows: true, from: 'cleric', spares: ['cleric', 'friend'], difficult: true, height: 15 });
  const walk = (id: string, x = 0) => route(hero({ id, x, y: 0 }), cell(6), [aura], { grid: lane(7), turn: null });
  expect(walk('foe').hazards).toMatchObject([{ name: 'Духовные стражи', count: 1, cells: [cell(2)] }]);
  // It is already inside.
  expect(walk('foe', 3).hazards).toEqual([]);
  for (const id of ['friend', 'cleric']) {
    const plan = route(hero({ id, y: 0 }), cell(6), [aura], { grid: lane(7) });
    expect([id, plan.hazards, plan.path?.cost]).toEqual([id, [], 30]);
  }
  // PHB RU p. 280: the strip around the guardian strikes the first step in it as well, and nobody walks through the thing.
  const guardian = place('Страж веры', [cell(3)], { kind: 'thing', closed: true, hurts: true, once: true, near: row(0, 1, 2, 4, 5), height: 10 });
  expect(route(hero({ x: 0, y: 0 }), cell(2), [guardian], { grid: lane(7) }).hazards).toMatchObject([{ count: 1, cells: [cell(1)] }]);
  expect(route(hero({ x: 1, y: 0 }), cell(2), [guardian], { grid: lane(7) }).hazards).toMatchObject([{ count: 1 }]);
  expect(route(hero({ y: 0 }), cell(6), [guardian], { grid: lane(7) })).toMatchObject({ reason: 'blocked', path: undefined });
  expect(route(hero({ y: 0 }), cell(3), [guardian], { grid: lane(7) }).reason).toBe('blocked');
});

// PHB RU pp. 190–191: several causes of difficult ground cost once, crawling adds a foot to a foot.
it('adds the difficult ground of a place to the painted one, and looks at the height for whoever flies', () => {
  const web = place('Паутина', row(0, 1), { difficult: true }), start = hero({ y: 0 }), grid = lane(3);
  const price = (actor: Token, options: RouteOptions = {}) => route(actor, cell(2), [web], { grid, ...options }).path?.cost;
  expect(price(start)).toBe(15);
  expect(price(start, { ground: { difficult: '4' } })).toBe(15);
  expect(price(start, { ground: { difficult: '6' } })).toBe(20);
  const prone = hero({ y: 0, effects: fromFlags('hero', { prone: true }) });
  expect(price(prone)).toBe(25);
  const flying = hero({ y: 0, movement: { speed: 30, spent: 0, speeds: { fly: 30 }, mode: 'fly' } });
  const fly = (one: PlaceView, actor = flying) => route(actor, cell(2), [one], { grid });
  expect(fly(lava(cell(1))).hazards).toEqual([]);
  expect(fly(place('Газ', [cell(1)], { hurts: true, height: 10 })).hazards).toMatchObject([{ count: 1 }]);
  expect(fly(place('Огонь', [cell(1)], { closed: true })).path?.cost).toBe(10);
  expect(fly(place('Огонь', [cell(1)], { closed: true, height: 10 })).reason).toBe('blocked');
  // Whoever lies does not fly.
  expect(fly(lava(cell(1)), { ...flying, effects: fromFlags('hero', { prone: true }) }).hazards).toMatchObject([{ count: 1 }]);
});

// The owner's decision, docs/decisions.md: nobody walks over a body. A hero at zero hit points is alive.
it('a body closes the way for everybody, a hero at zero does not', () => {
  const start = hero({ y: 0 }), grid = lane(3);
  const walk = (others: Token[], actor = start, turn: string | null = actor.id) => route(actor, cell(2), [], { grid, others, turn });
  const body = mob('Гоблин', cell(1), { defeated: true }), down = hero({ id: 'friend', ...cell(1), health: { current: 0, max: 9, temp: 0 } });
  expect(walk([body])).toMatchObject({ reason: 'blocked' });
  expect(walk([body], mob('Орк', cell(0)))).toMatchObject({ reason: 'blocked' });
  expect(walk([{ ...down, defeated: true }]).reason).toBe('blocked');
  expect(walk([]).path?.cost).toBe(10);
  expect(walk([down]).path?.cost).toBe(15);
  expect(route(start, cell(1), [], { grid, others: [down] }).reason).toBe('occupied');
  // The fight is over, the body still lies there.
  expect(walk([body], start, null)).toMatchObject({ reason: 'blocked' });
  expect(walk([down], start, null).path?.cost).toBe(10);
});

it('chooses the way by the usual reach when the true one is a secret, and counts the exits by the true one', () => {
  const actor = hero({ y: 2 }), grid = { cols: 7, rows: 5 }, ogre = mob('Огр', cell(2, 0), { reach: 10 }), known: Token = { ...ogre };
  delete known.reach;
  const phone = route(actor, cell(6, 2), [], { grid, others: [known] }), server = route(actor, cell(6, 2), [], { grid, others: [ogre], plainReach: true });
  expect(server.path?.cells).toEqual(phone.path?.cells);
  expect([phone.exits, server.exits.map(exit => exit.id)]).toEqual([[], ['Огр']]);
  expect(riskyDestinations([actor, ogre], actor, server)).toContain('G3');
});

it('stays quick on a large map with places', () => {
  const grid = { cols: 60, rows: 60 }, spots = [5, 15, 25, 35, 45, 55].map(x => lava(...column(x, 3, 56)));
  const field = [...spots, place('Паутина', row(30, 1, 2, 3, 4), { difficult: true, hurts: true, once: true })];
  const others = Array.from({ length: 30 }, (_, i) => mob('m' + i, cell(3 + (i * 7) % 55, 2 + (i * 11) % 56)));
  const actor = hero({ x: 30, y: 30 });
  const run = () => {
    const from = performance.now(), plan = route(actor, cell(36, 30), field, { grid, others });
    riskyDestinations([actor, ...others], actor, plan);
    plan.dangerous();
    return performance.now() - from;
  };
  expect(Math.min(...Array.from({ length: 5 }, run))).toBeLessThan(30);
});
