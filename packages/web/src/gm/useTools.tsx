import { ToolRail } from '@garizs/dnd-ui/table/FightTools';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { StagePoint } from '../table/BattleField.tsx';
import { msg } from '../table/i18n.ts';
import { useArea } from './AreaTool.tsx';
import { useAsk } from './AskTool.tsx';
import { useDiceTool } from './DiceTool.tsx';
import { useScreenKeys } from './keys.ts';
import { useMapTool } from './MapTool.tsx';
import { usePlaces } from './PlacesTool.tsx';
import { useRuler } from './RulerTool.tsx';
import type { GmTool, ToolPart } from './tool.ts';

export type Tools = {
  rail: ReactNode; panel: ReactNode; under: ReactNode; over: ReactNode;
  /** A tool is chosen, the map belongs to it. */
  busy: boolean;
  /** Its panel lies over the map and needs nothing from it. */
  aside: boolean;
  /** The place on the map it has chosen. */
  place?: string;
  point(p: StagePoint): boolean; drag(from: StagePoint, to: StagePoint, end: boolean): boolean; hover(p: StagePoint | null): void;
  /** One step back: first the gesture, then the tool. */
  stop(): void;
  /** null puts the tool away without asking for the hand. */
  pick(id: string | null): void;
};
const select: GmTool = { id: 'pick', sign: 'pointer', name: msg('Выбор'), hotkey: 'Esc' };

/** The rail on the left. It knows the order of the tools and which one holds the map, everything else is their own. */
export function useTools({ take, ...part }: Omit<ToolPart, 'on' | 'pick' | 'drop'> & { /** The hand is wanted here: let go of everything else. */ take(): void }): Tools {
  const [picked, set] = useState<string | null>(null);
  /** Whoever has heard the beginning of a drag hears its end, whatever is chosen in between. */
  const owner = useRef<string>(undefined);
  const use = (id: GmTool['id']): ToolPart => ({ ...part, on: picked === id, pick() { if (current?.id !== id) pick(id); }, drop() { set(now => now === id ? null : now); } });
  const area = useArea(use('area')), ruler = useRuler(use('ruler')), places = usePlaces(use('places'));
  const map = useMapTool(use('map')), ask = useAsk(use('ask')), dice = useDiceTool(use('dice'));
  const tools = [select, area, ruler, places, map, ask, dice].filter(tool => tool !== undefined);
  const current = tools.find(({ id, blocked }) => id === picked && !blocked), busy = !!current;
  useEffect(() => { if (picked && !busy) set(null); }, [picked, busy]);

  function pick(id: string | null) {
    const tool = tools.find(tool => tool.id === id);
    if (id !== null && !tool) return;
    if (tool?.blocked) return part.say(tool.blocked);
    current?.stop?.();
    if (tool) take();
    set(!tool || tool === select || tool === current ? null : tool.id);
  }
  useScreenKeys(event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const tool = tools.find(({ hotkey }) => hotkey?.length === 1 && event.code === 'Key' + hotkey);
    if (!tool) return;
    event.preventDefault();
    pick(tool.id);
  });

  return {
    rail: <ToolRail className="gm-rail" data-part="tools" label={msg('Инструменты')} tools={tools} value={current?.id ?? select.id} onChange={pick} />,
    panel: current?.panel && <div className="gm-tool-panel" data-part="tool-panel">{current.panel}</div>,
    under: current?.under, over: current?.over, busy, aside: current?.id === 'dice' || current?.id === 'ask', pick, ...(current?.place !== undefined && { place: current.place }),
    point: p => current?.point?.(p) ?? false,
    drag(from, to, end) {
      const whose = owner.current ??= current?.id ?? select.id;
      if (end) owner.current = undefined;
      if (whose === select.id) return false;
      // The tool was put away in the middle: the rest of its drag must not carry a figure.
      return whose !== current?.id || (current.drag?.(from, to, end) ?? false);
    },
    hover(p) { current?.hover?.(p); },
    stop() { if (current && !current.stop?.()) set(null); },
  };
}
