import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';

// This small in-process table has scripted face values so each 1× recording
// includes a hit, a miss, and a critical. Never intercept key or ID generation.
// No test parameters on the wire, client-side calculation, or production hook.
const faces: number[] = [];
export function randomInt(min: number, max: number) {
  const face = faces.shift();
  assert(min === 1 && face !== undefined && face >= min && face < max, 'Unexpected d' + (max - 1));
  return face;
}

export function supply(...next: number[]) {
  assert.equal(faces.length, 0, 'Unconsumed faces');
  faces.push(...next);
}

export async function recordingTable() {
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'node:crypto' && context.parentURL?.endsWith('/combat-math.ts')) {
        return { shortCircuit: true, url: import.meta.url };
      }
      return next(specifier, context);
    },
  });
  try {
    return (await import('@vtt/server/table.ts')).registerTable;
  } finally {
    hook.deregister();
  }
}
