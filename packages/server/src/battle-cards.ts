import { terrainFor } from './terrain.ts';
import { createHash } from 'node:crypto';
import { cards, forecast, type Card } from '@garizs/dnd-core/engine/forecast';
import { controllerOf } from '@garizs/dnd-core/engine/bodies';
import { openWorld } from '@garizs/dnd-core/engine/public';
import type { Actor, Price, Use, World } from '@garizs/dnd-core/engine/world';
import { inBounds } from '@garizs/dnd-core/geometry/grid';
import type { BattleCard, BattleForecast, BattlePlay, BattlePreview, BattlePrice, BattleTurn } from '@vtt/shared/table/battle.ts';
import { visibleCell } from '@vtt/shared/table/fog.ts';
import { defaultGrid, type Cell } from '@vtt/shared/table/protocol.ts';
import { placesFor, zoneAt } from './places.ts';
import { masterView, ownerView } from './battle-flags.ts';
import { ownerOf, spokenWords } from './guise.ts';
import { battlePrompts, type BattleSeat } from './battle-prompts.ts';
import type { Campaign, Scene } from './locations.ts';
import { friendsAtHand } from './battle-senses.ts';
import { sight, type Audience } from './vision.ts';

export function battleSeat(campaign: Campaign, scene: Scene, world: World, seat: Audience, visible: ReadonlySet<string>): BattleSeat & { /** Героем распоряжается не его игрок. Мастеру — только те, кого ведёт он сам. */ ruled: (id: string) => boolean } {
  const gm = seat.role === 'gm';
  const by = seat.role === 'play' ? seat.id : gm ? 'gm' : '';
  const controllers = new Map<string, string | undefined>();
  /** Герой, чей игрок ведёт эту фигуру. Нет такого: её ведёт мастер. */
  const leader = (id: string): string | undefined => {
    const seen = new Set<string>();
    for (let step: string | undefined = id; step && !seen.has(step);) {
      seen.add(step);
      const body: Actor | undefined = world.state.actors[step];
      if (!body) return;
      if (!controllers.has(step)) controllers.set(step, controllerOf(world, step));
      const controller = controllers.get(step);
      if (!controller) return scene.tokens.some(t => t.id === step && t.kind === 'hero') ? step : undefined;
      step = controller;
    }
    return undefined;
  };
  const controls = (id: string) => gm || seat.role === 'play' && leader(id) === by;
  // Вещь владельца можно выбрать, даже когда её нет среди фигур карты.
  // При совпавших номерах права на фигуру проверяются отдельно.
  const belongings = (owner: string) => [
    ...(world.state.actors[owner]?.items ?? []),
    ...world.state.ground?.flatMap(g => g.item.owner === owner ? [g.item] : []) ?? [],
  ].filter(i => !Object.hasOwn(world.state.actors, i.id));
  const personal = new Map(belongings(by).map(i => [i.id, i.name]));
  const hands = new Map<string,Set<string>>();
  return { by, controls, ruled: id => !!world.state.actors[id] && leader(id) !== id && (!gm || !leader(id)), visible: id => !world.state.actors[id]?.detached && (gm || visible.has(id) || personal.has(id)),
    near(actor, id) {
      if (!gm && actor !== by) return false;
      if (!hands.has(actor)) hands.set(actor,new Set(friendsAtHand(campaign,scene,actor).map(t => t.id)));
      return hands.get(actor)!.has(id);
    },
    asHero(id) {
      if (!gm || !scene.tokens.some(t => t.id === id && t.kind === 'hero')) return;
      return new Set([...sight(campaign, scene, { role: 'play', id }).visible, ...belongings(id).map(i => i.id)]);
    },
    seesSite: id => !!placesFor(campaign, scene, seat, visible)?.some(p=>p.uid===id) ||
      !!scene.field?.find(p=>p.uid===id && !p.what.disguised && !p.secret && (p.cells ?? [p.at]).some(c=>visibleCell(scene.fog,scene.grid??defaultGrid,c))),
    atPlace(id, point) {
      // Только показанная этому участнику секция, даже при подстановке известного номера.
      const place = placesFor(campaign, scene, seat, visible)?.find(p => p.uid === id);
      if (!place?.cells?.some(c => c.x === point.x && c.y === point.y)) return;
      return zoneAt(scene, id)?.key ?? scene.field?.find(p => p.uid === id)?.uid;
    },
    hidden: id => !!scene.tokens.find(t => t.id === id)?.hidden,
    enemyDice: id => scene.tokens.some(t => t.id === id && t.kind === 'mob'),
    caption(command) {
      if (command.type !== 'use' && command.type !== 'attack') return;
      const item = world.state.actors[command.actor]?.items.find(i => i.id === command.weapon);
      if (command.type === 'attack') return item?.name;
      const entry = world.book.get(command.skill);
      return item?.name ?? entry?.name;
    },
    name(id) {
      const token = scene.tokens.find(t => t.id === id);
      return token && !gm && token.reveal?.name === false ? '???' : token?.name ?? personal.get(id);
    },
    action: key => world.book.get(key)?.name,
    aloud(who, key, said) {
      if (gm) return said;
      const owner = ownerOf([scene], who, key);
      // Наложившего уже нет за столом: был ли он под чужим именем, проверить не по кому.
      return owner !== 'gone' ? spokenWords(owner, said) : key && 'label' in said && said.label === world.book.get(key)?.name ? { ...said, label: 'Эффект', art: undefined } : said;
    },
    effect(id, key) {
      const live = world.state.active.find(a => a.key === key);
      if (!gm && (!live || live.hidden)) return;
      const shown = gm ? masterView(scene, id) : ownerView(scene, id, visible);
      return shown?.find(e => e.uid === key)?.name ?? 'Спасбросок';
    },
    digital(id) {
      const token = scene.tokens.find(t => t.id === id);
      const mode = token?.kind === 'hero' ? token.dice : campaign.dice;
      return !mode || mode === 'table';
    } };
}

function publicWorld(world: World, seat: BattleSeat): World {
  if (seat.by === 'gm') return world;
  const ids = Object.keys(world.state.actors);
  return openWorld(world, ids.filter(seat.controls), ids.filter(id => seat.visible(id) || !!seat.near?.(seat.by,id)));
}
// Номер всей сцены менялся бы и при ходе двух невидимых врагов.
function revision(scene: Scene, seat: BattleSeat, id: string) {
  if (seat.by === 'gm') return scene.battleRevision ?? 0;
  const own = scene.tokens.find(t => t.id === id);
  // Пустые записи движка приходят и от боя в закрытой сцене мастера. Карточки героя от них не меняются.
  const actor = scene.engine?.actors[id], stock = actor && Object.keys(actor.stock).length ? actor.stock : null;
  const numbers = [scene.revision, own?.actions?.revision, own?.healthRevision, own?.slots?.revision,
    own?.x, own?.y, own?.movement?.spent, scene.mapRevision, terrainFor(scene,false),
    // Второй удар из трёх не трогает ни действия, ни хитов: без счёта ударов прежняя карточка сошла бы за новую.
    scene.initiative ? actor?.turn : null, stock];
  return createHash('sha256').update(JSON.stringify(numbers)).digest().readUInt32BE();
}
const address = (scene: Scene, seat: BattleSeat, card: Card) =>
  createHash('sha256').update(JSON.stringify([scene.id, revision(scene, seat, card.by), card.by, card.id, card.command])).digest('base64url');
function price(seat: BattleSeat, costs: readonly Price[]): BattlePrice[] {
  return costs.map(({ ref: _ref, payer, ...rest }) => payer && seat.visible(payer) ? { ...rest, payer } : rest);
}
/** Помощь соседу принадлежит его состоянию. В открытом мире эта запись может
 * быть скрыта. Берём только разрешённую часть и обычную цену помощника. */
const helps = (card: Card) => 'help' in card && card.help === true;
function availableTo(world: World, show: World, seat: BattleSeat, id: string, outside: boolean) {
  const timing = outside ? 'scene' : false;
  const own = cards(show, id, timing);
  if (seat.by === 'gm') return own;
  const ordinary = own.filter(c => !helps(c));
  const exposed = world.state.active.filter(a => a.bearer !== id && !a.hidden && seat.visible(a.bearer));
  if (!exposed.length) return ordinary;
  const extra = cards(world, id, timing).filter(c => {
    if (c.by !== id || c.command.by !== id) return false;
    const effect = exposed.find(a => a.key === c.command.active && a.bearer === c.command.actor);
    if (!effect) return false;
    if (helps(c)) return c.costs.every(p => p.kind === 'action' && (!p.payer || p.payer === id));
    // Приказы собственному эффекту на видимом противнике отдаёт наложивший.
    return effect.source === id && !ordinary.some(g => g.command.active === effect.key && g.command.part === c.command.part);
  });
  return ordinary.concat(extra);
}
function showCard(scene: Scene, seat: BattleSeat, card: Card): BattleCard {
  if (seat.by !== 'gm' && helps(card)) return {
    id: address(scene, seat, card), name: card.name, category: 'effect', aim: { kind: 'self' },
    costs: card.costs.map(({ kind, count }) => ({ kind, count })),
    ...(card.reason && { reason: 'Недоступно' }),
  };
  const { name, art, part, weapon, level, category, costs, time, aim, reason, gives } = card;
  return { id: address(scene, seat, card), name, art, part, weapon, level, category,
    ...(card.icon && { icon: card.icon }), ...(card.hides && { hides: true as const }), ...(gives && { gives }),
    ...(card.command.weapon && { arm: card.command.weapon }), ...(card.command.magic && { source: card.command.magic }), ...(card.command.item && { item: card.command.item }),
    costs: price(seat, costs), ...(time && { time }),
    aim: { ...aim, ...(aim.targets && { targets: aim.targets.filter(id => seat.visible(id) || aim.touch && seat.near?.(card.actor,id)) }) }, reason };
}

/** Отвечать на реакции можно и за закрытой картой. Карточки боя видны только на ней. */
export function battleView(scene: Scene, world: World, seat: BattleSeat, covered = false) {
  const prompts = battlePrompts(scene.waiting, seat);
  if (!scene.waiting) for (const check of scene.checks ?? []) prompts.push(...battlePrompts(check,seat));
  if (!scene.waiting && seat.by === 'gm') for (const t of scene.tokens) {
    if (t.kind === 'mob' && !t.mood && t.moodTo) prompts.push({
      id: t.id, kind: 'mood', to: t.id, at: t.moodTo.at, by: t.moodTo.heroes.at(-1), label: 'Намерение', choices: [{ id: 'done', label: 'Без ответа' }],
    });
  }
  const battle: BattleTurn[] = [];
  if (!covered && !scene.waiting && !scene.initiativeCall) {
    const show = publicWorld(world, seat);
    for (const id of Object.keys(show.state.actors)) {
      if (show.state.actors[id]?.detached || !seat.controls(id) || !seat.visible(id)) continue;
      const available = availableTo(world, show, seat, id, !scene.turn && !scene.initiative);
      // Без приказа призванный не действует, но ходит сам: ход его хозяина остаётся на телефоне и без карточек.
      if (available.length || id === scene.turn) battle.push({ id, revision: revision(scene, seat, id),
        initiativeRevision: scene.initiative ? scene.revision : null, cards: available.map(card => showCard(scene, seat, card)) });
    }
  }
  return { ...(battle.length && { battle }), ...(prompts.length && { prompts }) };
}

type Requested = BattlePlay | BattlePreview;
type Picked = { command: Use; blind?: true; assistance?: BattlePrice[] } | { reason: 'access' | 'stale' | 'invalid' | 'waiting' | 'unseen' };
export function selectedCard(scene: Scene, world: World, seat: BattleSeat, cmd: Requested): Picked {
  if (!seat.controls(cmd.id) || !seat.visible(cmd.id)) return { reason: 'access' };
  if (scene.waiting) return { reason: 'waiting' };
  if (scene.initiativeCall || cmd.revision !== revision(scene, seat, cmd.id) || cmd.initiativeRevision !== (scene.initiative ? scene.revision : null))
    return { reason: 'stale' };
  const show = publicWorld(world, seat);
  const outside = !scene.turn && !scene.initiative;
  const card = availableTo(world, show, seat, cmd.id, outside).find(c => address(scene, seat, c) === cmd.card);
  if (!card || card.by !== cmd.id || card.command.outside && !outside) return { reason: 'stale' };
  if (card.reason) {
    // Нельзя через недоступную карточку проверить, есть ли кто-то за завесой.
    return { reason: 'access' };
  }
  if (seat.by !== 'gm' && helps(card)) {
    if (Object.values(cmd.pick).some(v => v !== undefined && (!Array.isArray(v) || v.length))) return { reason: 'invalid' };
    return { command: card.command, assistance: card.costs.map(({ kind, count }) => ({ kind, count })) };
  }
  const { options, targets, point, cells, direction, spare, shares, slot, form, mode, place, area, ring, side, size } = cmd.pick;
  if (mode !== undefined && seat.by !== 'gm') return { reason: 'access' };
  const board = scene.grid ?? defaultGrid;
  if (area && (area.origin.x > board.cols || area.origin.y > board.rows || direction || cells || ring !== undefined || point) ||
      point && !inBounds(point, board) || direction && !inBounds(direction, board) ||
      cells?.some(c => !inBounds(c, board)) || slot !== undefined && slot !== card.level) return { reason: 'invalid' };
  const heroSight = seat.asHero?.(cmd.id);
  if ([...targets ?? [], ...spare ?? []].some(id => (!seat.visible(id) || heroSight && !heroSight.has(id)) &&
      !(card.aim.touch && seat.near?.(cmd.id,id)))) return { reason:'access' };
  if ([...targets ?? [], ...spare ?? []].some(id => !world.state.actors[id] && scene.tokens.some(t => t.id === id && t.away))) return { reason: 'access' };
  const aim = card.aim;
  // Допустимость видимых целей проверяет исполнитель. Список прицела — подсказка:
  // только исполнитель различает недоступную цель, превышение дальности и гибель.
  if (aim.kind==='point' && !point && !direction && !area && !cells) return {reason:'invalid'};
  if (targets?.length && (aim.kind === 'self' || aim.kind === 'point'))
    return { reason: 'invalid' };
  if ((area || ring !== undefined || side) && aim.kind !== 'area' && aim.kind !== 'cells'
      || direction && !aim.direction || cells && aim.kind !== 'cells' && aim.kind !== 'path' && aim.shape?.s !== 'wall'
      || ring !== undefined && !aim.shape?.maxRing || size !== undefined && aim.shape?.least === undefined || side && aim.shape?.s !== 'wall') return { reason:'invalid' };
  if (!!shares !== !!aim.shares) return { reason: 'invalid' };
  const strike = 'strike' in aim && aim.strike === true;
  const loose = 'loose' in aim && aim.loose === true;
  if ((strike || loose) && point && targets?.length) return { reason: 'invalid' };
  if (point && !strike && !loose && (aim.kind === 'self' || aim.kind === 'target' || aim.kind === 'object')) return { reason: 'invalid' };
  if (point && (seat.by !== 'gm' || heroSight) && !visibleCell(scene.fog, board, point))
    return { reason: 'unseen' };
  const guess = seat.by !== 'gm' || !!heroSight;
  if (guess && cells?.some(c => !visibleCell(scene.fog, board, c))) return { reason: 'unseen' };
  const blind = guess && !!area && !aim.fromSelf && fogged(scene, area.origin);
  const section = strike && place && point && seat.atPlace?.(place, point);
  if (place && !section) return { reason: 'invalid' };
  const command = { ...card.command, ...(mode && { mode }), ...(section && { place: section }), ...(targets && (targets.length || aim.kind==='target') && { targets }), ...(point && { point }), ...(direction && { direction }),
    ...(area && { area: blind ? { ...area, origin: nearSide(world, cmd.id, area.origin) } : area }), ...(ring !== undefined && { ring }), ...(size !== undefined && { size }), ...(side && { side }),
    ...(cells && { cells }), ...(spare && { spare }), ...(shares && { shares }), ...(options && { picks: options }), ...(form && { form }) };
  return { command, ...(blind && { blind }) };
}

/** Перекрестье, вокруг которого всё под туманом. */
const fogged = ({ fog, grid = defaultGrid }: Scene, { x, y }: Cell) =>
  ![[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([dx, dy]) => visibleCell(fog, grid, { x: x + dx!, y: y + dy! }));
/** PHB 204. До невидимой точки мешает стена — область встаёт с ближней её стороны. Отказ выдал бы саму стену. */
function nearSide({ state, map }: World, id: string, at: Cell): Cell {
  const from = state.actors[id]!.position, steps = Math.max(Math.abs(at.x - from.x), Math.abs(at.y - from.y));
  for (let n = steps; n > 0; n--) {
    const spot = { x: Math.round(from.x + (at.x - from.x) * n / steps), y: Math.round(from.y + (at.y - from.y) * n / steps) };
    if (!map.crossing || map.crossing(from, spot)) return spot;
  }
  return at;
}

export function previewBattle(scene: Scene, world: World, seat: BattleSeat, cmd: BattlePreview): BattleForecast {
  const picked = selectedCard(scene, world, seat, cmd);
  const query = cmd.query;
  if ('reason' in picked) return { query, legal: false, costs: [], targets: [] };
  if (picked.assistance) return { query, legal: true, costs: picked.assistance, targets: [] };
  // Прогноз мастера за героя использует числа видимых противников. Скрытый
  // сосед не выдаёт себя преимуществом, помехой или условием для удара.
  const seen = seat.asHero?.(cmd.id);
  const preview = seen ? openWorld(world, [...seen], [...seen]) : publicWorld(world, seat);
  const { legal, reason, costs, targets, extra, dis, why, width } = forecast(preview, picked.command);
  return { query, legal, reason, costs: price(seat, costs), // Кого накроет область в тумане, зависит от скрытых стен: этого прицел не говорит.
    targets: picked.blind ? [] : targets.filter(t => seat.visible(t.id)),
    ...(width && { width }), ...(dis && { dis, why }), ...(extra && !picked.blind && targets.every(t => seat.visible(t.id)) && { extra }) };
}
