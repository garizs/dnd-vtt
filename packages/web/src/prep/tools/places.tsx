import { SidePanel } from '@garizs/dnd-ui/table/EditorPanels';
import type { RefObject } from 'react';
import { usePlaces } from '../../gm/PlacesTool.tsx';
import type { StageHandle } from '../../table/BattleField.tsx';
import { msg } from '../../table/i18n.ts';
import { placeStep } from '../ground-edits.ts';
import type { PrepTool, ToolPart } from './tool.ts';

/** What the list on the right, the rail and the bar above leave free. */
const room = () => ({ left: 124, top: 64, right: innerWidth - (innerWidth > 900 ? 342 : 8), bottom: innerHeight - 12 });

/** Lava, gas, smoke, live wires: the very tool of the fight. What is drawn here goes into every fight of the scene. */
export function usePlacesTool({ scene, view, queue, closed, on, say }: ToolPart, { stage }: { stage: RefObject<StageHandle | null> }): PrepTool {
  const tool = usePlaces({ view, send() {}, disabled: !!closed, on, say, stage }, { room, save: (make, done) => closed ? say(closed) : queue.push(placeStep(scene, make, done)) });
  return {
    buttons: [{ id: 'places', sign: 'bolt', name: msg('Опасные места: лава, газ, дым'), hotkey: 'P' }], at: 'places', ...(tool?.place && { place: tool.place }),
    panel: <><SidePanel className="prep-side" data-part="places" title={msg('Опасные места')}>{tool?.list}</SidePanel>{tool?.menu}</>, relief: undefined,
    over: tool?.under,
    point: p => void tool?.point?.(p), drag: (from, to, end) => void tool?.drag?.(from, to, end), hover: p => tool?.hover?.(p), stop: () => tool?.stop?.() ?? false,
  };
}
