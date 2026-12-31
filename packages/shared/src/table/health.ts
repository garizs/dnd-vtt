import { healthPreview } from '@garizs/dnd-core/engine/health';
type Body = { current: number; temp: number; max: number };
import { damageTypes } from '@garizs/dnd-core/items';
import { z } from 'zod';
import { rollInput } from './dice.ts';

// В проекции хозяину и ГМу видны хиты облика, под ними остаются свои.
export type Health = Pick<Body, 'current' | 'max' | 'temp'> & { original?: Pick<Body, 'current' | 'max'> };

// Form limit, independent of the creature's actual maximum.
export const healthLimit = 9999;
// Room for every stacked bonus to a save, far below a mistyped total.
const deathSaveBonus = 40;
const points = z.int().min(0).max(healthLimit);
const positive = points.min(1);

export const healthChange = z.discriminatedUnion('kind', [
  // PHB 2014 p. 197. Critical refers to failures at 0 HP. The input is final damage. Zero is a blow
  // that did not get through: an immune creature in a blast. It hurts nobody and is no failed save.
  // types: what kind of damage it was. A troll remembers fire and acid.
  // raw: урон одного вида в редакторе мастера после деления пополам, до сопротивления героя.
  z.object({ kind: z.literal('damage'), amount: points, raw: points.optional(), critical: z.literal(true).optional(), types: z.array(z.enum(damageTypes)).max(damageTypes.length).optional() }),
  // Without a face the server rolls. A sheet that has already shown its own
  // d20 reports the kept face and the total with the hero's bonuses. roll: own dice for
  // view.deathPlan. The table checks any of them by the same plan.
  z.strictObject({ kind: z.literal('deathSave'), face: z.int().min(1).max(20).optional(), total: z.int().optional(), roll: rollInput.optional() })
    .refine(({ face, total }) => total === undefined || (face !== undefined && Math.abs(total - face) <= deathSaveBonus))
    .refine(({ face, roll }) => !roll || face === undefined),
  z.object({ kind: z.literal('heal'), amount: positive }),
  z.object({ kind: z.literal('temp'), amount: points }),
  z.object({ kind: z.literal('clear') }),
  z.object({ kind: z.literal('set'), max: positive, current: points, temp: points })
    .refine(hp => hp.current <= hp.max),
]);
export type HealthChange = z.infer<typeof healthChange>;

export function startingHealth(hp: number | null): Health | undefined {
  // An old zero is preserved as 0 HP with an unknown maximum until the GM sets it.
  return hp === null ? undefined : { current: hp, max: hp, temp: 0 };
}

// PHB 2014 pp. 196–198 / SRD 5.1 pp. 96–98. The player chooses
// whether to replace temporary HP. Successive grants never stack.
// https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1.pdf#page=98
// Use the same calculation for a private preview and the authoritative update.
// Core also counts death saves. They are stored apart, so only three numbers leave here.
const numbers = ({ current, max, temp }: Body): Health => ({ current, max, temp });
export function changeHealth(hp: Health | undefined, change: HealthChange): Health | undefined {
  if (change.kind === 'clear') return undefined;
  if (change.kind === 'set') return { current: change.current, max: change.max, temp: change.temp };
  if (!hp?.max) return undefined;
  switch (change.kind) {
    // The server resolves the face and possible recovery in the same transaction.
    case 'deathSave': return hp.current === 0 ? numbers(hp) : undefined;
    case 'temp': case 'heal': case 'damage': return healthPreview(hp, change.kind, change.amount);
  }
}
