import { ToolRail } from '@garizs/dnd-ui/table/FightTools';
import { Fragment, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { StageHandle, StagePoint } from '../../table/BattleField.tsx';
import { msg } from '../../table/i18n.ts';
import { arrived } from '../map-file.ts';
import { useAbout } from './about.tsx';
import { useBrush } from './brushes.tsx';
import { useEraser } from './erase.tsx';
import { useFog } from './fog.tsx';
import { useGrid } from './grid.tsx';
import { useHeight } from './height.tsx';
import { useLight } from './light.tsx';
import { useMarks } from './marks.tsx';
import { usePlacesTool } from './places.tsx';
import { useMeasuring } from './ruler.tsx';
import type { PrepTool, ToolPart } from './tool.ts';
import { useWalls } from './walls.tsx';

export type Tools = {
  rail: ReactNode; /** Instead of the list of creatures. */ panel: ReactNode; over: ReactNode; front: ReactNode; /** Of the tool that draws it by itself. */ relief: ReactNode; /** The light is being arranged: the lamps are drawn by the tool. */ lit: boolean; place?: string;
  /** The map belongs to a tool. */
  busy: boolean;
  point(p: StagePoint): void; drag(from: StagePoint, to: StagePoint, end: boolean): boolean; hover(p: StagePoint | null): void;
  /** One step back: first the gesture, then the tool. false: there was none. */
  stop(): boolean; back(): boolean; /** Enter and Delete. */ press(key: string): boolean;
  /** One Latin letter. */
  letter(code: string): boolean;
  /** Back to the figures. */
  away(): void;
};
type Id = 'walls' | 'rough' | 'height' | 'fog' | 'entry' | 'cover' | 'light' | 'places' | 'marks' | 'about' | 'ruler' | 'erase' | 'grid';
const move = 'move';

/** The rail on the left. take: a tool is taken, let go of everything else. */
export function useTools(part: Omit<ToolPart, 'on'>, { stage, take }: { stage: RefObject<StageHandle | null>; take(): void }): Tools {
  // A map whose cells were only guessed opens with the panel that says so.
  const [picked, set] = useState<Id | undefined>(() => arrived.has(part.scene) ? 'grid' : undefined), owner = useRef<Id | typeof move>(undefined);
  const use = (id: Id): ToolPart => ({ ...part, on: picked === id });
  const tools: Record<Id, PrepTool> = {
    walls: useWalls(use('walls')), rough: useBrush('rough', use('rough')), height: useHeight(use('height')), fog: useFog(use('fog')), entry: useBrush('entry', use('entry')), cover: useBrush('cover', use('cover')),
    light: useLight(use('light')), places: usePlacesTool(use('places'), { stage }), marks: useMarks(use('marks')), about: useAbout(use('about')), ruler: useMeasuring(use('ruler')),
    erase: useEraser(use('erase')), grid: useGrid(use('grid'), { stage }),
  };
  const current = picked && tools[picked], ids = Object.keys(tools) as Id[];
  function pick(button: string) {
    const id = ids.find(id => tools[id].buttons.some(one => one.id === button));
    if (!id || id === picked && tools[id].at === button) return away();
    take();
    tools[id].pick?.(button);
    set(id);
  }
  /** Each tool lets go of what it holds by itself, as soon as another one is chosen. */
  const away = () => set(undefined);
  return {
    rail: <ToolRail className="prep-rail" data-part="tools" label={msg('Инструменты')} value={current?.at ?? move} onChange={pick}
      tools={[{ id: move, sign: 'pointer', name: msg('Двигать фигуры'), hotkey: 'Esc' }, 'gap', ...ids.flatMap(id => tools[id].buttons)]} />,
    panel: current?.panel, over: current?.over, relief: current?.relief, lit: picked === 'light', ...(current?.place && { place: current.place }), front: ids.map(id => <Fragment key={id}>{tools[id].front}</Fragment>), busy: !!current,
    point(p) { current?.point?.(p); },
    drag(from, to, end) {
      const whose = owner.current ??= picked ?? move;
      if (end) owner.current = undefined;
      // The tool was changed in the middle: the rest of its drag belongs to nobody.
      if (whose !== (picked ?? move)) return true;
      current?.drag?.(from, to, end);
      return !!current;
    },
    hover(p) { current?.hover?.(p); },
    stop() {
      if (!current) return false;
      if (!current.stop?.()) set(undefined);
      return true;
    },
    back: () => current?.back?.() ?? false, press: key => current?.key?.(key) ?? false,
    letter(code) {
      const button = ids.flatMap(id => tools[id].buttons).find(({ hotkey }) => hotkey && code === 'Key' + hotkey);
      if (button) pick(button.id);
      return !!button;
    },
    away,
  };
}
