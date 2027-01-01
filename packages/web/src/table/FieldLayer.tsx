import { SpellPatch, SpellThing } from '@garizs/dnd-ui/Field';
import { memo, useMemo } from 'react';
import type { View } from '../../../shared/src/table/protocol.ts';
import { placesOf } from './battle-model.ts';
import { msg } from './i18n.ts';

/** Lava, clouds and things of spells: over the map and under the figures, the same for every screen. The pointer goes
 * through them, only the GM has something to press. It is drawn again with a new view, not with every step of the mouse. */
export const FieldLayer = memo(function FieldLayer({ view, onRemove, picked }: { view: View; onRemove?(uid: string): void; picked?: string }) {
  const { patches, things } = useMemo(() => placesOf(view, picked), [view, picked]);
  if (!patches.length && !things.length) return null;
  return <>
    {patches.map(patch => <SpellPatch key={patch.id} patch={patch} />)}
    {things.map(thing => <SpellThing key={thing.id} thing={thing} removeLabel={thing.ghost ? msg('Вернуть на поле') : msg`Убрать: ${thing.name}`} onRemove={onRemove && (() => onRemove(thing.id))} />)}
  </>;
});
