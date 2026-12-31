import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { CellMarks } from '@garizs/dnd-ui/Field';
import { Switch, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign, type SignId } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useMemo, useRef, useState } from 'react';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { defaultGrid, sameCell, type Cell, type Command, type View } from '@vtt/shared/table/protocol.ts';
import type { StagePoint } from '../table/BattleField.tsx';
import { msg } from '../table/i18n.ts';
import { useScreenKeys } from './keys.ts';
import {
  brushed, cellsOf, crossing, doorAt, doorChange, doorSpan, fogChange, fogCommand, fogDraft, fogMask, keptFog, maxPoints, strokeCommand, terrainCommand, wallAt,
  type FogDraft, type MapMode, type Spot, type Stroke,
} from './map-tool.ts';
import { offStage, type GmTool, type ToolPart } from './tool.ts';
import './gm-panels.css';

/** hotkey: one Latin letter takes the map with this mode at once. */
const modes: { id: MapMode; sign: SignId; name: string; text: string; hotkey?: string }[] = [
  { id: 'door', sign: 'door', name: msg('Дверь'), text: msg('Нажмите дверь или стену') },
  { id: 'wall', sign: 'wall', name: msg('Стена'), text: msg('Протяните'), hotkey: 'W' },
  { id: 'erase', sign: 'erase', name: msg('Стереть'), text: msg('Нажмите стену, дверь или окно') },
  { id: 'rough', sign: 'mountain', name: msg('Трудная местность'), text: msg('Протяните · Shift стирает') },
  { id: 'cover', sign: 'cover', name: msg('Укрытие'), text: msg('Протяните · Shift стирает') },
  { id: 'fog', sign: 'fog', name: msg('Туман'), text: msg('Протяните · Shift закрывает'), hotkey: 'F' },
];
const widths = [1, 3, 5].map(value => ({ value, label: String(value) }));
const brushes: readonly MapMode[] = ['rough', 'cover', 'fog'];

/** Drawn, but not on the table yet. done: let go, it waits for the answer or for another try. */
type Draft = ({ kind: 'wall'; points: [Cell, Cell] } | { kind: 'stroke'; stroke: Stroke }) & { done?: true };
/** One drag from its press to its end. */
type Gesture = { from: StagePoint; mode: MapMode; idle: boolean; on: boolean; points: Cell[]; fog?: FogDraft; before?: FogDraft };
type Look = 'door' | 'opening' | 'draft' | 'erase';

const Line = ({ ends: [a, b], look }: { ends: readonly [Cell, Cell]; look: Look }) => <g data-look={look}>
  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} /><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
</g>;

/** What lies under the pointer, as one word: the screen is drawn anew only when it changes. */
function spotKey(view: View, mode: MapMode, p: StagePoint): string {
  if (brushes.includes(mode)) return [p.cell.x, p.cell.y, p.shift].join();
  if (mode === 'wall') return [crossing(p).x, crossing(p).y].join();
  const door = mode === 'door' && doorAt(view, p), wall = door ? undefined : wallAt(view, p);
  return door ? 'door ' + door.index : !wall ? '' : mode === 'erase' ? 'wall ' + wall.index : [wall.index, wall.at.x.toFixed(1), wall.at.y.toFixed(1)].join();
}

/** Doors, walls, rough ground, cover and fog at any moment of the fight. Everything goes to the journal and can be undone. */
export function useMapTool({ view, send, disabled, on, pick, say }: ToolPart): GmTool | undefined {
  const [mode, setMode] = useState<MapMode>('door'), [width, setWidth] = useState(1), [live, setLive] = useState(false);
  const [draft, draw] = useState<Draft>(), [fog, setFog] = useState<FogDraft>(), [hint, point] = useState<StagePoint>(), [opening, open] = useState<Spot>();
  const gesture = useRef<Gesture>(undefined), sent = useRef<string>(undefined);
  const { terrainRevision, grid = defaultGrid } = view, radius = (width - 1) / 2, kept = fog && keptFog(view, fog, sent.current);

  /** Lets go of everything half drawn. The fog stays as it was before the stroke. */
  function drop(): boolean {
    const g = gesture.current, pulled = !!g && !g.idle && g.mode !== 'door' && g.mode !== 'erase';
    if (pulled) {
      g.idle = true;
      if (g.mode === 'fog') setFog(g.before);
    }
    draw(undefined);
    open(undefined);
    point(undefined);
    return pulled || !!draft || !!opening;
  }
  useEffect(() => { drop(); }, [on, mode, view.locationId, view.mapRevision]);
  useEffect(() => { sent.current = undefined; setFog(undefined); }, [view.locationId]);
  useEffect(() => {
    if (!fog || kept === fog) return;
    if (!kept && fog.mask !== sent.current) say(msg('Туман уже изменился, черновик сброшен'));
    setFog(kept);
    const g = gesture.current;
    if (!g?.fog) return;
    // Its own fog has come in the middle of the next stroke, and the stroke goes on from it.
    const next = keptFog(view, g.fog, sent.current);
    if (next || g.fog.mask === fogMask(view)) Object.assign(g, { fog: next ?? fogDraft(view), before: g.before && keptFog(view, g.before, sent.current) });
    else g.idle = true;
  });

  const change = useMemo(() => kept && fogChange(view, kept.mask), [kept, view.fog, view.grid]);
  const count = change ? change.opens.length + change.closes.length : 0, shutting = change?.closes.length ?? 0;
  const unsent = draft?.done && !disabled ? draft : undefined;

  function ask(cmd: Command, done?: () => void) {
    if (disabled) say(msg('Ждём ответа'));
    else send(cmd, done);
  }
  /** A refusal leaves the drawing where it is, to be sent again. */
  function put(drawn: Draft) {
    const done: Draft = { ...drawn, done: true };
    draw(done);
    ask(done.kind === 'wall' ? terrainCommand(view, { kind: 'draw', material: 'wall', points: done.points }) : strokeCommand(view, done.stroke),
      () => draw(now => now === done ? undefined : now));
  }
  function show(next: FogDraft) {
    if (disabled) return say(msg('Ждём ответа'));
    sent.current = next.mask;
    send(fogCommand(view, next), () => setFog(now => now?.mask === next.mask ? undefined : now));
  }
  /** Fog that has come back to what it is on the table is no draft. */
  function brush(next: FogDraft, end: boolean) {
    if (end && next.mask === fogMask(view)) return setFog(undefined);
    const now = keptFog(view, next, sent.current) ?? next;
    setFog(now);
    if (end && live) show(now);
  }
  useScreenKeys(event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || terrainRevision === undefined) return;
    const next = modes.find(({ hotkey }) => hotkey && event.code === 'Key' + hotkey)?.id;
    if (!next) return;
    event.preventDefault();
    setMode(next);
    pick?.();
  });
  useScreenKeys(event => {
    if (event.key !== 'Enter' || !on || event.altKey || event.ctrlKey || event.metaKey || !(unsent || mode === 'fog' && count)) return;
    event.preventDefault();
    if (unsent) put(unsent);
    else show(kept!);
  });
  if (terrainRevision === undefined) return;

  const stroke = (g: Gesture): Draft => ({ kind: 'stroke', stroke: { layer: g.mode === 'cover' ? 'cover' : 'rough', on: g.on, points: g.points, radius } });
  const dab = (fog: FogDraft, points: Cell[], on: boolean): FogDraft => ({ ...fog, mask: paintFog(fog.mask, grid, { kind: 'brush', points, radius }, on) });
  function begin(from: StagePoint): Gesture {
    const start: Gesture = { from, mode, idle: false, on: !from.shift, points: [from.cell] };
    point(undefined);
    open(undefined);
    return mode === 'fog' ? { ...start, before: kept, fog: dab(kept ?? fogDraft(view), start.points, start.on) } : start;
  }
  /** The next cell of a brush. */
  function reach(g: Gesture, cell: Cell) {
    const last = g.points.at(-1)!;
    if (sameCell(last, cell) || g.points.length >= maxPoints) return false;
    // The strokes that wait hold the former list.
    g.points = [...g.points, cell];
    if (g.fog) g.fog = dab(g.fog, [last, cell], g.on);
    return true;
  }
  function finish(g: Gesture) {
    if (g.fog) brush(g.fog, true);
    else put(stroke(g));
  }

  const form = <div className="gm-places" data-part="map">
    <div className="gm-place-tiles" role="group" aria-label={msg('Что править')}>
      {modes.map(({ id, sign, name, text, hotkey }) => <ToolButton key={id} className="gm-place-tile" data-id={id} pressed={id === mode} label={name} hint={text} hotkey={hotkey} onClick={() => { setMode(id); pick?.(); }}>
        <Sign id={sign} size={26} /><span>{name}</span>
      </ToolButton>)}
    </div>
    {brushes.includes(mode) && <div className="gm-places-row"><span>{msg('Ширина кисти')}</span>
      <Segmented label={msg('Ширина кисти')} layout="separate" value={width} onChange={setWidth} options={widths} />
    </div>}
    {mode === 'fog' && <Switch data-part="fog-live" on={live} onChange={setLive}>{msg('Сразу')}</Switch>}
    <p>{modes.find(({ id }) => id === mode)!.text}</p>
    {mode === 'door' && opening && <div className="gm-place-buttons">
      <Button variant="primary" data-part="door-cut" disabled={disabled} onClick={cut}>{msg('Сделать дверью')}</Button>
    </div>}
    {unsent && <div className="gm-place-buttons">
      <Button variant="primary" data-part="map-again" onClick={() => put(unsent)}>{msg('Повторить')}</Button>
      <Button data-part="map-drop" onClick={() => draw(undefined)}>{msg('Отмена')}</Button>
    </div>}
    {mode === 'fog' && kept && count > 0 && <>
      <div className="gm-place-buttons">
        <Button variant="primary" data-part="fog-show" disabled={disabled} onClick={() => show(kept)}>{shutting ? msg`Закрыть клеток: ${shutting}` : msg('Показать')}</Button>
        <Button data-part="fog-drop" disabled={disabled} onClick={() => setFog(undefined)}>{msg('Сбросить')}</Button>
      </div>
    </>}
  </div>;

  /** Not the whole wall: a door is one cell wide. */
  function cut() {
    const wall = opening && wallAt(view, opening);
    if (!wall) return open(undefined);
    ask(terrainCommand(view, { kind: 'draw', material: 'door', closed: true, points: doorSpan(wall.wall, wall.at) }), () => open(undefined));
  }

  const lines: { ends: readonly [Cell, Cell]; look: Look }[] = [], door = hint && mode === 'door' ? doorAt(view, hint) : undefined;
  const wall = hint && !door && (mode === 'door' || mode === 'erase') ? wallAt(view, hint) : undefined, chosen = opening && wallAt(view, opening);
  if (door) lines.push({ ends: [door.wall.from, door.wall.to], look: 'door' });
  if (wall) lines.push(mode === 'erase' ? { ends: [wall.wall.from, wall.wall.to], look: 'erase' } : { ends: doorSpan(wall.wall, wall.at), look: 'opening' });
  if (chosen) lines.push({ ends: doorSpan(chosen.wall, chosen.at), look: 'door' });
  if (draft?.kind === 'wall') lines.push({ ends: draft.points, look: 'draft' });
  const dot = mode === 'wall' && hint && crossing(hint), dabbed = draft?.kind === 'stroke' ? draft.stroke : undefined;
  const foot = hint && brushes.includes(mode) && <CellMarks cells={brushed(view, [hint.cell], radius)} look={mode === 'fog' ? hint.shift ? 'risk' : 'entry' : hint.shift ? 'hazard' : mode === 'cover' ? 'cover' : 'risk'} />;

  return {
    id: 'map', sign: 'map', name: msg('Карта'), hotkey: 'M', blocked: offStage(view), ...(count && { badge: String(count) }), panel: form, settings: form,
    under: <>
      {mode === 'cover' && <CellMarks cells={cellsOf(view, view.cover)} look="cover" />}
      {dabbed && <CellMarks cells={brushed(view, dabbed.points, dabbed.radius)} look={!dabbed.on ? 'hazard' : dabbed.layer === 'cover' ? 'cover' : 'risk'} />}
    </>,
    // The fog of the master lies over the figures: what it is going to be is drawn above it.
    over: <>
      {mode === 'fog' && change && <><CellMarks cells={change.opens} look="entry" /><CellMarks cells={change.closes} look="risk" /></>}
      {foot}
      {(lines.length > 0 || dot) && <svg className="gm-map-lines" data-part="map-lines" viewBox={'0 0 ' + grid.cols + ' ' + grid.rows} preserveAspectRatio="none" aria-hidden="true">
        {lines.map((line, i) => <Line key={i} {...line} />)}{dot && <circle cx={dot.x} cy={dot.y} r=".17" />}
      </svg>}
    </>,
    point(p) {
      gesture.current = undefined;
      if (mode === 'door') {
        const change = doorChange(view, p), wall = change ? undefined : wallAt(view, p);
        open(wall?.at);
        if (change) ask(terrainCommand(view, change));
        else if (!wall) say(msg('Рядом нет ни двери, ни стены'));
      } else if (mode === 'erase') {
        const wall = wallAt(view, p) ?? doorAt(view, p);
        if (wall) ask(terrainCommand(view, { kind: 'remove', index: wall.index }));
        else say(msg('Здесь нечего стирать'));
      } else if (mode === 'wall') say(msg('Протяните'));
      else finish(begin(p));
      return true;
    },
    drag(from, to, end) {
      const g = gesture.current?.from === from ? gesture.current : gesture.current = begin(from);
      if (end) gesture.current = undefined;
      if (g.idle || g.mode === 'door' || g.mode === 'erase') return true;
      // A cancelled drag ends with the very point it began with.
      if (to === from) {
        gesture.current = g;
        drop();
        gesture.current = undefined;
        return true;
      }
      if (g.mode === 'wall') {
        const points: [Cell, Cell] = [crossing(from), crossing(to)], empty = sameCell(...points);
        if (empty) draw(undefined);
        else if (end) put({ kind: 'wall', points });
        else draw(now => now?.kind === 'wall' && !now.done && now.points.every((p, i) => sameCell(p, points[i]!)) ? now : { kind: 'wall', points });
        return true;
      }
      const moved = reach(g, to.cell);
      if (end) finish(g);
      else if (g.fog) brush(g.fog, false);
      else if (moved || !draft || draft.done) draw(stroke(g));
      return true;
    },
    hover(p) { point(now => p && now && spotKey(view, mode, now) === spotKey(view, mode, p) ? now : p ?? undefined); },
    stop: drop,
  };
}
