import { masterView } from './battle-flags.ts';
import { battleBook } from './battle-world.ts';
import { isExhaustion } from '@garizs/dnd-core/data/states';
import { itemCaption } from '@garizs/dnd-core/skills/itemLabels';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { LogEntry } from '@vtt/shared/table/game-log.ts';
import type { Command, Token } from '@vtt/shared/table/protocol.ts';
import { stateNames } from '@vtt/shared/table/reveal.ts';
import type { Campaign } from './locations.ts';

/* What a command has changed, in numbers and names, so that the GM finds the entry to undo.
 * It is read from the command and from both states. The words are chosen by the screen. */

export type Facts = Pick<LogEntry, 'change' | 'amount' | 'hp' | 'death' | 'about' | 'on'>;
type Side = { campaign: Campaign; tokens: readonly Token[] };

const savesOf = ({ campaign }: Side, token?: Token) => (token && (campaign.sheets?.[token.id]?.profile ?? token).deathSaves) ?? { ok: 0, fail: 0 };
const stateName = (id: string) => stateNames.find(([key]) => key === id)?.[1];
/** A state is called as on its button, a spell by its own name. */
const effectName = (e: ActiveEffect) => (e.conditions.length === 1 && e.key === e.conditions[0] ? stateName(e.key) : undefined) ?? e.name;

function healthFacts({ id, change }: Pick<Extract<Command, { type: 'health' }>, 'id'|'change'>, before: Side, after: Side, roll?: CombatRoll): Facts {
  const { kind } = change, was = before.tokens.find(t => t.id === id), now = after.tokens.find(t => t.id === id);
  if (kind === 'damage' || kind === 'heal' || kind === 'temp') return { change: kind, amount: change.amount };
  if (kind === 'set') return { change: kind, hp: { from: was?.health, to: { current: change.current, max: change.max, temp: change.temp } } };
  if (kind === 'deathSave' && !roll && now?.deathRoll) roll = { kind: 'physical', natural: now.deathRoll, total: now.deathTotal ?? now.deathRoll };
  if (kind !== 'deathSave' || !roll) return { change: kind };
  const old = savesOf(before, was), saves = savesOf(after, now), up = !!now?.health?.current;
  // Three successes make the hero stable, and Core starts the count again.
  const held = !!saves.stable && !old.stable;
  const natural = 'natural' in roll ? roll.natural : undefined;
  return { change: kind, death: {
    // PHB 2014 p. 197. These two faces decide by themselves, whatever is added to them.
    roll: natural === 1 || natural === 20 ? natural : roll.total,
    ok: up ? 0 : held ? 1 : Math.max(0, saves.ok - old.ok), fail: up ? 0 : Math.max(0, saves.fail - old.fail),
    end: up ? 'up' : now && now.defeated ? 'dead' : held || saves.ok >= 3 ? 'stable' : undefined,
  } };
}

function effectFacts({ change }: Extract<Command, { type: 'effect' }>, before: Side, named: (ids: readonly string[]) => Facts['on']): Facts {
  if (change.kind === 'add') {
    const { what, targets } = change, on = named(targets);
    if ('exhaustion' in what) return { change: what.exhaustion ? 'add' : 'end', about: what.exhaustion ? 'Истощение ' + what.exhaustion : 'Истощение', on };
    return { change: 'add', about: 'condition' in what ? stateName(what.condition) : (battleBook.of('effect', what.known) ?? battleBook.of('effect', 'effect:' + what.known))?.name, on };
  }
  const uids = change.kind === 'end' ? change.uids : [change.uid];
  const scene = before.campaign.scenes.find(s => s.tokens === before.tokens);
  const effects = before.tokens.flatMap(t => (scene ? masterView(scene, t.id) : t.effects) ?? []).filter(e => uids.includes(e.uid));
  if (change.kind === 'shake') return { about: 'Встряска', on: named(effects.map(e => e.on)) };
  return { change: change.kind === 'end' ? 'end' : change.hidden ? 'hide' : 'show',
    about: [...new Set(effects.map(e => isExhaustion(e) ? 'Истощение' : effectName(e)))].join(', ') || undefined, on: named([...new Set(effects.map(e => e.on))]) };
}

const levelOf = (campaign: Campaign, id: string) => campaign.sheets?.[id]?.profile.level ?? 0;
export const leveled = (cmd: Command, before: Campaign, after: Campaign): boolean =>
  'id' in cmd && typeof cmd.id === 'string' && levelOf(after, cmd.id) > levelOf(before, cmd.id);

/** What the player has done with a window of his sheet: «Создать ячейку», «Зелье лечения». Only a card or a thing this hero
 * had before the edit counts, and a window goes by its name in Core: the phone has no words of its own here. A new level is
 * told of by itself. undefined: an ordinary edit. */
export function sheetAct(cmd: Command | undefined, before: Campaign, after: Campaign): string | undefined {
  if (cmd?.type !== 'hero' || !cmd.act || leveled(cmd, before, after)) return;
  const { act } = cmd, profile = before.sheets?.[cmd.id]?.profile;
  if ('card' in act) return itemCaption(act.card)?.name ?? profile?.abilities.find(({ id }) => id === act.card)?.name;
  const thing = profile?.inventory?.find(({ uid }) => uid === act.thing);
  return thing && (thing.own?.name ?? thing.custom?.name ?? act.name).slice(0, 120).trim();
}

export function deathFacts(id:string, scene:string, old:Campaign, next:Campaign, roll:CombatRoll) {
  const side = (campaign: Campaign): Side => ({ campaign, tokens: campaign.scenes.find(s => s.id === scene)?.tokens ?? [] });
  return healthFacts({ id, change:{kind:'deathSave'} }, side(old), side(next), roll).death;
}

/** roll: the thrown death save, its face is not kept in the state. */
export function factsOf(cmd: Command | undefined, scene: string, old: Campaign, next: Campaign, outcome?: CombatEvent, roll?: CombatRoll): Facts {
  const side = (campaign: Campaign): Side => ({ campaign, tokens: campaign.scenes.find(s => s.id === scene)?.tokens ?? [] });
  const before = side(old), after = side(next);
  const named = (ids: readonly string[]) => {
    const on = ids.flatMap(id => [after, before].flatMap(({ tokens }) => tokens.find(t => t.id === id) ?? []).slice(0, 1)).map(({ id, name }) => ({ id, name }));
    return on.length ? on : undefined;
  };
  switch (cmd?.type) {
    case 'health': return healthFacts(cmd, before, after, roll);
    case 'effect': return effectFacts(cmd, before, named);
    case 'hero': return { about: sheetAct(cmd, old, next) };
    case 'battle': return { about: outcome?.label, on: named(cmd.pick.targets ?? []) };
    case 'without': return { about: named(cmd.ids)?.map(({ name }) => name).join(', ') };
    default: return {};
  }
}
