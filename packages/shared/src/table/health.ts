import { z } from 'zod';

// Form limit, independent of the creature's actual maximum.
export const healthLimit = 9999;
const points = z.int().min(0).max(healthLimit);
const positive = points.min(1);

export const healthChange = z.discriminatedUnion('kind', [
  // PHB 2014 p. 197. Critical refers to failures at 0 HP. The input is final damage.
  z.object({ kind: z.literal('damage'), amount: positive, critical: z.literal(true).optional() }),
  z.strictObject({ kind: z.literal('deathSave') }),
  z.object({ kind: z.literal('heal'), amount: positive }),
  z.object({ kind: z.literal('temp'), amount: points }),
  z.object({ kind: z.literal('clear') }),
  z.object({ kind: z.literal('set'), max: positive, current: points, temp: points })
    .refine(hp => hp.current <= hp.max),
]);
export type HealthChange = z.infer<typeof healthChange>;
export type Health = { current: number; max: number; temp: number };

export function startingHealth(hp: number | null): Health | undefined {
  // An old zero is preserved as 0 HP with an unknown maximum until the GM sets it.
  return hp === null ? undefined : { current: hp, max: hp, temp: 0 };
}

// PHB 2014 pp. 196–198 / SRD 5.1 pp. 96–98. The player chooses
// whether to replace temporary HP. Successive grants never stack.
// https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1.pdf#page=98
// Use the same calculation for a private preview and the authoritative update.
export function changeHealth(hp: Health | undefined, change: HealthChange): Health | undefined {
  if (change.kind === 'clear') return undefined;
  if (change.kind === 'set') return { current: change.current, max: change.max, temp: change.temp };
  if (!hp?.max) return undefined;
  switch (change.kind) {
    // The server resolves the face and possible recovery in the same transaction.
    case 'deathSave': return hp.current === 0 ? { ...hp } : undefined;
    case 'temp': return { ...hp, temp: change.amount };
    case 'heal': return { ...hp, current: Math.min(hp.max, hp.current + change.amount) };
    case 'damage': {
      const absorbed = Math.min(change.amount, hp.temp);
      return { ...hp, temp: hp.temp - absorbed, current: Math.max(0, hp.current - (change.amount - absorbed)) };
    }
  }
}
