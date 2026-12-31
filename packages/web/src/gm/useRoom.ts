import { useEffect, useLayoutEffect, useReducer, useRef, useState, type RefObject } from 'react';
import { span } from '@vtt/shared/table/footprint.ts';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import type { StageHandle } from '../table/BattleField.tsx';
import { cellSize, type Box, type Eye, type Size } from '../table/battle-camera.ts';
import { onField } from '../table/battle-model.ts';
import { mapKeeper } from './map-keeper.ts';

/* A question lies over the map until somebody answers it. The map makes way for it: whoever acts, strikes or is struck
 * stays in sight, and with the answer the map goes back to where it stood, see map-keeper.ts. */

/** What waits for an answer and stands over the map. */
const beside = '.gm-decide, .gm-stack > :is([data-part="lair-call"], [data-part="tool-panel"])', asking = beside + ', .gm-pause';
/** Everything a figure may be hidden under. Parts of one selector stand together and make one obstacle. */
const obstacles = ['.gm-queue', '.gm-corner, .gm-doors', '.gm-rail-side > *', '.gm-stack > *', '.gm-pause', '.gm-away', '.gm-tv', '.gm-journal'], bench = '.gm-bench > :not(.gm-above), .gm-sight > *';
const nearby = 6;

/** Whom the table asks about, the most important first: whoever acts, then the questions as they have come. */
export function askedAbout(view: Pick<View, 'turn' | 'prompts' | 'hold' | 'gap'>): string[] {
  const prompts = [...view.prompts ?? []].filter(({ kind }) => kind !== 'mood').sort((a, b) => a.at - b.at);
  const lairs = view.gap?.lairs?.filter(({ done }) => !done) ?? [], { hold = [] } = view;
  if (!prompts.length && !lairs.length && !hold.length) return [];
  const [first] = prompts;
  return [...new Set([first?.to, view.turn, first?.by, first?.target, ...prompts.map(({ to }) => to), ...hold.map(({ id }) => id), ...prompts.flatMap(({ by, target }) => [by, target])]
    .filter((id): id is string => !!id))];
}

/** The cells of a figure with its bar, and with the word under it while it throws. */
export const roomOf = (token: Token, throws = false): Box => ({ x: token.x, y: token.y, width: span(token), height: span(token) + (throws ? .4 : .15) });

const size = (): Size => ({ width: innerWidth, height: innerHeight });
function boxesOf(selector: string): Box | undefined {
  const all = [...document.querySelectorAll(selector)].map(node => node.getBoundingClientRect()).filter(({ width, height }) => width && height);
  if (!all.length) return;
  const x = Math.min(...all.map(r => r.left)), y = Math.min(...all.map(r => r.top));
  return { x, y, width: Math.max(...all.map(r => r.right)) - x, height: Math.max(...all.map(r => r.bottom)) - y };
}

/** panel: a tool that needs nothing from the map lies over it. usual: what the panels of the screen cover. Returns the left edge of the free part and whether the map is making way now. */
export function useRoom(stage: RefObject<StageHandle | null>, view: View, usual: { top: number; bottom: number; left: number }, panel = false): { left: number; busy: boolean } {
  const [left, setLeft] = useState(usual.left), [turned, resized] = useReducer((n: number) => n + 1, 0);
  const [keeper] = useState(() => mapKeeper(() => stage.current, size)), fitted = useRef<Size>(undefined);
  const { cols, rows } = view.grid ?? { cols: 1, rows: 1 };
  const about = askedAbout(view), figures = onField(view), busy = about.length > 0 || panel;
  const ids = [...view.prompts?.filter(({ kind }) => kind !== 'mood').map(({ id }) => id) ?? [], ...view.gap?.lairs?.filter(({ done }) => !done).map(({ id }) => 'lair:' + id) ?? [],
    ...view.hold?.map(({ id }) => 'hold:' + id) ?? [], ...panel ? ['panel'] : []];
  const key = !busy ? '' : JSON.stringify([view.locationId, view.initiative?.round, ids, about.map(id => { const t = figures.find(one => one.id === id); return t && [id, t.x, t.y]; })]);

  useLayoutEffect(() => {
    if (!stage.current) return;
    if (!busy) {
      keeper.end(left, usual);
      setLeft(usual.left);
      return;
    }
    keeper.begin([view.locationId, cols, rows].join(':'), { cols, rows }, fitted.current);
    const side = boxesOf(beside), edge = Math.max(usual.left, Math.ceil(side ? side.x + side.width + 10 : 0));
    // The map may leave its edge only as far as the free part begins.
    if (edge !== left) return setLeft(edge);
    const below = boxesOf(bench), panels = [...obstacles.flatMap(part => boxesOf(part) ?? []), ...below ? [below] : []], throwing = new Set(view.rolling?.map(({ id }) => id));
    const box = (t: Token) => roomOf(t, throwing.has(t.id)), { x, y, scale } = keeper.eye(), unit = scale * cellSize;
    const hidden = (t: Token) => {
      const b = box(t), left = x + b.x * unit, top = y + b.y * unit;
      return !!side && left < side.x + side.width && left + b.width * unit > side.x && top < side.y + side.height && top + b.height * unit > side.y;
    };
    const living = figures.filter(t => !t.defeated);
    // A tool asks about nobody: then it is whoever its panel has covered, the heroes first.
    const covered = about.length ? [] : living.filter(hidden).sort((a, b) => Number(b.kind === 'hero') - Number(a.kind === 'hero')).slice(0, nearby);
    const main = [...about.flatMap(id => figures.find(t => t.id === id) ?? []), ...covered], [first] = main;
    const others = first ? living.filter(t => !main.includes(t)).sort((a, b) => Math.hypot(a.x - first.x, a.y - first.y) - Math.hypot(b.x - first.x, b.y - first.y)).slice(0, Math.max(0, nearby - main.length)) : [];
    keeper.make({ ids, main: document.querySelector(asking) ? main.map(box) : [], others: others.map(box), living: living.map(box), panels, bench: below });
  }, [key, busy, left, turned]);

  const latest = useRef({ ids, left });
  latest.current = { ids, left };
  useEffect(() => {
    let before: Eye | undefined;
    // The stage watches its size too and has been first to do so: by now it has fitted itself to the new window.
    const observer = new ResizeObserver(() => {
      const known = fitted.current, now = fitted.current = size();
      if (!known || known.width === now.width && known.height === now.height || !keeper.waiting() || !stage.current) return;
      keeper.back(latest.current.left, usual);
      resized();
    });
    observer.observe(document.querySelector('.gm-screen')!);
    // The wheel, a drag or a click on a portrait: whatever has moved the map under the hand of the GM is his own.
    const look = () => { before = keeper.waiting() && stage.current ? keeper.eye() : undefined; };
    const check = () => { if (before && stage.current && keeper.strange(before)) keeper.moved(latest.current.ids); };
    const hand = ['wheel', 'pointermove', 'click'] as const;
    for (const type of hand) {
      window.addEventListener(type, look, { capture: true, passive: true });
      window.addEventListener(type, check, { passive: true });
    }
    return () => {
      observer.disconnect();
      for (const type of hand) {
        window.removeEventListener(type, look, { capture: true });
        window.removeEventListener(type, check);
      }
    };
  }, []);
  return { left, busy };
}
