import { Run } from '@garizs/dnd-core/engine/runtime';
import { resizes, sizeOf } from '@garizs/dnd-core/engine/sources';
import { span, type Size } from '@vtt/shared/table/footprint.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { bookOf } from './battle-flags.ts';
import { plainMap } from './battle-map.ts';
import { nearest, stands } from './entry.ts';
import type { Campaign, Scene } from './locations.ts';

/* PHB 2014, с. 191, 284. Размер от «Увеличения», облика и подобного считает Core по действующим наложениям. Фигура хранит свой размер,
 * а рядом его ответ, пока он другой: так занятые клетки, проходы и рисунок везде одни. Ответ обновляется каждой командой и сам ничего не решает. */

/** Есть ли что считать: чаще всего никто не вырос. */
function counting(scene: Scene): ((t: Token) => Size | undefined) | undefined {
  const state = scene.engine;
  if (!state) return;
  const book = bookOf(scene), forms = new Set(state.active.flatMap(a => a.kind === 'form' ? [a.bearer] : []));
  const changed = new Set([...forms, ...state.active.flatMap(a => {
    const def = a.kind === 'effect' && book.of('effect', a.ref);
    return def && resizes(def) ? [a.bearer] : [];
  })]);
  if (!changed.size) return;
  const run = new Run({ book, state, map: plainMap(scene) }, {}, true);
  return t => {
    const u = state.actors[t.id], own = t.figure?.size;
    if (!u || !changed.has(t.id)) return;
    // Свой размер фигуры мог поменять мастер, тело облика знает только исполнитель.
    const now = sizeOf(run, forms.has(t.id) || u.summonedBy || !own ? u : { ...u, size: own }) as Size;
    return now === (own ?? 'medium') ? undefined : now;
  };
}
const put = (t: Token, size: Size | undefined) => { if (size) t.size = size; else delete t.size; };

/** Одна фигура: мастер сменил ей свой размер, пока она увеличена. */
export function recount(scene: Scene, token: Token) { put(token, counting(scene)?.(token)); }

/** Все фигуры сцены. Клетку выросшему выбирает Core вместе с размером. Если размер пришёл иначе, с другой карты или отменой,
 * и на прежнем месте не помещается, фигура встаёт рядом. */
export function settleSizes(scene: Scene) {
  const size = counting(scene);
  if (!size && !scene.tokens.some(t => t.size)) return;
  for (const token of scene.tokens) {
    const before = span(token);
    put(token, size?.(token));
    if (span(token) <= before || stands(scene, token)) continue;
    const at = nearest(scene, token);
    if (!at) continue;
    Object.assign(token, at);
    const u = scene.engine!.actors[token.id];
    if (u) u.position = { ...u.position, ...at };
  }
}
export const settleAllSizes = ({ scenes }: Campaign) => scenes.forEach(settleSizes);
