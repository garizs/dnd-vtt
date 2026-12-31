import { heroLevelLimit } from '@garizs/dnd-core/progression';
import { randomUUID } from 'node:crypto';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import type { DisplayEvent } from './display-events.ts';
import { acceptHero, type HeroCommand } from './hero-accept.ts';
import { heroFromFile } from './hero-file.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import type { Ctx, Done, Handlers } from './modules.ts';
import { fights } from './moments.ts';
import { artOf } from './srd/art.ts';
import type { Audience } from './vision.ts';

/* The sheet of a hero at the table: the whole of it from the phone, a new level from the GM, a file from home. */

export { restoreHero } from './hero-restore.ts';

function takeHero(cmd: HeroCommand, ctx: Ctx): Done {
  const { campaign, seat, token } = ctx, binding = token && campaign.sheets?.[token.id];
  if (seat.role !== 'play' || !token || !binding) return 'access';
  return acceptHero(ctx, token, binding, cmd) ?? { id: String(binding.n) };
}

type LevelCommand = Extract<Command, { type: 'level' }>;
/** Both live no longer than the process: who is choosing a new level on the phone, and whom the TV has yet to
 * show with one. Heroes of other campaigns may be among them. */
const choosing = new Set<string>(), granted = new Set<string>();

function level({ id, change }: LevelCommand, { campaign, seat, token, notes }: Ctx): Done {
  const sheets = campaign.sheets ?? {};
  if (change.kind === 'choosing') {
    if (seat.role !== 'play' || !token || !sheets[token.id]) return 'access';
    // Whoever has just taken the level or lost the leave to is not choosing any more either way.
    if (change.on && sheets[token.id]!.grow === undefined) return 'stale';
    choosing[change.on ? 'add' : 'delete'](token.id);
    return { quiet: true };
  }
  if (seat.role !== 'gm' || id) return 'access';
  const grant = change.kind === 'grant', names = new Map(currentScene(campaign).tokens.map(t => [t.id, t.name]));
  // Потолок кампании одинаков при входе, в редакторе и при выдаче уровня.
  const heroes = [...new Set(change.heroes)].filter(hero => sheets[hero] && names.has(hero) && !(grant && sheets[hero]!.profile.level >= heroLevelLimit));
  if (!heroes.length) return 'access';
  // A second press gives no second level.
  const changed = heroes.filter(hero => (sheets[hero]!.grow === undefined) === grant);
  if (!changed.length) return { quiet: true };
  if (grant && fights(currentScene(campaign))) return 'fight';
  for (const hero of changed) {
    const binding = sheets[hero]!, { level } = binding.profile, name = names.get(hero)!;
    if (grant) {
      binding.grow = level + 1;
      granted.add(hero);
      notes.push(`${name}: новый уровень ${level} → ${level + 1}`);
    } else {
      delete binding.grow;
      notes.push(name + ': новый уровень отозван');
    }
  }
}

export const handlers: Handlers = { hero: takeHero, level, heroFile: heroFromFile };

/** heroDesk for the GM. */
export function heroView({ sheets }: Campaign, _scene: Scene, seat: Audience, _visible: ReadonlySet<string>): Partial<View> {
  if (seat.role !== 'gm' || !sheets) return {};
  return { heroDesk: Object.fromEntries(Object.entries(sheets).map(([id, { profile: { level }, grow, saved }]) =>
    [id, { level, grow, ...(choosing.has(id) && { choosing: true as const }), short: saved?.short }])) };
}

/** What the owner receives about the sheet itself. Whoever calls knows that there is one. */
export function sheetPart(campaign: Campaign, id: string): Pick<NonNullable<View['sheet']>, 'n' | 'grow' | 'fights'> {
  const { n = 0, grow } = campaign.sheets![id]!;
  // Only a fight that goes on: the gathering for one behind the curtain is still a secret of the GM.
  const fights = !!currentScene(campaign).initiative && !campaign.aside?.includes(id);
  return { n, grow, ...(fights && { fights }) };
}

/** After every step: a level that has been reached, by any way, is allowed no more. */
export function settleHeroes({ sheets = {} }: Campaign, _notes: string[]): void {
  for (const binding of Object.values(sheets)) if (binding.grow !== undefined && binding.grow <= binding.profile.level) delete binding.grow;
  for (const id of choosing) if (sheets[id]?.grow === undefined) choosing.delete(id);
}

/** The word «Победа» comes first and stays for 8 seconds. */
const shownFor = 12_000;
/** The heroes with a new level, for the TV, once: when nothing else is going on there. */
export function levelFrame(campaign: Campaign): DisplayEvent | undefined {
  const shown = currentScene(campaign), { sheets = {} } = campaign;
  if (!granted.size || campaign.curtain || campaign.presentation || fights(shown)) return;
  const heroes = shown.tokens.filter(t => sheets[t.id] && granted.delete(t.id)).flatMap(token => {
    const { id, name, color, portrait, figure } = token, { profile: { level: from }, grow: to } = sheets[id]!;
    const art = artOf(token) ?? (figure?.emblem && 'badge:' + figure.emblem);
    return to === undefined || to <= from ? [] : [{ id, name, color, portrait, ...(art && { art }), from, to }];
  });
  return heroes.length ? { kind: 'level', id: randomUUID(), heroes, expiresAt: Date.now() + shownFor } : undefined;
}

/** The phone has been away for longer than the delay, so nobody is choosing a level there. */
export function heroGone(id: string): void {
  choosing.delete(id);
}
