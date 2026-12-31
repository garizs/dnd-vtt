import { z } from 'zod';

// Storage/editor bounds only. Both radii are measured from the source,
// including the bright area in the outer (dim) radius.
export const maxLights = 64;
export const maxLightRange = 2000;
const index = z.int().nonnegative();
const feet = index.max(maxLightRange);
const light = z.strictObject({
  at: z.strictObject({ x: index, y: index }), bright: feet, dim: feet,
  /** Its light is sunlight: a vampire burns in it, bright or dim. */
  sun: z.literal(true).optional(),
}).refine(source => source.bright <= source.dim && source.dim > 0);
export const lighting = z.strictObject({
  /** The sun is as bright as day, and some creatures cannot stand it. */
  ambient: z.enum(['sun', 'bright', 'dim', 'dark']),
  sources: z.array(light).max(maxLights),
  darkvision: z.record(z.uuid(), feet),
});
export type Lighting = z.infer<typeof lighting>;
/** Lamps add nothing here: all of the scene is bright already. */
export const isDay = ({ ambient }: Pick<Lighting, 'ambient'>) => ambient === 'sun' || ambient === 'bright';
export const daylight: Lighting = { ambient: 'bright', sources: [], darkvision: {} };
