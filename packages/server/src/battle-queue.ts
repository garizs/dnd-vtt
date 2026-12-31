import type { Command as Instruction } from '@garizs/dnd-core/engine/world';
import { ref } from '@garizs/dnd-core/engine/book';
import { isImmune } from '@garizs/dnd-core/engine/life';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { conditions } from '@garizs/dnd-core/skills/kit/index';
import { battleSeat } from './battle-cards.ts';
import { openGap } from './battle-lair.ts';
import { playBattle } from './battle-run.ts';
import { putWorld, tableWorld } from './battle-world.ts';
import type { Campaign, Scene } from './locations.ts';

export function canBeSurprised(campaign: Campaign, scene: Scene, id: string) {
  // Герой, который ещё выбирает место, тоже может проспать начало.
  const r = new Run(tableWorld(campaign, scene, true));
  return r.has(id) && !isImmune(r, id, conditions.surprised);
}

/** Каждому своя отметка: с чужим источником её увидели бы все, как наложенную героем. */
export function surprise(campaign: Campaign, scene: Scene, ids: string[]) {
  for (const id of ids) {
    const world = tableWorld(campaign, scene);
    const seat = battleSeat(campaign, scene, world, { role: 'gm' }, new Set());
    const result = playBattle(world, { type: 'manual', actor: id,
      change: { op: 'apply', ref: ref(conditions.surprised), targets: [id] } }, seat);
    if (result.kind !== 'done') throw Error('Не удалось отметить застигнутых врасплох.');
    putWorld(campaign, scene, world.state, result.state);
  }
}

export function leaveFight(campaign: Campaign, scene: Scene) {
  if (!scene.initiative) return;
  const heroes = new Set(scene.tokens.filter(t => t.kind === 'hero').map(t => t.id));
  // Вместе с наложенным на героев: то, что они сами держат вниманием на чужих.
  const effects = scene.engine?.active.filter(a => (heroes.has(a.bearer) || a.focus && heroes.has(a.source)) && a.expiry.some(e =>
    e.rounds !== undefined ? e.rounds <= 10 : e.edge || e.action)).map(a => a.key);
  if (effects?.length) campaign.left = { fight: scene.id, effects };
  else delete campaign.left;
}

export function enterFight(campaign: Campaign, scene: Scene) {
  const { left } = campaign;
  if (!left || scene.id !== campaign.activeId) return;
  delete campaign.left;
  if (left.fight === scene.id) return;
  const former = campaign.scenes.find(s => s.id === left.fight);
  const held = new Set(former?.engine?.active.flatMap(e => e.focus && left.effects.includes(e.key) ? [e.focus] : []));
  const run = (place: Scene, command: (world: ReturnType<typeof tableWorld>) => Instruction | undefined) => {
    const world = tableWorld(campaign, place), next = command(world);
    if (!next) return;
    const result = playBattle(world, next, battleSeat(campaign, place, world, { role: 'gm' }, new Set()));
    if (result.kind !== 'done') throw Error('Не удалось снять эффекты предыдущего боя.');
    putWorld(campaign, place, world.state, result.state);
  };
  for (const place of former ? [former, scene] : [scene]) {
    run(place, ({ state }) => {
      const expired = state.active.filter(e => left.effects.includes(e.key));
      return expired.length ? { type: 'manual', actor: expired[0]!.bearer, change: { op: 'end', keys: expired.map(e => e.key) } } : undefined;
    });
    // Цель внимания осталась в прошлом бою, а само внимание герой принёс с собой.
    for (const { id, kind } of place.tokens) if (kind === 'hero') run(place, ({ state }) =>
      held.has(state.actors[id]?.focus ?? '') ? { type: 'dropFocus', actor: id } : undefined);
  }
}

/** Сбор инициативы, перестроение при удалении участника. Обычный
 * переход инициирует команда next, которую принимает actAtTable. */
export function passTurn(campaign: Campaign, scene: Scene, next: Pick<Scene, 'turn' | 'initiative'>,
  _restart = false, _notes: string[] = []) {
  const prior = { turn: scene.turn, initiative: scene.initiative };
  const { turn, initiative } = next;
  if (turn && !prior.initiative) enterFight(campaign, scene);
  scene.initiative = initiative;
  scene.turn = turn;
  if (!turn || !initiative) {
    delete scene.gap;
    return;
  }
  const world = tableWorld(campaign, scene);
  const seat = battleSeat(campaign, scene, world, { role: 'gm' }, new Set());
  if (prior.turn) world.state.clock.current = prior.turn;
  const command = { type: 'start' as const, actor: turn, ...(prior.turn && { existing: true as const }),
    ...(!prior.turn && scene.initiativeCall && { rolls: scene.initiativeCall.entries }) };
  const result = playBattle(world, command, seat);
  if (result.kind === 'reject') throw Error('Не удалось начать ход участника.');
  if (result.kind === 'ask') {
    scene.waiting = { ...result.pending, issued: { type: 'turn', id: turn }, previousTurn: prior.turn };
    return;
  }
  putWorld(campaign, scene, world.state, result.state);
  openGap(campaign, scene, prior);
}
