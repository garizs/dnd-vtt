import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { hostile, span } from '../../shared/src/table/footprint.ts';
import type { Token } from '../../shared/src/table/protocol.ts';
import { cellSize, phoneEdges, type Box } from '../src/table/battle-camera.ts';
import { spot } from '../src/table/battle-model.ts';
import type { StageHandle } from '../src/table/BattleField.tsx';
/** Готовят действие: на виду остаются те, за кем можно следить, ближние прежде дальних. */
export const watchBoxes = (me: Token, watched: readonly Token[]): Box[] => {
  const from = spot(me), far = (token: Token) => Math.hypot(spot(token).x - from.x, spot(token).y - from.y);
  return [...[...watched].sort((a, b) => far(a) - far(b)), me].map(boxOf);
};

/** What lies over the map while something is aimed. The places are read without the motion a panel comes with. */
const panels = '.play-aim, .play-hero, .play-battle-effects, [data-part=queue], .play-arc > .ui-act, .play-plate.play-down';
/** What else lies over the map in the hero's own turn, and what may lie along the bottom. */
const standing = panels + ', .play-end, .play-pages > *, .play-sign, .ui-move', lying = standing + ', [data-part=ask] > .play-plate, .play-plate.play-roll, .play-battle-news > *';
function panelBox(node: HTMLElement, root: HTMLElement): Box {
  let x = 0, y = 0;
  for (let at: Element | null = node; at instanceof HTMLElement && at !== root; at = at.offsetParent) [x, y] = [x + at.offsetLeft, y + at.offsetTop];
  return { x, y, width: node.offsetWidth, height: node.offsetHeight };
}

/** A figure squeezed between the hit points and the queue is free of both and still lost: so narrow a gap is no place for it. */
const lost = 2.5 * cellSize;
export function bridged(boxes: readonly Box[], height: number): Box[] {
  const top = boxes.filter(box => box.y + box.height < height / 4).sort((a, b) => a.x - b.x);
  return [...boxes, ...top.slice(1).flatMap((box, i) => {
    const x = top[i]!.x + top[i]!.width, width = box.x - x;
    return width > 0 && width < lost ? [{ x, y: 0, width, height: Math.max(box.height + box.y, top[i]!.height + top[i]!.y) }] : [];
  })];
}
const panelsOf = (root: HTMLElement, all = panels) => bridged([...root.querySelectorAll<HTMLElement>(all)].filter(one => one.offsetHeight).map(one => panelBox(one, root)), root.clientHeight);
/** Whoever is chosen or struck may stand far apart: the map goes away until all are in sight, but a cell stays as large as a fingertip. */
const farthest = 34 / cellSize;
const boxOf = (token: Token): Box => ({ x: token.x, y: token.y, width: span(token), height: span(token) });
/** A question comes in somebody else's turn, when the map may still look elsewhere: the hero and those it is about come out from under the panels. */
export function showAsked(stage: StageHandle | null, root: HTMLElement | null, about: readonly (Token | undefined)[]) {
  const boxes = about.flatMap(token => token && !token.away ? [boxOf(token)] : []);
  if (stage && root) stage.clear(boxes, panelsOf(root, lying), farthest);
}

/** The plate of an aim or of a question, for the signs over the figures. */
export const platesOf = (root: HTMLElement | null) => root ? [...root.querySelectorAll<HTMLElement>('.play-aim, .play-plate, .play-answers')].filter(one => one.offsetHeight).map(one => panelBox(one, root)) : [];

/** The hero himself after a step, a push or the word of the GM: under the queue or the arc nobody would find him.
 * around: those who stand by him, as far as there is room for them too. */
export function showHero(stage: StageHandle | null, root: HTMLElement | null, me: Token, around: readonly Token[] = []) {
  if (!stage || !root || me.away) return;
  // The signs over the head and the bar under the feet belong to him too.
  const over = me.effects?.length ? .5 : .1;
  stage.clear([{ x: me.x, y: me.y - over, width: span(me), height: span(me) + over + .2 }, ...around.map(boxOf)], panelsOf(root, standing));
}
/** Before the fight: the cells to choose from, or the hero who has taken one, and the foes on the screen beside them. The die of the
 * initiative lies in the corner of a small phone right where they stand. */
export function showMuster(stage: StageHandle | null, root: HTMLElement | null, me: Token, zone: readonly { x: number; y: number }[], tokens: readonly Token[]) {
  if (!stage || !root || me.away && !zone.length) return;
  const xs = zone.map(cell => cell.x), ys = zone.map(cell => cell.y), x = Math.min(...xs), y = Math.min(...ys);
  const own = me.away ? { x, y, width: Math.max(...xs) + 1 - x, height: Math.max(...ys) + 1 - y } : boxOf(me);
  const foes = tokens.filter(one => {
    if (one.id === me.id || one.away || one.defeated || !hostile(me, one)) return false;
    const { x, y } = stage.place(spot(one));
    return x > 0 && y > 0 && x < root.clientWidth && y < root.clientHeight;
  });
  stage.clear([own, ...foes.map(boxOf)], panelsOf(root, lying), farthest);
}
/** The frame has got another size without a turn of the phone: a split screen, a folded phone, the bar of the browser. The map keeps
 * its middle by itself, and whoever stood at the side is out of sight. */
export function useResized(again: () => void) {
  const run = useEffectEvent(again);
  useEffect(() => {
    let timer = 0;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(run, 150); };
    window.addEventListener('resize', later);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', later); };
  }, []);
}
/** Foes within a step of the hero: whom he strikes next must not lie under his own buttons. */
export function besides(me: Token, tokens: readonly Token[]): Token[] {
  const apart = (a: number, long: number, b: number, wide: number) => Math.max(b - (a + long), a - (b + wide));
  return tokens.filter(one => one.id !== me.id && !one.away && !one.defeated && hostile(me, one)
    && apart(me.x, span(me), one.x, span(one)) <= 0 && apart(me.y, span(me), one.y, span(one)) <= 0);
}

/** The plate of an aim lies on the map, and every action has a plate of its own height. Once for every aim that has been taken the map
 * makes way for it, afterwards it is moved by the player alone. taken: a new object every time, absent while a finger leads the aim.
 * bottom is the room the player can pull the last row into: that of the highest plate so far, or the map would slide back after each of them. */
export function useAimRoom(now: { stage: RefObject<StageHandle | null>; me: Token; act?: object; watched: readonly Token[]; /** They have been chosen already, so all of them have to be seen. */ picked?: boolean }) {
  const battle = useRef<HTMLElement>(null), done = useRef<object>(undefined), reached = useRef(0), [bottom, deepen] = useState(phoneEdges.right.bottom);
  const { stage } = now, away = useRef<{ from: number; to: number }>(undefined);
  const plate = () => battle.current?.querySelector<HTMLElement>('.play-aim');
  function settle() {
    const root = battle.current, node = plate(), { me, act, watched, picked } = now, taken = act;
    // An upright phone draws no map: the aim waits until it is turned.
    if (!root || !node?.offsetHeight || !act || !taken) return;
    const need = root.clientHeight - panelBox(node, root).y;
    if (need > bottom) return deepen(need);
    // The row of the dice or of the ways has been opened: the plate is higher than when the map made way for it.
    if (done.current === taken && need <= reached.current) return;
    done.current = taken;
    reached.current = need;
    const onScreen = (token: Token) => {
      const { x, y } = stage.current!.place(spot(token));
      return x > 0 && y > 0 && x < root.clientWidth && y < root.clientHeight;
    };
    const map = stage.current, before = map?.scale;
    map?.clear(watchBoxes(me, picked ? watched : watched.filter(onScreen)), panelsOf(root), picked ? farthest : undefined);
    const was = away.current;
    if (map && map.scale < before!) away.current = { from: was && was.to === before ? was.from : before!, to: map.scale };
  }
  /** The aim has been given up: the map comes as near as it was, unless the player has moved it himself. */
  function regain() {
    const map = stage.current, was = away.current;
    away.current = undefined;
    if (map && was?.to === map.scale) map.show(spot(now.me), was.from);
  }
  const latest = useRef(settle);
  latest.current = settle;
  useLayoutEffect(() => settle(), [now.act, bottom]);
  const seen = useRef<{ node?: HTMLElement | null; stop?: () => void }>({});
  // A question of the table takes the plate away and brings another one.
  useLayoutEffect(() => {
    const node = plate();
    if (seen.current.node === node) return;
    seen.current.stop?.();
    const observer = node && new ResizeObserver(() => latest.current());
    if (node) observer!.observe(node);
    seen.current = { node, stop: () => observer?.disconnect() };
  });
  useLayoutEffect(() => () => seen.current.stop?.(), []);
  /** The frame has got another size under the same aim. */
  function again() { done.current = undefined; settle(); }
  return { battle, bottom, regain, again };
}
