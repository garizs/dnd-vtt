import { blocksBorder, border } from '@garizs/dnd-core/data/borderStep';
import { roundsLeft } from '@garizs/dnd-core/active';
import { places } from '@garizs/dnd-core/data/places';
import { knownDoors } from './terrain.ts';
import { locksDoor, redraw, bars, concerns, facesGate, fieldCells, gateAngle, ignited, keeps, knows, nearCells, placeCells, supported, supportOf, standingWalls, type FieldView } from '@garizs/dnd-core/field';
import { distance, feetPerCell, fits as fitsSpace, spanOf } from '@garizs/dnd-core/geometry/grid';
import type { DamageType } from '@garizs/dnd-core/items';
import type { ActiveEffect, Check, OnField, Outcome, Placed } from '@garizs/dnd-core/mechanic';
import { mapChecks, mapPlaced } from '@garizs/dnd-core/rewrite';

import { battered, breakable, movedTo, thingSpace } from '@garizs/dnd-core/things';
import { randomUUID } from 'node:crypto';
import { customPlaced, diceOf } from '@vtt/shared/table/custom-place.ts';
import { effectsOf } from '@vtt/shared/table/effects.ts';
import { flightFeet, type PlaceChange, type PlaceView } from '@vtt/shared/table/field.ts';
import { revealedCells, visibleCell } from '@vtt/shared/table/fog.ts';
import { sideOf, sizeOf, spaceOf, span } from '@vtt/shared/table/footprint.ts';
import { flies } from '@vtt/shared/table/movement-speed.ts';
import { placeText, touches, writtenDc, type Touching } from '@vtt/shared/table/place-text.ts';
import { defaultGrid, inBounds, sameCell, type Cell, type Grid, type Token } from '@vtt/shared/table/protocol.ts';
import { type Campaign, type Scene } from './locations.ts';
import type { Handlers } from './modules.ts';
import { traveller } from './battle-flags.ts';
import { clearTo, openWalls, sight, type Audience } from './vision.ts';

import { clockOf } from './battle-flags.ts';
import { battleBook } from './battle-world.ts';
import { ownerOf, spokenWords } from './guise.ts';
import type { Cond, Zone } from '@garizs/dnd-core/skills/kit/index';
import { openCells, nearCells as nearArea } from '@garizs/dnd-core/engine/arena';
import { createHash } from 'node:crypto';
import type { Place } from '@garizs/dnd-core/engine/world';

export const stampOf = (campaign: Campaign, scene: Scene) => ({ round: clockOf(campaign, scene), turn: scene.turn ?? '', n: scene.engine?.clock.turn ?? 1 });
export const byStanding = ({ uid }: Pick<ActiveEffect, 'uid'>) => uid.startsWith('inside:');

export { flightFeet };
/** The limit of one scene, the same as in a campaign ZIP. Whoever puts a place checks it. */
export const maxPlaces = 200;

// ── The list ──
/** Видимая высота фигуры для прицела и расчёта, включая вопрос на промежуточной клетке. */
export function aboveGround(scene: Scene, t: Token, aloft?: string) {
  return flies(t.movement?.mode === 'fly' ? traveller(scene, t) : t) || aloft === t.id || !!scene.engine?.actors[t.id]?.position.z;
}

/** The scene as Core reads it. The dead and those who are not on the map yet stand nowhere. */
export function layoutOf(campaign: Campaign, scene: Scene, aloft?: string): FieldView {
  const { cols, rows } = scene.grid ?? defaultGrid, { tokens, terrain, field = [] } = scene;
  return {
    board: { cols, rows }, walls: standingWalls(terrain?.walls ?? [], field), field, alternating: campaign.alternating,
    creatures: tokens.filter(t => !t.away && !t.defeated).map(t => ({ id: t.id, ...spaceOf(t), side: sideOf(t), ...(border(t) && { ethereal: true as const }), ...(sizeOf(t) === 'tiny' && { tiny: true as const }),
      ...(aboveGround(scene, t, aloft) && { up: flightFeet }) })),
    now: stampOf(campaign, scene), effects: tokens.flatMap(effectsOf),
  };
}

/** The only way to write the list. An empty one is not kept. */
function keepField(scene: Scene, field: OnField[]) {
  if (field.length) scene.field = field;
  else delete scene.field;
  scene.fieldRevision = (scene.fieldRevision ?? 0) + 1;
}
/** The only way to change one. */
export function revealSite(scene: Scene, key: string) {
  const site = scene.field?.find(s => s.uid === key);
  if (site?.what.disguised) swap(scene, { ...site, what:disguise(site.what,false) });
}
export function swap(scene: Scene, next: OnField): void { keepField(scene, scene.field!.map(one => one.uid === next.uid ? next : one)); }

export function putPlace(campaign: Campaign, scene: Scene, one: Omit<OnField, 'uid' | 'since'>, _notes: string[]) {
  const placed = { ...one, uid: randomUUID(), since: stampOf(campaign, scene) };
  keepField(scene, [...scene.field ?? [], placed]);
  return placed;
}

function dropPlaces(_campaign: Campaign, scene: Scene, uids: readonly string[], _notes: string[]) {
  keepField(scene, (scene.field ?? []).filter(p => !uids.includes(p.uid)));
}
// ── What the GM draws ──
export { customPlaced };
/** One difficulty for the whole place: to avoid it and to break free of it. */
function withDc(what: Placed, dc: number): Placed {
  const set = (check: Check): Check => 'dc' in check && 'fixed' in check.dc ? { ...check, dc: { fixed: dc } } : check;
  return mapPlaced(what, h => ({ ...h, ...(h.check && { check: set(h.check) }), outcome: mapChecks(h.outcome, set) }), order => order);
}
const disguise = ({ disguised, ...what }: Placed, on: boolean): Placed => on ? { ...what, disguised: true } : what;

/** Every cell once. undefined: one of them is not on the board. */
function cellsWithin(cells: readonly Cell[], grid: Grid): Cell[] | undefined {
  if (cells.every(c => inBounds(c, grid))) return [...new Map(cells.map(({ x, y }) => [y * grid.cols + x, { x, y }])).values()];
}

function put(campaign: Campaign, scene: Scene, { what: source, cells: drawn, dc, secret }: Extract<PlaceChange, { kind: 'put' }>, notes: string[]) {
  const cells = cellsWithin(drawn, scene.grid ?? defaultGrid), custom = 'custom' in source ? source.custom : undefined;
  if (!cells?.length || (scene.field?.length ?? 0) >= maxPlaces || (custom?.damage && !diceOf(custom.damage.dice))) return 'invalid';
  const base = custom ? customPlaced(custom) : 'preset' in source && Object.hasOwn(places, source.preset) ? places[source.preset]!.what : undefined;
  if (!base) return 'invalid';
  // Lava has no save, and nothing to set the difficulty for.
  const hard = dc !== undefined && writtenDc(base) !== undefined, what = disguise(hard ? withDc(base, dc) : base, !!secret);
  const { uid } = putPlace(campaign, scene, { what, power: 0, at: cells[0]!, cells, ...(hard && { dc }) }, notes);
  notes.push(`Поставлено: «${what.name}», клеток: ${cells.length}${secret ? ', скрыто от игроков' : ''}`);
  return { id: uid };
}

/** Мастер задаёт один вид урона. У оружия виды уже сведены после защит. */
export function damagePlace(campaign: Campaign, scene: Scene, one: OnField, edit: { amount: number; type?: DamageType; at?: Cell }, notes: string[] = []) {
  const grid = scene.grid ?? defaultGrid, name = one.what.name;
  const { amount, type, at } = edit, hit = battered(one, { amount, type, at });
  if (!hit) return 'invalid';
  const { left, dealt, cells } = hit, { ruins } = one.what;
  notes.push(`«${name}»: урон ${dealt}${cells ? ', кусок сломан' : ''}`);
  // PHB RU, с. 234. The frosty air stays where the piece has stood, on the same concentration. It goes first: something has to hold it.
  if (cells?.length && ruins) putPlace(campaign, scene, { what: ruins, from: one.from, rule: one.rule, power: one.power, ...(one.chosen && { chosen: one.chosen }),
    ...(one.concentration !== undefined && { concentration: one.concentration }), at: cells[0]!, cells }, notes);
  // XGE RU, с. 153. The pillar crumbles into a heap wider than itself.
  else if (left === 'gone' && ruins) {
    const { x, y } = one.cells?.[0] ?? one.at, around = placeCells(ruins, { at: { x, y } }, grid, layoutOf(campaign, scene).walls);
    putPlace(campaign, scene, { what: ruins, from: one.from, rule: one.rule, power: one.power, at: { x, y }, ...(around && { cells: around.map(c => ({ x: c.x, y: c.y })) }) }, notes);
  }
  if (left === 'gone') {
    dropPlaces(campaign, scene, [one.uid], notes);
  }
  else swap(scene, left);
}

export const handlers: Handlers = {
  /** Only the GM: see commands.ts. The number of a new place comes with the acknowledgement. */
  place({ context, revision, change: edit }, { campaign, scene, notes }) {
    if (context !== scene.id) return 'sceneChanged';
    if (revision !== (scene.fieldRevision ?? 0)) return 'stale';
    if (edit.kind === 'put') return put(campaign, scene, edit, notes);
    const grid = scene.grid ?? defaultGrid, one = scene.field?.find(({ uid }) => uid === edit.uid);
    if (!one) return 'stale';
    const { name } = one.what;
    switch (edit.kind) {
      case 'trigger': return 'invalid';
      case 'support': {
        const changed = supported(one, edit.by);
        if (!changed) return 'invalid';
        swap(scene, changed);
        notes.push(`«${name}» — ${edit.by === 'loose' ? 'без опоры' : edit.by === 'flat' ? 'на поверхности' : 'закреплено'}`);
        return;
      }
      case 'ignite': {
        if (!inBounds(edit.at, grid)) return 'invalid';
        const changed = ignited(one, edit.at, stampOf(campaign, scene));
        if (!changed) return 'invalid';
        swap(scene, changed);
        notes.push(`Загорелось: «${name}»`);
        return;
      }
      case 'cells': {
        const cells = cellsWithin(edit.cells, grid);
        // An aura and a thing have no cells of their own to draw.
        if (!cells || !one.cells) return 'invalid';
        if (!cells.length && !one.what.reform) break;
        const { pieces, ...rest } = redraw(one, cells, stampOf(campaign, scene).round);
        // What the GM adds belongs to no piece and cannot be broken: only the pieces that are left keep their hit points.
        const whole = pieces?.map(p => ({ ...p, cells: p.cells.filter(c => cells.some(own => sameCell(own, c))) })).filter(p => p.cells.length);
        swap(scene, { ...rest, ...(whole?.length && { pieces: whole }) });
        notes.push(`«${name}», клеток: ${cells.length}`);
        return;
      }
      case 'hit': return damagePlace(campaign, scene, one, edit, notes);
      case 'move': {
        const moved = movedTo(layoutOf(campaign, scene), one, edit.at);
        if (one.what.follows || !inBounds(edit.at, grid)
          || (moved.cells ? !moved.cells.some(c => inBounds(c, grid)) : !fitsSpace(thingSpace(moved), grid))) return 'invalid';
        swap(scene, moved);
        notes.push(`Передвинуто: «${name}»`);
        return;
      }
      case 'secret': {
        const { known, ...rest } = one;
        swap(scene, { ...rest, what: disguise(one.what, edit.on) });
        notes.push(`${edit.on ? 'Скрыто от игроков' : 'Показано игрокам'}: «${name}»`);
        return;
      }
    }
    dropPlaces(campaign, scene, [one.uid], []);
    notes.push(`Убрано: «${name}»`);
  },
};

// ── What each screen learns ──
const threatens = (outcome: Outcome): boolean => Object.values(outcome).flat()
  .some(e => e.kind === 'damage' || e.kind === 'apply' || e.kind === 'ask' || (e.kind === 'check' && threatens(e.outcome)) || (e.kind === 'if' && threatens({ always: [...e.then, ...e.else ?? []] })));

function strikeCells(campaign: Campaign, scene: Scene, seat: Audience, one: OnField, cells: Cell[]) {
  if (seat.role === 'display' || one.what.ac === undefined) return [];
  const open = one.what.blocks?.includes('sight') ? { ...scene, field: scene.field?.filter(p => p !== one) } : scene;
  const grid = scene.grid ?? defaultGrid, mask = revealedCells(sight(campaign, open, seat).sightMask, grid);
  return cells.filter(at => (!mask || mask.has(at.y * grid.cols + at.x)) && breakable(one, at));
}

/** The places of this scene as this seat may know them. undefined: there is nothing to tell about. */
export function placesFor(campaign: Campaign, scene: Scene, seat: Audience, visible: ReadonlySet<string>): PlaceView[] | undefined {
  if (!scene.field?.length) return zonesFor(scene, seat, visible, campaign.alternating);
  const gm = seat.role === 'gm', view = layoutOf(campaign, scene), { cols } = view.board;
  const open = gm ? undefined : revealedCells(scene.fog, view.board);
  const looking = !gm && scene.field.some(one => one.what.onlyVisible)
    ? revealedCells(sight(campaign, scene, seat).sightMask, view.board) : undefined;
  // Everybody looks at the TV: it knows only what all the heroes on the map do.
  const eyes = seat.role === 'play' ? [seat.id] : scene.tokens.filter(t => t.kind === 'hero' && !t.away).map(t => t.id);
  const shown = scene.field.flatMap((one): PlaceView[] => {
    const { uid, what, from, exempt, since } = one, { kind, name, art, cells: form, inside, near, blocks, follows, disguised } = what;
    if (!gm && one.section?.door) return [];
    // Если остались одни замки, скрытый проём нельзя выдать самим наличием оберега.
    if (!gm && what.lockBonus && !locksDoor(one, knownDoors(scene, false))) return [];
    if (!gm && disguised && !(!gm && eyes.length && eyes.every(id => knows(one, id)))) return [];
    // An aura would show where its unseen owner stands.
    if (!gm && follows && !visible.has(from ?? '')) return [];
    const seen = (c: Cell) => (!open || open.has(c.y * cols + c.x)) &&
      (!what.onlyVisible || !looking || looking.has(c.y * cols + c.x)), cells = fieldCells(view, one).filter(seen);
    const owner = from !== undefined && visible.has(from) ? scene.tokens.find(t => t.id === from) : undefined;
    const facing = gateAngle(one);
    if (facing !== undefined && !gm && !eyes.some(id => {
      const eye = scene.tokens.find(t => t.id === id && !t.away && !t.hidden && !t.exiled);
      if (!eye || !facesGate(one, spaceOf(eye)) || seat.role === 'display' && border(eye)) return false;
      // На ТВ направление и обзор должны принадлежать одному наблюдателю.
      const { sightMask } = sight(campaign, scene, { role: 'play', id });
      return cells.some(c => visibleCell(sightMask, view.board, c));
    })) {
      return [];
    }
    const burning = one.burning?.map(f => f.at).filter(c => cells.some(own => sameCell(c, own))), support = gm && supportOf(one);
    const mine = owner && (gm || (seat.role === 'play' && seat.id === owner.id));
    if (!gm && !cells.length) return [];
    const reaches = [inside, near], hit = (keys: readonly Touching[], of = reaches) => of.some(reach => keys.some(key => reach?.[key] && threatens(reach[key].outcome)));
    const hurts = hit(touches), entry = hit(['enter']) && !hit(['step']);
    const strip = hit(touches, [near]) ? nearCells(view, one).filter(c => seen(c) && !cells.some(own => sameCell(own, c))) : [];
    const spares = exempt || what.who ? view.creatures.filter(c => visible.has(c.id) && !concerns(view, one, c)).map(c => c.id) : [];
    // Whom it lets through says what kind of creature it is: a player learns that of his own hero only.
    const repels = one.repels?.filter(id => gm || seat.role === 'play' && visible.has(id));
    const free = what.stops || exempt && blocks?.includes('move') ? view.creatures.filter(c => (gm || seat.role === 'play' && seat.id === c.id) && !bars(view, one, c)).map(c => c.id) : [];
    const kept = what.keeps || one.section?.guards ? view.creatures.filter(c => (gm || seat.role === 'play' && seat.id === c.id) && keeps(view, one, c)).map(c => c.id) : [];
    // Чужой выбор свойств скрыт. Условие по виду существа знает только сервер.
    const sensors = inside?.while?.filter(m => 'blocks' in m && m.blocks === 'entry:sensor');
    const ward = (gm || mine) && !one.repels && !what.stops && (what.anchors || sensors?.length)
      ? { cells: form, ...(what.anchors && { anchors: what.anchors }), ...(sensors?.length && { inside: { while: sensors } }) } : undefined;
    const left = roundsLeft({ since, until: what.until }, view.now), dc = gm ? one.dc ?? writtenDc(what) : undefined, note = gm && !one.repels ? placeText(what, one.budget) : undefined;
    // An aura is where its owner is. The point a place was put from may lie in the fog or beside its cells: the GM and the owner move it from there.
    const at = follows && owner ? { x: owner.x, y: owner.y } : gm || kind === 'thing' || !cells.length ? one.at : cells.find(c => sameCell(c, one.at)) ?? cells[0]!;
    const strike = strikeCells(campaign, scene, seat, one, cells);
    const shots = one.shots && (gm ? one.shots : seat.role === 'play' && one.shots[seat.id]?.length ? { [seat.id]: one.shots[seat.id]! } : undefined);
    return [{
      ...(mine && one.section && { section: { area: one.section.area, order: one.section.order, ...(one.section.layer && { layer: one.section.layer }) } }),
      uid, kind, ...named(gm, [scene], from, { name, art }), at, cells, ...(shots && { shots }), ...(ward && { ward }), ...(strike.length && { strike }), ...(facing !== undefined && { facing }), ...(kind === 'thing' && { width: thingSpace(one).width }),
      ...(what.material && !blocks?.includes('move') && { material: true }),
      ...(hurts && { hurts: true }), ...(hurts && !hit(['enter', 'step']) && { turnOnly: true }),
      ...(entry && { once: true }), ...(entry && reaches.some(r => r?.enter?.everyEntry) && { everyEntry: true }),
      ...(gm && inside?.enter?.manual && { trigger: true as const }),
      ...(support && { support }), ...(gm && what.burn && { flammable: true }), ...(burning?.length && { burning }),
      ...(strip.length && { near: strip }), ...(inside?.terrain && { difficult: true }), ...(inside?.price && { price: inside.price }), ...(what.flow && { flow: what.flow }),
      // Nobody steps into the space of a thing that takes it: «Страж веры», PHB RU p. 280.
      ...((blocks?.includes('move') && !what.keeps && !one.repels || (kind === 'thing' && what.occupies)) && { closed: true }), ...(!what.keeps && free.length && { free }), ...(kept.length && { keeps: kept }),
      ...((inside?.sight === 'blocked' || blocks?.includes('sight')) && !(!gm && eyes.length && eyes.every(id => clearTo(one, id))) && { heavy: true, ...(inside?.sight === 'blocked' && inside.light === 'dark' && { dark: true }) }),
      ...(repels?.length && { repels }), ...(blocks?.includes('attack') && { solid: true }), ...(blocksBorder(what) && { ethereal: true }), ...(what.opens && { opens: true }), ...(what.behind && { behind: what.behind }), ...(what.deflects && { deflects: true }),
      height: 'shape' in form ? form.height ?? one.cube?.size ?? form.size : 5 * spanOf(form.size), ...(follows && { follows: true }),
      ...(spares.length && { spares }), ...(owner && { from: owner.id }), ...(left > 0 && left <= 100 && { left }),
      ...(gm && disguised && { secret: true, ...(one.known?.length && { known: [...one.known] }) }), ...(dc !== undefined && { dc }), ...(note && { note }),
      ...(gm && (one.hp !== undefined || one.pieces) && { body: { ...(what.ac !== undefined && { ac: what.ac }), ...(one.pieces ? { pieces: one.pieces } : { hp: one.hp }), ...(what.weak && { weak: what.weak }) } }),
    }];
  });
  shown.push(...zonesFor(scene, seat, visible, campaign.alternating) ?? []);
  return shown.length ? shown : undefined;
}

/** Ключ Core может включать внутренний номер наложения. На экраны выдаём только адрес поля. */
export function zoneId(place: Pick<Place, 'key'>) {
  const h = createHash('sha256').update(place.key).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), '8' + h.slice(13, 16), 'a' + h.slice(17, 20), h.slice(20, 32)].join('-');
}

export function zoneAt(scene: Scene, uid: string) {
  return scene.engine?.active.find((a): a is Place => a.kind === 'zone' && zoneId(a) === uid);
}

/** Геометрию берём у исполнителя. На карте отмечаем свойства воздействий,
 * которые меняют цену пути и видимость, а действия места доступны через cards. */
function zoneAttrs(scene:Scene, zone:Zone, one:Place, cells:Cell[], owner:boolean): Partial<PlaceView> {
  const result:Partial<PlaceView> = {};
  const triggers = zone.parts.flatMap(p => p.on ? [p.on].flat() : []);
  const conditions = (c:Cond):Cond[] => c.if === 'any' || c.if === 'all' ? c.of.flatMap(conditions) : [c];
  const tests = triggers.flatMap(t => t.if?.flatMap(conditions) ?? []);
  const dangers = zone.parts.filter(p => !!p.on && (p.check || p.do?.some(d => d.do === 'damage' || d.do === 'apply')));
  if (zone.parts.some(p => p.do?.some(d => d.do==='clear' && d.burns))) {
    result.flammable = true;
    const lit = scene.engine?.active.flatMap(b => b.kind === 'zone' && b.burns === one.key ? b.area.cells ?? [] : []).filter(c => cells.some(own => sameCell(own, c)));
    if (lit?.length) result.burning = lit.map(({ x, y }) => ({ x, y }));
  }
  if (dangers.length) {
    result.hurts = true;
    if (dangers.every(p => p.on && [p.on].flat().every(t => t.at === 'turnEnd' || t.at === 'turnStart'))) result.turnOnly = true;
  }
  if (triggers.some(t=>t.at==='entered' && 'repeats' in t && t.repeats)) result.everyEntry=true;
  if (triggers.some(t=>t.at==='entered') || tests.some(c=>c.if==='firstTime' && c.per==='turn')) result.once = true;
  if (zone.mods.some(m=>m.m === 'difficult')) result.difficult = true;
  for (const m of zone.mods) {
    if (m.m === 'costly' && m.if?.some(c => c.if === 'againstWind')) {
      const turn = (one.flow ?? 0) * Math.PI / 4;
      if (one.flow !== undefined) result.flow = { x: Math.round(Math.sin(turn)), y: -Math.round(Math.cos(turn)) };
    } else if (m.m === 'costly') { result.price = m.times; result.difficult = true; }
    if (m.m === 'dark') result.heavy = result.dark = true;
    if (m.m === 'obscured' && m.how === 'heavy') result.heavy = true;
  }
  if (zone.blocks?.includes('ethereal')) result.ethereal = true;
  if (zone.passage) result.opens = true;
  if (zone.madeOfForce) result.creation = {material:'force', invisible:zone.invisible,noDispel:zone.noDispel};
  if (!zone.noDispel && one.origin.startsWith('spell:')) result.dispellable = true;
  if (zone.body || one.pieces) result.strike=cells;
  if (one.area.size===0 || one.area.s==='square' && zone.blocks?.includes('move')) {
    result.kind='thing';
    result.width = Math.max(1, Math.ceil(one.area.size / feetPerCell));
  }
  const close = tests.find(c => c.if === 'nearZone' && c.zone === 'this');
  if (close?.if === 'nearZone' && typeof close.feet === 'number') {
    const origin = one.follows && scene.engine?.actors[one.follows]?.position || one.at;
    const extra = nearArea(one.area, origin, close.feet, scene.grid ?? defaultGrid);
    if (extra.length) result.near = extra;
  }
  if (!owner) return result;
  const actor=scene.engine?.actors[one.source];
  for (const part of zone.parts) {
    const cost=part.how.kind==='how' && part.how.id;
    if (cost!=='action' && cost!=='bonus') continue;
    if (part.do?.some(d=>d.do==='end' && Array.isArray(d.what) && d.what.includes('this'))) result.dismiss=cost;
    const shift=part.do?.find(d=>d.do==='shift');
    if (!shift || typeof shift.feet!=='number') continue;
    result.order={feet:shift.feet,cost,...(one.origin.startsWith('spell:')&&{spell:one.origin.slice(6)}),
      ...(actor && !actor.turn[cost] && {spent:true})};
  }
  return result;
}

/** Паутина под ногами видна всем, а чья она, у моба под чужим именем не сказано. */
const named = (gm: boolean, scenes: Scene[], from: string | undefined, said: { name: string; art: string }) => {
  const { name, art = '' } = gm || from === undefined ? said : spokenWords(ownerOf(scenes, from), said);
  return { name, art };
};
function zonesFor(scene: Scene, seat: Audience, visible: ReadonlySet<string>, alternating?: boolean): PlaceView[] | undefined {
  const zones = scene.engine?.active.filter((a): a is Place => a.kind === 'zone' && !scene.field?.some(p => p.uid === a.key));
  if (!zones?.length || !scene.engine) return;
  const gm = seat.role === 'gm', board = scene.grid ?? defaultGrid;
  const open = gm ? undefined : revealedCells(scene.fog, board);
  const shown = zones.flatMap((one): PlaceView[] => {
    const zone = battleBook.of('zone', one.ref);
    const mine = seat.role === 'play' && seat.id === one.source;
    const informed = seat.role === 'play' && one.known?.includes(seat.id);
    if (!zone || !gm && (!mine && (one.unseen || !informed && (one.hidden ?? (zone.hidden || zone.visibleOnlyTo))) ||
        one.follows && !visible.has(one.follows))) return [];
    const origin = one.follows && scene.engine?.actors[one.follows]?.position || one.at;
    const cells: Cell[] = [];
    const append = (at: Cell) => {
      if (inBounds(at, board) && (!open || open.has(at.y * board.cols + at.x)) && !one.gaps?.some(c => sameCell(c, at)))
        cells.push({ x: at.x, y: at.y });
    };
    const carrier = one.follows && scene.tokens.find(t => t.id === one.follows), body = carrier ? one.area.s === 'sphere' ? span(carrier) : undefined : one.body;
    openCells(openWalls(scene), one.area, origin, board, { near: one.near, corners: zone.corners,
      body: one.area.cells || !one.area.size ? undefined : body ?? (one.area.reach && one.area.s === 'sphere' ? 1 : undefined) },
      (a, b) => distance([a, b], alternating)).forEach(append);
    if (!cells.length && !gm) return [];
    const at = gm || cells.some(c => sameCell(c, origin)) ? { x: origin.x, y: origin.y } : cells[0]!;
    const spares = Object.keys(scene.engine?.actors ?? {}).filter(id => one.spare.includes(id) && visible.has(id));
    const rounds = one.expiry.find(e => e.rounds !== undefined)?.rounds;
    const details = zoneAttrs(scene,zone,one,cells,gm || mine);
    if (gm) {
      const actor=scene.engine?.actors[one.source];
      const spell=battleBook.of('spell',one.origin);
      const chosen=spell?.parts.flatMap(p=>p.choose ?? []).flatMap(choice =>
        choice.from.filter(item=>one.choices['choice:'+choice.id]?.includes(item.kind+':'+item.id)).map(item=>item.name));
      if (chosen?.length) details.note=chosen.join(', ');
      if (zone.parts.some(p=>p.check?.check==='save'))
        details.dc=one.dc ?? actor?.magic?.[one.origin]?.[0]?.dc ?? actor?.spellDc;
    }
    if (open && details.near) details.near = details.near.filter(c => open.has(c.y * board.cols + c.x));
    return [{
      uid: zoneId(one), kind: one.area.s === 'wall' ? 'wall' : 'zone', ...named(gm, [scene], one.source, { name: zone.name, art: one.origin.replace(/^skill:/, 'feature:') }), at, cells,
      ...(visible.has(one.source) && { from: one.source }), ...(spares.length && { spares }),
      ...(one.follows && { follows: true }), ...(one.area.height !== undefined && { height: one.area.height }),
      ...(zone.blocks?.includes('move') && { closed: true }), ...(zone.blocks?.includes('sight') && { heavy: true }),
      ...(zone.blocks?.includes('shots') && { solid: true }), ...(zone.ground === 'difficult' && { difficult: true }),
      ...(zone.parts.some(p => p.do?.some(d => d.do === 'damage')) && { hurts: true }),
      ...details,
      ...(gm && one.hidden && { secret: true, ...(one.known?.length && {known:one.known}) }), ...(gm && one.dc !== undefined && { dc: one.dc }),
      ...(gm && (one.pieces || one.hp !== undefined) && { body: one.pieces ? { pieces: one.pieces } : { hp: one.hp } }),
      ...(rounds && !one.hidden && { left: rounds }),
    }];
  });
  return shown.length ? shown : undefined;
}
