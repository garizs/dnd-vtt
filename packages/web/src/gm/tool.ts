import type { SignId } from '@garizs/dnd-ui/table/Sign';
import type { ReactNode, RefObject } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { StageHandle, StagePoint } from '../table/BattleField.tsx';
import type { Pictures } from '../table/battle-model.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';

/* What a tool of the rail is. Each one lives in its own file, useTools.tsx puts them together. */

export type ToolPart = {
  view: View; images: Pictures; send: Send; disabled: boolean;
  /** The tool is chosen. Its hook is called all the time, in the same order. */
  on: boolean;
  /** Takes the tool in hand: what is chosen in its settings is meant for the map. */
  pick?(): void;
  /** Puts the tool away: it has done what it was taken for. */
  drop?(): void;
  say(text: string): void; stage: RefObject<StageHandle | null>;
};
export type GmTool = {
  id: 'pick' | 'area' | 'ruler' | 'places' | 'map' | 'ask' | 'dice'; sign: SignId; name: string;
  /** One Latin letter works as a key, anything else is only shown. */
  hotkey?: string;
  /** Why the tool cannot be used. A chosen one is put away. */
  blocked?: string; badge?: string;
  /** Beside the rail while the tool is chosen. */
  panel?: ReactNode;
  /** Opened by holding the button. */
  settings?: ReactNode;
  /** Drawn on the map while the tool is chosen. */
  under?: ReactNode; over?: ReactNode;
  /** true: the tool has taken the press. */
  point?(p: StagePoint): boolean;
  /** A cancelled drag ends with the very point it began with. */
  drag?(from: StagePoint, to: StagePoint, end: boolean): boolean;
  hover?(p: StagePoint | null): void;
  /** The place on the map this tool has chosen. */
  place?: string;
  /** Gives up the gesture: Escape, the right button, another tool. true: there was something to give up. */
  stop?(): boolean;
};

/** Players do not see this map now, so there is nobody to show anything to. */
export function offStage(view: View): string | undefined {
  if (view.activeId !== undefined && view.activeId !== view.locationId) return msg('Игроки в другой сцене');
  if (view.paused) return msg('Сначала верните карту');
}
