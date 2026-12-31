import { library } from '@garizs/dnd-core/engine/library';
import { heroMarks } from '@garizs/dnd-core/engine/heroMarks';
import { actor, type World } from '@garizs/dnd-core/engine/world';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';

const book = library();
/** An effect the way the server sends it: Core draws it from its own record. */
export function marked(ref: string, more: Partial<ActiveEffect> & { uid: string; on: string }): ActiveEffect {
  const id = ref.replace(/^\w+:/, ''), key = 'effect:' + id;
  const state = { actors: { bearer: actor('bearer'), source: actor('source') }, active: [{ kind: 'effect', key: 'k', ref: key, origin: ref.startsWith('condition:') ? key : ref,
    cast: 'k', bearer: 'bearer', source: 'source', slot: 1, created: 0, stacks: 1, expiry: [], choices: {} }], clock: { order: [], marks: [] } } as unknown as World['state'];
  const [row] = heroMarks(book, state, 'bearer', 0);
  if (!row) throw Error(/* i18n-data */ 'Нет записи ' + ref);
  const { from: _from, ...mark } = row;
  return { ...mark, ...more };
}
