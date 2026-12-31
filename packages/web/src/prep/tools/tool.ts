import type { SignId } from '@garizs/dnd-ui/table/Sign';
import type { ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { StagePoint } from '../../table/BattleField.tsx';
import type { PrepQueue } from '../queue.ts';

/* What a tool of the editor is. Each lives in its own file, useTools.tsx puts them together. */

export type ToolPart = {
  scene: string;
  /** With everything that is still on its way to the table. */
  view: View; queue: PrepQueue;
  /** The tool is chosen. Its hook is called all the time, in the same order. */
  on: boolean;
  /** The players see this very map: the fog waits for a decision. */
  shown: boolean;
  /** Why nothing can be changed now. */
  closed?: string;
  say(text: string): void;
};
export type PrepTool = {
  /** Several buttons of the rail may belong to one tool, see walls.tsx. */
  buttons: readonly { id: string; sign: SignId; name: string; hotkey?: string }[];
  /** Which of them is pressed. */
  at: string; pick?(button: string): void;
  panel: ReactNode; over?: ReactNode;
  /** The place on the map this tool has chosen, see BattleStage. */
  place?: string;
  /** Instead of the relief as it is always drawn. */
  relief?: ReactNode;
  /** Above the map, in points of the screen: a frame to pull, a question. A question stays after the tool is put away. */
  front?: ReactNode;
  point?(p: StagePoint): void;
  /** A cancelled drag ends with the very point it began with. */
  drag?(from: StagePoint, to: StagePoint, end: boolean): void;
  hover?(p: StagePoint | null): void;
  /** Gives up the gesture. true: there was something to give up. */
  stop?(): boolean;
  /** One point back while something is being drawn. */
  back?(): boolean;
  /** Enter, Delete. true: the tool has taken it. */
  key?(key: string): boolean;
};
