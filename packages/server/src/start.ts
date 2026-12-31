import { freshMovement } from '@vtt/shared/table/movement-speed.ts';
import { randomUUID } from 'node:crypto';
import { fillFog, revealedCells } from '@vtt/shared/table/fog.ts';
import { canPlace, fits, overlaps } from '@vtt/shared/table/footprint.ts';
import { spansWall } from '@vtt/shared/table/movement.ts';
import { defaultGrid, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import type { Muster } from '@vtt/shared/table/scenes.ts';
import { enterFight, leaveFight } from './battle-queue.ts';
import { entryCells, expected, leave, maskOf } from './entry.ts';
import { freshKeys } from './fields.ts';
import { arrive, copyScene, currentScene, insertScene, passTurn, type Campaign, type Scene } from './locations.ts';
import { ordered, rollFor } from './queue.ts';
import type { Reason } from './stage.ts';
import { canBeSurprised, surprise } from './battle-queue.ts';
import { terrainFor } from './terrain.ts';
import { carryParty } from './battle-party.ts';
import { moveCompanions } from './followers.ts';
import { followBack, followIn } from './twins.ts';
import { sight, type Audience as Seat } from './vision.ts';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

/** Хиты, ячейки, вещи и наложения у героя общие для сцен, ход и действия начинаются заново. */
function newcomer(hero: Token): Token {
  const { movement, ...rest } = structuredClone(hero);
  const copy: Token = { ...rest, movement: freshMovement(movement!) };
  for (const key of freshKeys) delete copy[key];
  return copy;
}

/** Another fight on the map of a finished one. Whatever has happened there stays, and the draft knows nothing of it. */
function startAgain(campaign: Campaign, scene: Scene): Reason | { id: string } {
  if (scene.initiative || scene.initiativeCall) return 'stale';
  if (scene.waiting) return 'pending';
  scene.status = 'live';
  scene.initiativeCall = {
    id: randomUUID(), revision: 0, entries: rollFor(campaign, scene, scene.tokens.filter(t => t.kind === 'mob' && !t.defeated)),
    muster: { from: scene.id, stay: true },
  };
  scene.revision++;
  return { id: scene.id };
}

/** «Начать»: копия заготовки, где герои выбирают места. Проведённая копия, которую видят игроки, начинает следующий бой сама. */
export function startScene(campaign: Campaign, id: string): Reason | { id: string } {
  const source = campaign.scenes.find(s => s.id === id);
  if (!source) return 'sceneChanged';
  if (source.template) return source.status === 'done' && id === campaign.activeId ? startAgain(campaign, source) : 'access';
  if (campaign.scenes.some(s => s.template === id && s.status === 'live')) return 'stale';
  const shown = currentScene(campaign), stay = shown === source;
  leaveFight(campaign, shown);
  const heroes = shown.tokens.filter(t => t.kind === 'hero').map(newcomer);
  if (!stay) heroes.forEach(leave);

  // The copy the GM makes by hand, but under the name of its draft and at the end of the list.
  campaign.selectedId = id;
  const copies = new Map<string, string>(), made = copyScene(campaign, id, copies);
  // Nobody has moved: whoever had not noticed the hero has not noticed now, only under a new number.
  if (stay) for (const hero of heroes) {
    const list = shown.tokens.find(t => t.id === hero.id)!.hiddenFrom;
    if (list) hero.hiddenFrom = list.map(foe => copies.get(foe) ?? foe);
  }
  const run = campaign.scenes.find(s => s.id === made)!;
  const former = campaign.scenes.filter(s => s !== run && s.template === id);
  campaign.scenes = campaign.scenes.filter(s => s !== run && !former.includes(s));
  delete run.prep;
  Object.assign(run, { name: source.name, template: id, status: 'live' });
  insertScene(campaign, run);

  run.tokens = [...heroes, ...run.tokens.filter(t => t.kind === 'mob')];
  carryParty(shown, run);
  moveCompanions(shown, run, stay);
  if (stay) {
    // The last fight here was with the same creatures.
    followBack(campaign, former);
    run.twins = Object.fromEntries([...copies].map(([draft, fight]) => [fight, draft]));
    followIn(campaign, run);
  }
  const grid = run.grid ?? defaultGrid;
  if (run.fog !== undefined && run.entry) {
    // Heroes stand in the zone and see where they stand.
    const fog = maskOf([...revealedCells(run.fog, grid)!, ...revealedCells(run.entry, grid)!], grid);
    if (fog === fillFog(grid, true)) delete run.fog; else run.fog = fog;
    run.fogRevision = (run.fogRevision ?? 0) + 1;
  }
  run.initiativeCall = {
    id: randomUUID(), revision: 0, entries: rollFor(campaign, run, run.tokens.filter(t => t.kind === 'mob' && !t.defeated && !t.away)),
    muster: { from: shown.id, ...(stay && { stay }) },
  };
  campaign.activeId = campaign.selectedId = run.id;
  return { id: run.id };
}

export function placeHero(campaign: Campaign, scene: Scene, seat: Seat, { id, at, call: known }: Cmd<'placeHero'>): Reason | undefined {
  const call = scene.initiativeCall;
  if (call?.id !== known) return 'stale';
  const hero = scene.tokens.find(t => t.id === id);
  if (hero?.kind !== 'hero' || hero.defeated || campaign.aside?.includes(id) || (seat.role === 'play' && seat.id !== id)) return 'access';
  const grid = scene.grid ?? defaultGrid;
  if (seat.role === 'play') {
    if (call.muster.stay || call.entries[id]) return 'stale';
    if (!entryCells(scene, hero).includes(at.y * grid.cols + at.x)) {
      // Only a figure this player sees may be named as the reason.
      const { visible } = sight(campaign, scene, seat);
      return scene.tokens.some(t => t !== hero && visible.has(t.id) && overlaps(hero, t, at)) ? 'occupied' : 'invalid';
    }
  } else {
    if (!fits(hero, grid, at)) return 'fit';
    if (!canPlace(scene.tokens, { ...hero, away: undefined }, at)) return 'occupied';
    // Heights and forbidden cells are a part of the ground.
    if (spansWall(hero, at, grid, terrainFor(scene, true).ground)) return 'blocked';
  }
  Object.assign(hero, at);
  delete hero.away;
}

/** Полный список застигнутых врасплох. */
export function markSurprised(campaign: Campaign, scene: Scene, { call: known, ids }: Cmd<'surprise'>): Reason | undefined {
  const call = scene.initiativeCall;
  if (call?.id !== known) return 'stale';
  const present = new Set(scene.tokens.map(t => t.id));
  if (!ids.every(id => present.has(id))) return 'stale';
  const marked = ids.filter(id => canBeSurprised(campaign, scene, id));
  if (marked.length) call.surprised = marked;
  else delete call.surprised;
}

/** Герои, которых ждёт стол: ещё без места или без броска. */
export function awaited(campaign: Pick<Campaign, 'aside'>, { tokens, initiativeCall: call }: Scene): Token[] {
  return tokens.filter(t => t.kind === 'hero' && !t.defeated && (t.away ? expected(campaign, t) : !call?.entries[t.id]));
}

/** Единственное начало боя по собранным итогам. */
export function beginFight(campaign: Campaign, scene: Scene, order: string[], scores: Record<string, number>,
  surprised: string[] = [], notes: string[] = []): Reason | undefined {
  // PHB 2014 p. 189. Highest initiative starts round one.
  const able = new Set(scene.tokens.filter(t => !t.defeated).map(t => t.id));
  const first = order.find(id => able.has(id));
  if (!first) return 'access';
  // Before the surprise: the former fight could have had one of its own.
  enterFight(campaign, scene);
  // Somebody marked before could have left the map since.
  surprise(campaign, scene, surprised.filter(id => order.includes(id)));
  passTurn(campaign, scene, { turn: first, initiative: { order, scores, round: 1 } }, false, notes);
  delete scene.initiativeCall;
  scene.revision++;
}

/** «Отменить» возвращает группу на прежнюю карту или оставляет на этой, если бой начат прямо на ней. «Начать бой» ставит отставших и бросает за них. */
export function finishInitiative(campaign: Campaign, scene: Scene, cmd: Cmd<'finishInitiative'>, notes: string[]): Reason | undefined {
  const call = scene.initiativeCall!;
  if (!cmd.start) {
    if (call.muster.from === scene.id) {
      delete scene.initiativeCall;
      scene.revision++;
      return;
    }
    const others = campaign.scenes.filter(s => s !== scene);
    const back = others.find(s => s.id === call.muster.from) ?? others.find(s => s.id === scene.template) ?? others[0];
    if (!back) return 'access';
    moveCompanions(scene, back);
    campaign.scenes = others;
    followBack(campaign, [scene]);
    campaign.activeId = campaign.selectedId = back.id;
    return;
  }
  if (!cmd.force && awaited(campaign, scene).length) return 'unready';
  if (!arrive(campaign, scene)) return 'fit';
  const late = scene.tokens.filter(t => !t.away && !t.defeated && !call.entries[t.id]);
  Object.assign(call.entries, rollFor(campaign, scene, late));
  const scores = Object.fromEntries(Object.entries(call.entries).map(([id, row]) => [id, row.total]));
  return beginFight(campaign, scene, ordered(campaign, scene, scores), scores, call.surprised, notes);
}

/** Что каждому видно, пока герои расставляются. О мобах здесь нет ничего. */
export function musterView(campaign: Campaign, scene: Scene, seat: Seat): Muster | undefined {
  const call = scene.initiativeCall;
  if (!call) return;
  const heroes = scene.tokens.filter(t => t.kind === 'hero' && !t.defeated && !campaign.aside?.includes(t.id));
  const own = seat.role === 'play' ? heroes.find(t => t.id === seat.id) : undefined;
  const chooses = !call.muster.stay && (seat.role !== 'play' || (own && !call.entries[own.id]));
  return {
    call: call.id,
    zone: chooses ? maskOf(entryCells(scene, own), scene.grid ?? defaultGrid) : undefined,
    heroes: heroes.map(({ id, name, color, portrait, figure, away }) => {
      const total = call.entries[id]?.total;
      const state = away ? 'place' : total === undefined ? 'roll' : 'ready';
      return { id, name, color, portrait, figure, state, total: state === 'ready' ? total : undefined };
    }),
  };
}

/** Бой запуска закончен: он и заготовка проведены. */
export function settleRun(campaign: Campaign, scene: Scene): void {
  if (!scene.template || scene.status !== 'live' || scene.initiative || scene.initiativeCall) return;
  scene.status = 'done';
  const source = campaign.scenes.find(s => s.id === scene.template);
  if (source) source.status = 'done';
}
