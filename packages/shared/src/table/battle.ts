import { z } from 'zod';
import type { Area, Price } from '@garizs/dnd-core/engine/world';
import type { Give, Sum } from '@garizs/dnd-core/engine/signs';

/** Номер карточки живёт в одной версии хода. Все её параметры сервер заново получает в Core. */
const address = z.string().min(1).max(160);
const revision = z.int().nonnegative();
export const battlePoint = z.strictObject({
  x: z.int().min(0).max(200), y: z.int().min(0).max(200), z: z.number().min(-10000).max(10000).optional(),
});
export type BattlePoint = z.infer<typeof battlePoint>;
export const battlePick = z.strictObject({
  place: address.optional(), mode: z.enum(['normal', 'advantage', 'disadvantage']).optional(),
  targets: z.array(address).max(1000).optional(),
  point: battlePoint.optional(),
  direction: battlePoint.optional(),
  side: z.enum(['left','right','inside','outside']).optional(),
  ring: z.int().min(5).max(1000).optional(),
  size: z.int().min(5).max(1000).optional(),
  area: z.strictObject({
    kind: z.enum(['cone','cube','sphere','cylinder','line']),
    origin: battlePoint.omit({ z: true }), size: z.number().positive().max(1000), width: z.number().positive().max(1000),
    angle: z.number().min(0).lt(360), hollow: z.literal(true).optional(),
  }).optional(),
  cells: z.array(battlePoint).max(1600).optional(),
  spare: z.array(address).max(1000).optional(),
  shares: z.array(z.int().positive()).min(1).max(1000).optional(),
  options: z.record(address, z.array(address).max(100)).optional(),
  slot: z.int().min(0).max(9).optional(),
  form: address.optional(),
});
export type BattlePick = z.infer<typeof battlePick>;
const selection = {
  id: z.uuid(), revision, initiativeRevision: revision.nullable(), card: address, pick: battlePick,
};
export const battlePlay = z.object({ type: z.literal('battle'), ...selection, private: z.literal(true).optional() });
export const battlePreview = z.object({ type: z.literal('battlePreview'), ...selection, query: address });
export type BattlePlay = z.infer<typeof battlePlay>;
export type BattlePreview = z.infer<typeof battlePreview>;

export type BattlePrice = Omit<Price, 'ref'>;
export interface BattleAim {
  strike?: true;
  /** Обычной вещи нет на карте, можно указать её клетку. */
  loose?: true;
  touch?: true;
  kind: 'self' | 'target' | 'point' | 'area' | 'cells' | 'path' | 'object' | 'either';
  min?: number;
  max?: number;
  repeat?: boolean;
  range?: number;
  long?: number;
  origin?: BattlePoint;
  shape?: Area;
  targets?: string[];
  spare?: boolean | number;
  shares?: number;
  direction?: boolean;
  fromSelf?: boolean;
  free?: boolean;
  /** Клеток по стороне у того, кто встанет на это место, если больше одной. */
  width?: number;
}
export interface BattleCard {
  id: string;
  name: string;
  art?: string;
  icon?: { /** The GM has chosen it for an act of an own mob. */ art?: string; baseId?: string; magicId?: string; damage?: string };
  part?: string;
  weapon?: string;
  arm?: string;
  source?: string;
  item?: string;
  level?: number;
  /** Hiding: the cells where one can are shown with it. */
  hides?: true;
  category?: 'attack' | 'skill' | 'spell' | 'item' | 'common' | 'effect' | 'creature';
  costs: BattlePrice[];
  /** What it would take in a fight: before one there is no such price in costs. */
  time?: 'action' | 'bonus' | 'reaction';
  aim: BattleAim;
  reason?: string;
  /** Что даёт карточка, числами её хозяина. О противнике здесь ничего нет. */
  gives?: Give[];
  options?: { id: string; name: string; costs: BattlePrice[] }[];
}
export interface BattleTurn {
  id: string;
  revision: number;
  initiativeRevision: number | null;
  cards: BattleCard[];
}
export interface BattleTarget {
  id: string;
  chance: number | null;
  bonus: number | null;
  dc: number | null;
  adv?: boolean;
  dis?: boolean;
  /** «Помеха: Ослеплён»: only what this seat knows anyway. */
  why?: string[];
  /** What stands between: +2 or +5 for the target. The armor class itself stays unknown. */
  cover?: 2 | 5;
}
export interface BattleForecast {
  query: string;
  legal: boolean;
  reason?: string;
  costs: BattlePrice[];
  targets: BattleTarget[];
  /** Cells along a side of the largest of those who fit in the chosen place. */
  width?: number;
  /** A blow at a cell nobody is seen in. */
  dis?: true;
  why?: string[];
  /** Что уже действующие умения прибавят к урону по этой цели. */
  extra?: Sum[];
}
