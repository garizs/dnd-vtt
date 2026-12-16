import { revealedCells } from './fog.ts';
import { fullyVisible } from './footprint.ts';
import { defaultGrid, type View } from './protocol.ts';

export function publicPortraits(scene: Pick<View, 'tokens' | 'grid' | 'fog'>) {
  const grid = scene.grid ?? defaultGrid;
  const open = revealedCells(scene.fog, grid);
  return scene.tokens.flatMap(t => {
    if (!t.portrait || t.hidden || t.reveal?.portrait === false || !fullyVisible(t, grid, open)) return [];
    return [{ id: t.id, portrait: t.portrait, name: t.reveal?.name === false ? '???' : t.name }];
  });
}

export function portraitChoices(view: View) {
  // A handout replaces the public map, including its roster. The GM can
  // still replace that handout with a portrait visible on the underlying map.
  if (!view.preview) return [];
  return publicPortraits(view.preview.presentation ? view : view.preview);
}
