import type { CombatEvent } from './combat-result.ts';
import type { Roll } from './dice.ts';
import type { Health } from './health.ts';
import type { Token } from './protocol.ts';

/** fight: moves, strikes, hit points. field: map, walls, fog. show: what the group
 * is looking at. party: seats, sheets, rewards. scene: figures and locations. */
export type LogKind = 'fight' | 'field' | 'show' | 'party' | 'scene';

/** How a companion has looked while it was on the map. */
export type LogFace = Pick<Token, 'id' | 'name' | 'color' | 'art' | 'figure'>;
/** One accepted command as the GM's journal shows it. Never sent to players or the TV. */
export type LogEntry = {
  /** Position in the journal, to ask for older entries. */
  n: number;
  id: string;
  at: number;
  kind: LogKind;
  /** The type of the command. */
  cause: string;
  /** What the command did. Hit points: damage, heal, temp, set, clear, deathSave. Effects: add, end,
   * hide, show. A decision about a spell: show, done. Older entries do not say, nor have the fields below. */
  change?: string;
  /** Hit points of the damage or the healing. */
  amount?: number;
  /** A correction of the numbers themselves. */
  hp?: { from?: Health; to: Health };
  /** A death save: the face or the total that has decided, the marks it has brought and what it has ended with. */
  death?: { roll: number; ok: number; fail: number; end?: 'up' | 'stable' | 'dead' };
  /** The spell, the ability or the effect by its name, and who it is about. */
  about?: string;
  on?: { id: string; name: string }[];
  title: string;
  /** The same thing as the object of «Отменить …». */
  label: string;
  /** Who pressed the button: the GM or the player of this hero. */
  by: string;
  /** Whose act it is. Differs from `by` when the GM acts for a hero. */
  actor?: string;
  name?: string;
  scene?: string;
  round?: number;
  /** Why this entry cannot be undone. */
  locked?: string;
  undone?: true;
  /** The entry this one has undone, and what could not be returned. */
  undoes?: string;
  kept?: string[];
  /** Who was asked during this act and what the answer was. byGm: the GM answered for the player.
   * byHand: the dice were thrown at the table and named. */
  answers?: { id: string; name: string; label?: string; byGm?: true; byHand?: true }[];
  /** What the rules did by themselves, or why something did not take effect. */
  notes?: string[];
  outcome?: CombatEvent;
  /** Companions of this entry as they looked: one that has fallen apart is not on the map any more. */
  faces?: LogFace[];
  roll?: Roll;
  /** A return to a save: the last entry that belongs to it, 0 for none. */
  back?: number;
  /** The game has gone back to before this entry. */
  past?: true;
};

/** The game has gone back to a save after entry n, the last one this screen has seen. */
export const wentBack = (log: readonly LogEntry[], n: number) => log.some(entry => entry.back !== undefined && entry.n > n);
