import type { SaveAction, SaveAnswer } from '@vtt/shared/table/saves.ts';
import type { Act, Change, Game } from './campaigns.ts';
import type { Campaign } from './locations.ts';

/** saves.json. table: 16 random characters, the name of this table in a folder many of them may share. limit: bytes for one campaign in
 * each folder. second: no answer yet when absent, null when the GM does not want one. gone: saves the GM has deleted. */
export type Settings = {
  readonly table: string; limit: number; second?: string | null; gone: string[];
  /** The file could not be read or written. */
  readonly warning?: string;
  /** A warning when it could not be written. */
  save(): string | undefined;
};

/** Why a campaign does not open while its file is being replaced. */
export const repairing = 'Эта кампания чинится. Подождите минуту.';

/** What an action on the saves sees of the table. Each kind lives in a file of its own. */
export interface Desk {
  /** The open campaign. */
  game(): Game;
  /** The first one. Its database also has the library and the list of campaigns. */
  home(): Game;
  /** A return goes on: nothing else may be done to the saves. */
  readonly returning: boolean;
  state(): Campaign;
  /** A return. Until it ends the table takes no commands and writes nothing by itself. */
  alone<T>(run: () => Promise<T>): Promise<T>;
  change: Change;
  act: Act;
  /** A new campaign whose file is ready. The GM sees it in the list. */
  add(id: string, name: string): void;
  /** Opens a campaign of the list once its whole file has been read. An error leaves the present one open. */
  select(id: string): Promise<void>;
  /** Closes a campaign that is not shown and keeps it closed while its file is being replaced. The game goes on. */
  mend<T>(id: string, run: () => Promise<T>): Promise<T>;
  /** SQLite has refused the first file. If the file itself is broken, whoever watches the table hears of it. */
  broken(error: unknown): void;
  settings: Settings;
  list(): { id: string; name: string }[];
  /** The first database, the one with the list of campaigns. */
  file: string;
}
/** message: why nothing has been done, in words for the GM. */
export type SaveAct<K extends SaveAction['kind']> = (desk: Desk, cmd: Extract<SaveAction, { kind: K }>) => Promise<SaveAnswer | { message: string }>;
