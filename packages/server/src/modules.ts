import type { Bad, Odds } from '@vtt/shared/table/field.ts';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import type { StuckMob } from '@vtt/shared/table/library.ts';
import type { Command, Token, View } from '@vtt/shared/table/protocol.ts';
import * as aside from './aside.ts';
import type { DisplayEvent } from './display-events.ts';
import { hideouts } from './battle-senses.ts';
import * as heroes from './heroes.ts';
import * as lair from './battle-lair.ts';
import type { Campaign, Scene } from './locations.ts';
import type { Shelf } from './mob-shelf.ts';
import * as pause from './pause.ts';
import * as places from './places.ts';
import * as prep from './prep.ts';
import { entersOf, flybyOf, walkers } from './battle-flags.ts';
import type { Phones } from './presence.ts';
import * as rest from './rest.ts';
import type { Reason } from './stage.ts';
import * as study from './study.ts';
import type { Audience } from './vision.ts';

/* Where the parts of a fight plug into the table. A part owns its commands and
 * its piece of the view, and lives in one file. table.ts checks who sends the
 * command, whose figure it is and what the turn allows, saves and publishes.
 * This file reads the commands of the parts while it loads, so they import nothing but types from here. */

/** What a part works with. Everything here is a draft: a refusal throws it away. */
export type Ctx = {
  campaign: Campaign; scene: Scene; seat: Audience;
  /** Lines for the GM's journal. */
  notes: string[];
  /** Who is on the line. */
  phones: Phones;
  /** The figure named in the command. */
  token?: Token;
  /** The GM's own mobs as they are now. */
  shelf: Shelf;
  /** Keep a picture and get its hash. */
  image(data: string | null | undefined): string | null;
  /** Whether the table has these books of a hero. */
  books(hash: string): boolean;
  /** From now on the player of this figure has these texts and no others. hero: the characterId. They are written together
   * with the step, into a table of their own, never into the campaign or the journal. false: they do not fit. */
  texts(id: string, hero: string, texts: Record<string, string>): boolean;
};
/** Own dice that cannot be: the only refusal that says more than one word. */
export type BadRoll = { reason: 'roll'; bad: Bad };
/** A refusal, or what the sender and the table receive. An answer with odds is not saved, neither is a quiet one: it is only shown. */
/** Who finds no room on the new map. */
export type NoRoom = { reason: 'fit'; who: string[] };
export type Done = Reason | BadRoll | NoRoom | undefined | { id?: string; outcome?: CombatEvent; event?: DisplayEvent; odds?: Odds; quiet?: true;
  stuck?: Pick<StuckMob, 'name' | 'why'>[] };
export type Handlers = { [T in Command['type']]?: (cmd: Extract<Command, { type: T }>, ctx: Ctx) => Done };

export const refused = (result: unknown): result is Reason | BadRoll | NoRoom =>
  typeof result === 'string' || (!!result && typeof result === 'object' && 'reason' in result);

/** A command nobody has taken is refused as one the sender may not use. */
export const handlers: Handlers = {
  habit(cmd, { token }) {
    if (token?.kind !== 'hero') return 'access';
    if (cmd.dice) token.dice = cmd.dice;
    if (cmd.chase) token.chase = cmd.chase;
  },
  mobDice(cmd, { campaign }) {
    if (cmd.dice === 'table') delete campaign.dice;
    else campaign.dice = cmd.dice;
  },
  ...places.handlers, ...study.handlers, ...rest.handlers,
  ...pause.handlers, ...aside.handlers, ...heroes.handlers, ...prep.handlers, ...lair.handlers,
};

/** The new part of the view, already for this seat. */
export function moduleView(campaign: Campaign, scene: Scene, seat: Audience, visible: ReadonlySet<string>): Partial<View> {
  const { chaseBy, dice, known } = campaign;
  const field = places.placesFor(campaign, scene, seat, visible);
  return {
    field, ...(seat.role !== 'display' && { enters: entersOf(scene, walkers(scene, seat), seat.role === 'gm' ? undefined : visible) }), ...hideouts(campaign, scene, seat, field ?? []), ...study.view(campaign, scene, seat, visible),
    ...rest.restView(campaign, scene, seat, visible), ...pause.pauseView(campaign, scene, seat),
    ...heroes.heroView(campaign, scene, seat, visible),
    ...(seat.role === 'gm' && { ...lair.view(campaign, scene), fieldRevision: scene.fieldRevision ?? 0, chaseBy, flyby: flybyOf(scene), mobDice: dice, known }),
  };
}
