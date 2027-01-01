import { z } from 'zod';
import type { Sign } from '@garizs/dnd-core/influence';
import type { Ability, RollPlan } from '@garizs/dnd-core/mechanic';
import type { CombatResult } from './combat-result.ts';
import { battlePoint, type BattleCard, type BattlePoint } from './battle.ts';
import { rollInput } from './dice.ts';

/* A question to the owner of a creature: a saving throw, a spell cast in
 * response. `kind` only tells the screen how to draw it. The answer is always
 * one of the offered choices, so a new kind needs no new command. */

export type Choice = {
  id: string;
  /** What is used, by its own name. Absent for a plain roll or a refusal. */
  label?: string;
  /** The price. Nothing is spent before the answer. */
  slot?: number | 'pact';
  /** Takes the reaction. */
  reaction?: true;
  /** What it takes from the sheet besides the reaction and the slot: «1 ци». */
  pay?: { id: string; name: string; n: number; /** The unit is drawn, not taken from the drawings. */ mark?: 'drop' | 'crown' };
  /** What it gives, short and in numbers: «−1к8», «+2», «1 хит». */
  does?: string;
  /** The same by drawings: what the rules say this answer does. */
  signs?: Sign[];
  /** The key of its drawing. */
  art?: string;
  /** The card of the hand it stands for: drawn as the card itself. */
  card?: Pick<BattleCard, 'category' | 'art' | 'icon'>;
  /** The armor class this choice leads to. */
  armor?: number;
  /** Whom this answer strikes, when the answers differ by it. The recipient sees the figure: a touch of it picks the answer too. */
  at?: string;
  /** Declines. Spends nothing. */
  pass?: true;
};
/** Очки легендарных действий в цене ответа. */
export const legendary = 'legendary';
export type Prompt = {
  battle?: true;
  id: string;
  kind: string;
  /** Whose decision it is. The GM may answer for anybody. */
  to: string;
  /** What is happening: «Короткий меч», «Дребезги», «Урон 10». What can be done about it stands in the choices. */
  label: string;
  /** The key of the drawing of what is happening. */
  art?: string;
  /** Since when the table has been waiting. */
  at: number;
  /** The combat event it is about. A blow that still waits for this answer is not shown yet. */
  event?: string;
  /** Who causes it, if the recipient can see them. */
  by?: string;
  /** Against whom the own dice are thrown, if the recipient can see them. One spell may ask for a roll per target. */
  target?: string;
  /** A hit on the hero as everybody at the table hears it. A critical hit has no sum. */
  strike?: { total?: number; critical?: true; armor: number };
  ability?: Ability;
  /** Exactly the dice to be thrown, with every bonus. Never a difficulty. */
  plan?: RollPlan;
  choices: Choice[];
  input?: { kind: 'point'; from: BattlePoint; range?: number; /** Cells along a side of whoever will stand there, if more than one. */ width?: number }
    | { kind: 'number'; min: number; max: number }
    | { kind: 'choices'; min: number; max: number; repeat?: boolean };
  /** The hero is about to lose what he holds: the label and the drawing are of that. */
  focus?: true;
  /** Only the GM learns the total. The phone says so instead of the number. */
  quiet?: true;
  /** The GM has asked for this check. The player's own idea has no such mark. */
  asked?: true;
  /** GM only. */
  dc?: number;
  secret?: true;
};

/** What has come of the own answer while the map is closed to the phone: the hero's own dice and their outcome in words of the
 * table. Whom it was against and the difficulty are not here. */
export type OwnAnswer = Pick<CombatResult, 'save' | 'saved' | 'check' | 'attack' | 'hit' | 'critical' | 'healing' | 'temporary' | 'kept' | 'damage' | 'damageParts' | 'stable' | 'hid' | 'spotted' | 'freed' | 'won' | 'dispelled' | 'opened'>;

/** Годится ли клетка для ответа: ничего не тратит и вопроса не закрывает. */
export const answerPreview = z.object({ type: z.literal('answerPreview'), id: z.union([z.uuid(), z.literal('gm')]), prompt: z.uuid(), point: battlePoint, query: z.string().min(1).max(160) });
export type AnswerPreview = z.infer<typeof answerPreview>;
export const answerPrompt = z.object({
  type: z.literal('answerPrompt'), id: z.union([z.uuid(), z.literal('gm')]), prompt: z.uuid(), choice: z.string().min(1).max(64),
  // The dice of the player for prompt.plan. Without them the table throws.
  roll: rollInput.optional(),
  point: battlePoint.optional(),
  n: z.int().optional(),
  choices: z.array(z.string().min(1).max(64)).max(1000).optional(),
});
