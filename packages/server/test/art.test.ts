import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { creatureArt, shapeArt } from '../src/srd/art.ts';
import { bookCreatures } from '@garizs/dnd-core/book';

// The server does not depend on the components, the screens do.
const registry: Record<string, string | null> = JSON.parse(readFileSync(
  new URL('../../web/node_modules/@garizs/dnd-ui/dist/registry/art-index.json', import.meta.url), 'utf8'));

it('names a drawing from the registry for every creature of the SRD', () => {
  for (const { id, type } of bookCreatures) {
    const art = creatureArt(id, type);
    expect(art && registry[art], id).toBeTruthy();
    if (registry['beast:' + id]) expect(art).toBe('beast:' + id);
  }
  expect(creatureArt('wolf', 'beast')).toBe('beast:wolf');
  expect(creatureArt('unknown', 'unknown')).toBeUndefined();
});

it('draws the shape a hero has taken until it falls', () => {
  const form = { kind: 'form', bearer: 'boar', into: 'creature:brown-bear' };
  const scene = (active: object[]) => ({ engine: { active } }) as never;
  expect(shapeArt(scene([form]), 'boar')).toBe('beast:brown-bear');
  expect(shapeArt(scene([form]), 'ray')).toBeUndefined();
  expect(shapeArt(scene([{ ...form, hidden: true }]), 'boar')).toBeUndefined();
  expect(shapeArt(scene([]), 'boar')).toBeUndefined();
});
