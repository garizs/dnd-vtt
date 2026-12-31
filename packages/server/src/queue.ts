import { randomInt, randomUUID } from 'node:crypto';
import { initiativePlan } from '@garizs/dnd-core/engine/initiative';
import type { RollInput, RollPlan } from '@garizs/dnd-core/mechanic';
import { planD20, rollBounds } from '@garizs/dnd-core/plan';
import { guestBonus, type InitiativeResult } from '@vtt/shared/table/collection.ts';
import type { Bad } from '@vtt/shared/table/field.ts';
import { sortInitiative, type Tie } from '@vtt/shared/table/initiative.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { kindOf } from '@vtt/shared/table/scenes.ts';
import { turnOf } from '@garizs/dnd-core/engine/initiative';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { battleSeat } from './battle-cards.ts';
import { arriving } from './battle-party.ts';
import { playBattle } from './battle-run.ts';
import { putWorld, onBoard, tableWorld } from './battle-world.ts';
import { rosterIds, type Campaign, type Scene } from './locations.ts';
import { resolveInput } from './battle-roll.ts';
import { throwing, type Throwing } from './throwing.ts';

type Sheets = Pick<Campaign, 'sheets'>;
type Mode = NonNullable<InitiativeResult['mode']>;

/** The Dexterity score that settles a tie, not the saving throw. A sheet does not
 * send the score yet: the lower of the two bonuses has the least on top of it. */
export function dexterityOf(campaign: Sheets, token: Token): number {
  const dex = onBoard(campaign as Campaign, token).scores.dex;
  if (dex !== undefined && (token.record || token.stats?.creature?.srd || campaign.sheets?.[token.id]?.saved)) return dex;
  const profile = campaign.sheets?.[token.id]?.profile;
  const modifier = profile ? Math.min(profile.checks.dex, profile.saves.dex)
    : token.kind === 'mob' ? token.stats?.creature?.initiative ?? 0 : 0;
  return 10 + 2 * modifier;
}

/** For the GM's own sorting. Never send it to anybody else. */
export const dexterities = (campaign: Sheets, scene: Scene): Record<string, number> =>
  Object.fromEntries(scene.tokens.map(t => [t.id, dexterityOf(campaign, t)]));

export function tieOf(campaign: Sheets, scene: Scene): (id: string) => Tie {
  const roster = new Map(scene.tokens.map(t => [t.id, t]));
  return id => {
    const token = roster.get(id);
    return { dex: token ? dexterityOf(campaign, token) : 10, hero: token?.kind === 'hero' };
  };
}

/** Прибавка к инициативе: лист или карточка существа. undefined — стол её не знает. */
export function bonusOf(campaign: Campaign, token: Token, run?: Run): number | undefined {
  const fixed = token.kind === 'mob' ? token.stats?.creature?.initiative : campaign.sheets?.[token.id]?.profile.initiative;
  if (!run?.has(token.id) || fixed === undefined && !token.record) return fixed;
  return initiativePlan(run, token.id).bonus;
}
export const previewOrder = (campaign: Campaign, scene: Scene) => new Run(tableWorld(campaign, arriving(campaign, scene)), {}, true);

/** Перебросы предлагает Core после сбора всей очереди. */
export function throwFaces(mode: Mode, { id }: Pick<Token, 'id'>) {
  throwing.publish({ title: 'Инициатива', who: id } satisfies Throwing);
  return Array.from({ length: mode === 'normal' ? 1 : 2 }, () => randomInt(1, 21));
}
export function digital(mode: Mode, bonus: number, faces: number[]): InitiativeResult {
  const total = (mode === 'disadvantage' ? Math.min(...faces) : Math.max(...faces)) + bonus;
  return { id: randomUUID(), kind: 'digital', mode, bonus, faces, total };
}

export function usualMode(run: Run, token: Token): Mode {
  return run.has(token.id) ? initiativePlan(run, token.id).mode : 'normal';
}
export const reasonsOf = (run: Run, token: Token) => run.has(token.id) ? initiativePlan(run, token.id).why : undefined;
const planInitiative = (mode: Mode, bonus: number): RollPlan => planD20({ kind: 'initiative', label: 'Инициатива', mode, bonus });

/** Каким бывает итог, который вписал игрок. Без листа прибавку знает только он. */
export function initiativeBounds(bonus?: number): { min: number; max: number } {
  const [min, max] = bonus === undefined ? [1 - guestBonus, 20 + guestBonus] : rollBounds(planInitiative('normal', bonus)).total;
  return { min, max };
}
/** Свои кубики: грани остаются гранями, один итог — итогом. */
export function byHand(mode: Mode, bonus: number, input: RollInput): InitiativeResult | { bad: Bad } {
  const taken = resolveInput(planInitiative(mode, bonus), input);
  if ('bad' in taken) return taken;
  const { faces, total } = taken.result;
  return faces ? { ...digital(mode, bonus, faces), by: 'hand' } : { id: randomUUID(), kind: 'physical', total };
}

/** Бросает стол: одна к20 на всех мобов одного вида, каждому герою своя. */
export function rollFor(campaign: Campaign, scene: Scene, tokens: Token[]): Record<string, InitiativeResult> {
  // PHB 2014 p. 189. One roll for a group of identical creatures.
  const kinds = new Map<string, number[]>(), run = previewOrder(campaign, scene);
  // Спутник без своего места в очереди не бросает: он ходит за хозяином или вместе с ним.
  const own = tokens.filter(t => !scene.engine || turnOf(scene.engine, t.id) === 'own');
  const rolls = Object.fromEntries(own.map((token): [string, InitiativeResult] => {
    const bonus = bonusOf(campaign, token, run) ?? 0, mode = usualMode(run, token);
    if (token.kind === 'mob') {
      const kind = JSON.stringify([kindOf(token), mode]);
      const faces = kinds.get(kind) ?? throwFaces(mode, token);
      kinds.set(kind, faces);
      return [token.id, digital(mode, bonus, [...faces])];
    }
    return [token.id, digital(mode, bonus, throwFaces(mode, token))];
  }));
  return rolls;
}

/** Все, кто на карте, по итогам. */
export function ordered(campaign: Sheets, scene: Scene, scores: Record<string, number>): string[] {
  return sortInitiative(rosterIds(scene), scores, tieOf(campaign, scene));
}

/** Новички бросают и встают в идущий бой, а если ещё идёт сбор — в его записи.
 * A result that is already there stays: the table never rolls twice for anybody. */
export function enroll(campaign: Campaign, scene: Scene, ids: string[]): void {
  const { initiative, initiativeCall: call } = scene;
  const known = initiative?.scores ?? call?.entries;
  if (!known) return;
  const entering = new Set(ids);
  const rolls = rollFor(campaign, scene, scene.tokens.filter(t => entering.has(t.id) && !Object.hasOwn(known, t.id)));
  const rolled = Object.keys(rolls);
  if (!rolled.length) return;
  if (initiative) {
    const world = tableWorld(campaign, scene);
    const actor = world.state.clock.current;
    const seat = battleSeat(campaign, scene, world, { role: 'gm' }, new Set());
    const result = playBattle(world, { type: 'enroll', actor, rolls, scores: initiative.scores }, seat);
    if (result.kind === 'reject') throw Error('Не удалось добавить участника в очередь.');
    if (result.kind === 'ask') {
      const id = rolled[0]!;
      scene.waiting = { ...result.pending, issued: { type: 'initiativeRoll', call: result.pending.id, id,
        previous: null, roll: { kind: 'physical', total: rolls[id]!.total } } };
    } else putWorld(campaign, scene, world.state, result.state);
  } else if (call) {
    Object.assign(call.entries, rolls);
    call.revision++;
  }
}
