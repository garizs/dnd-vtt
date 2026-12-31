import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PlaceView } from '@vtt/shared/table/field.ts';
import { planMove } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { RouteInk } from './RouteInk.tsx';
import { routePortion } from './route-portion.ts';

const hero: Token = {
  name: 'Мира', kind: 'hero', id: 'hero', x: 0, y: 0, portrait: null, color: colors[0],
  movement: { speed: 30, spent: 0 },
};
const view: View = {
  turn: hero.id, self: hero.id, tokens: [hero], map: null, initiative: { round: 1, revision: 1, order: [hero.id] },
};
const at = { x: 10, y: 0 };
function planFor(v: View, waypoints?: Cell[], end = at) {
  return planMove(v.tokens, v.tokens[0]!, v.turn, end, false, v.grid, v.fog, {
    ground: v.ground, strictness: v.strictness, alternating: v.alternating, field: v.field, waypoints,
  });
}

describe('путь за пределы оставшегося движения', () => {
  it('помечает остановку и остаток, линия рвётся на границе движения', () => {
    const plan = planFor(view);
    const portion = routePortion(plan, view, hero)!;
    expect(portion).toMatchObject({ at: { x: 6, y: 0 }, cost: 30, cells: plan.path!.cells.slice(0, 7) });
    const route = plan.path!.cells.map(p => ({ x: p.x + .5, y: p.y + .5 }));
    const ink = renderToStaticMarkup(<svg><RouteInk plan={plan} view={view} actor={hero} route={route}
      points={route.map(p => p.x * 100 + ',' + p.y * 100).join(' ')} /></svg>);
    expect(ink).toContain('data-testid="route-available"');
    expect(ink).toContain('data-testid="route-stop" transform="translate(650,50)"');
    expect(ink).toContain('d="M650,50L750,50L850,50L950,50L1050,50"');
    expect(ink).toContain('data-testid="route-arrow"');
  });

  it('не останавливается на союзнике и учитывает стоимость прохода сквозь него', () => {
    const ally = { ...hero, id: 'ally', x: 3 };
    for (const spent of [10, 5]) {
      const actor = { ...hero, movement: { speed: 30, spent } };
      const v = { ...view, tokens: [actor, ally], grid: { ...defaultGrid, rows: 1 } };
      const portion = routePortion(planFor(v), v, actor)!;
      expect([portion.at.x, portion.cost]).toEqual(spent === 10 ? [2, 10] : [4, 25]);
    }
  });

  it('повторяет доступный отрезок с чередованием диагоналей и только пройденными точками', () => {
    const actor = { ...hero, movement: { speed: 30, spent: 5, odd: true } };
    const v = { ...view, tokens: [actor], alternating: true };
    const waypoints = [{ x: 1, y: 1 }, { x: 9, y: 1 }];
    const plan = planFor(v, waypoints);
    const portion = routePortion(plan, v, actor)!;
    expect(portion.waypoints).toEqual(waypoints.slice(0, 1));
    expect(portion.cost).toBe(25);
    expect(portion.cells).toEqual(plan.path!.cells.slice(0, 5));
    const replay = planFor(v, portion.waypoints, portion.at);
    expect(replay.reason).toBeUndefined();
    expect(replay.path!.cells).toEqual(portion.cells);
    expect(replay.path!.cost).toBe(portion.cost);
  });

  it('не предлагает шаг при обрыве пути, нулевом остатке, вне хода и мастеру', () => {
    const blocked: View = { ...view, grid: { ...defaultGrid, rows: 1 },
      ground: { relief: { edges: { '3,0,E': 'cliff' }, heights: {} } } };
    const tired = { ...hero, movement: { speed: 30, spent: 30 } };
    expect(planFor(blocked).reason).toBe('blocked');
    for (const v of [blocked, { ...view, tokens: [tired] }, { ...view, turn: 'other' },
      { ...view, turn: null }, { ...view, self: undefined }]) {
      expect(routePortion(planFor(v), v, v.tokens[0]!)).toBeUndefined();
    }
  });

  it('называет лаву на доступной части пути, а за ней нет', () => {
    const lava: PlaceView = { uid: 'lava', kind: 'zone', name: 'Лава', art: 'damage:fire', at: { x: 2, y: 0 }, cells: [{ x: 2, y: 0 }, { x: 8, y: 0 }], hurts: true, height: 0 };
    const far: View = { ...view, grid: { ...defaultGrid, rows: 1 }, field: [lava] };
    expect(planFor(far).hazards).toMatchObject([{ name: 'Лава', count: 2 }]);
    expect(routePortion(planFor(far), far, hero)).toMatchObject({ cost: 30, hazards: [{ name: 'Лава', count: 1 }] });
  });
});
