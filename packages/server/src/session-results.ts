import { speedAfterExhaustion } from '@garizs/dnd-core/character';
import { isDeepStrictEqual } from 'node:util';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { balance, heroProfile, type HeroProfile } from '@vtt/shared/table/profile.ts';
import { maxHeroes, type Command, type SessionResult, type Token } from '@vtt/shared/table/protocol.ts';
import { buildTag, profileMovement, sameBuild, updateBuild } from '@vtt/shared/table/reconcile.ts';
import { currentScene, syncParty, type Campaign } from './locations.ts';

/** A completed file stays readable by the authenticated owner until the GM
 * reopens the room. A character ID or an exported file is never a login. */
export function resultFor(campaign: Campaign, id: string) {
  if (campaign.sheets?.[id]?.continued) return;
  const profile = campaign.sheets?.[id]?.profile;
  return profile?.transferId ? campaign.sessionResults?.find(result =>
    result.transferId === profile.transferId && result.characterId === profile.characterId) : undefined;
}

export function activeTransfers(campaign: Campaign) {
  return Object.keys(campaign.sheets ?? {}).filter(id => {
    const { profile, closed } = campaign.sheets![id]!;
    return (profile.transferId || profile.inventory) && !closed && !resultFor(campaign, id);
  });
}

export function usedTransfer(campaign: Campaign, key: string) {
  return campaign.sessionResults?.some(item => item.transferId === key)
    || campaign.retiredTransfers?.includes(key);
}

// Review both IDs again at approval. Another guest can have been admitted
// since this ticket was issued.
export function checkTransfer(campaign: Campaign, profile: HeroProfile) {
  const key = profile.transferId;
  if (key && usedTransfer(campaign, key)) return 'stale';
  for (const [id, binding] of Object.entries(campaign.sheets ?? {})) {
    const active = binding.profile.transferId;
    if (!active) continue;
    if (binding.profile.characterId === profile.characterId) {
      if (!key || (key !== active && !resultFor(campaign, id))) return 'differentBuild';
    } else if (key === active) return 'duplicateHero';
  }
}

// The table, not the imported profile, owns current HP, inspiration, and
// ordinary slots. Convert remaining slots to spent slots once (SRD 5.1,
// pp. 100–101). Never include location, turn, spells, rolls, or owner keys.
function snapshot(token: Token, profile: HeroProfile): SessionResult {
  const slotsUsed = profile.slots.max.map(() => 0);
  for (const row of token.slots!.levels) slotsUsed[row.level - 1] = row.max - row.current;
  const flags = ['grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified'] as const;
  const conditions: SessionResult['conditions'] = flags.filter(flag => token.movement?.conditions?.[flag]);
  if (token.actions?.prone) conditions.push('prone');
  const { current, max, temp } = token.health!;
  return {
    kind: 'dnd-result', version: 1, characterId: profile.characterId,
    transferId: profile.transferId!, name: profile.name,
    hp: { current, max, temp }, inspiration: !!token.inspiration,
    inventory: structuredClone(profile.inventory!), money: { ...profile.money! }, xp: profile.xp!,
    exhaustion: token.movement?.conditions?.exhaustion ?? 0,
    deathSaves: !current && profile.deathSaves ? { ...profile.deathSaves } : undefined,
    slotsUsed, pactUsed: profile.pact?.used ?? 0,
    resources: profile.resources.map(({ id, used }) => ({ id, used })),
    conditions, concentration: profile.concentration && { ...profile.concentration },
  };
}

export function finishSession(draft: Campaign) {
  const ids = activeTransfers(draft);
  if (!ids.length) return 'stale';
  const scene = currentScene(draft);
  const results: SessionResult[] = [];
  for (const id of ids) {
    const hero = scene.tokens.find(t => t.kind === 'hero' && t.id === id);
    if (!hero?.health || !hero.slots) return 'invalid';
    const binding = draft.sheets![id]!;
    if (binding.profile.transferId) {
      results.push(snapshot(hero, binding.profile));
      delete binding.continued;
    }
    else binding.closed = true; // Local-only characters download a full save from the device.
  }
  // Keep the last file for each hero, including absent players. If a removed
  // hero's old file would exceed the party cap, retire only its receipt ID.
  const bound = new Set(Object.values(draft.sheets!).map(s => s.profile.characterId));
  const old = draft.sessionResults ?? [];
  for (const result of [...old].sort((a, b) => Number(bound.has(b.characterId)) - Number(bound.has(a.characterId)))) {
    // Returning without a new export retains the personal sheet's merge base.
    // Replace that receipt in place, never retire a currently active ID.
    if (results.some(item => item.transferId === result.transferId)) continue;
    if (results.length < maxHeroes && !results.some(item => item.characterId === result.characterId)) results.push(result);
    else (draft.retiredTransfers ??= []).push(result.transferId);
  }
  if (results.length) draft.sessionResults = results;
  draft.open = false;
  return undefined;
}

/** Shared initialisation for a fresh player and a new evening outside combat. */
export function bindSheet(draft: Campaign, id: string, imported: HeroProfile) {
  const profile = structuredClone(imported);
  draft.sheets ??= {};
  if (!profile.hp.current) {
    profile.deathSaves ??= { ok: 0, fail: 0 };
    profile.concentration = null;
  } else delete profile.deathSaves;
  delete profile.inspiration;
  if (incapacitated(profile.travel?.conditions)) profile.concentration = null;
  const previous = draft.sheets[id];
  draft.sheets[id] = { profile, revision: previous ? previous.revision + 1 : 0, build: buildTag(profile) };
  return {
    health: { ...profile.hp }, movement: profileMovement(profile),
    inspiration: imported.inspiration || undefined,
    slots: { revision: 0, levels: profile.slots.max.flatMap((max, i) =>
      max ? [{ level: i + 1, max, current: max - profile.slots.used[i]! }] : []) },
  };
}

export function suspendedCombat(campaign: Campaign, id: string) {
  return campaign.scenes.some(scene => scene.initiative || scene.initiativeCall || scene.pendingMove
    || scene.casts?.some(c => c.id === id));
}

// For the portable sheet, mirror the table-owned condition into its build
// comparison. Speed is halved once, never once per reconnect (PHB 2014 p. 291).
export function reflectExhaustion(binding: NonNullable<Campaign['sheets']>[string], amount = 0) {
  const { profile } = binding;
  if (!profile.inventory || (profile.travel?.conditions?.exhaustion ?? 0) === amount) return;
  const travel = profile.travel ??= { walk: profile.speed };
  travel.conditions = { ...travel.conditions, exhaustion: amount || undefined };
  profile.speed = speedAfterExhaustion(travel.walk, amount);
  binding.build = buildTag(profile);
  binding.revision++;
}

/** All changes share one optimistic revision, including awards issued by a GM
 * while the player edits the pack. A stale tab cannot refund a payment. */
export function changePossessions(
  draft: Campaign, token: Token, cmd: Extract<Command, { type: 'reward' | 'inventory' }>,
) {
  const binding = draft.sheets?.[token.id];
  if (!binding || binding.closed || resultFor(draft, token.id)) return 'access';
  const { profile } = binding;
  if (!profile.money || !profile.inventory || profile.xp === undefined) return 'access';
  if (cmd.revision !== binding.revision) return 'stale';
  if (cmd.type === 'reward') {
    if ((!cmd.xp && !cmd.gp) || !balance.safeParse(profile.xp + cmd.xp).success
        || !balance.safeParse(profile.money.gp + cmd.gp).success) return 'range';
    profile.money.gp += cmd.gp;
    profile.xp += cmd.xp;
  } else {
    const incoming = cmd.profile;
    if (incoming && (incoming.transferId !== profile.transferId || incoming.characterId !== profile.characterId
        || incoming.level !== profile.level || incoming.name !== profile.name)) return 'access';
    if (incoming && (!isDeepStrictEqual(incoming.inventory, cmd.inventory)
        || !isDeepStrictEqual(incoming.money, cmd.money))) return 'invalid';
    if (incoming && !sameBuild(profile, incoming)) {
      if (suspendedCombat(draft, token.id)) return 'spendingConflict';
      if (cmd.healthRevision !== (token.healthRevision ?? 0) || cmd.slotRevision !== token.slots?.revision) return 'stale';
      const updated = updateBuild(profile, token, incoming);
      if (!updated) return 'spendingConflict';
      Object.assign(token, updated.token);
      binding.profile = updated.profile;
      binding.build = buildTag(updated.profile);
    } else if (!incoming) {
      // The sheet needs to recalculate attacks, armour, etc. when a worn
      // item changes. An ordinary backpack or money edit needs no build.
      const worn = (item: typeof cmd.inventory[number]) => item.equipped || item.attuned;
      if (!isDeepStrictEqual(cmd.inventory.filter(worn), profile.inventory.filter(worn))) return 'differentBuild';
    }
    binding.profile.inventory = cmd.inventory;
    binding.profile.money = cmd.money;
    binding.profile.xp = profile.xp;
  }
  if (!heroProfile.safeParse(binding.profile).success) return 'invalid';
  binding.revision++;
}

// A new receipt after an explicit GM decision. Never reset the action budget,
// position or counters of a suspended encounter by re-importing a prior file.
export function resumeEvening(draft: Campaign, id: string, imported: HeroProfile) {
  if (!imported.transferId || (!draft.sheets?.[id]?.closed && !resultFor(draft, id))) return 'stale';
  const binding = draft.sheets![id]!;
  if (suspendedCombat(draft, id)) {
    if (!sameBuild(binding.profile, imported)) return 'differentBuild';
    binding.profile.transferId = imported.transferId;
    delete binding.closed;
    binding.revision++;
    delete binding.operation;
    return;
  }
  const scene = currentScene(draft);
  const token = scene.tokens.find(t => t.id === id);
  if (!token) return 'stale';
  const values = bindSheet(draft, id, imported);
  values.slots.revision = (token.slots?.revision ?? 0) + 1;
  Object.assign(token, values, {
    name: imported.name, healthRevision: (token.healthRevision ?? 0) + 1,
    inspirationRevision: (token.inspirationRevision ?? 0) + 1,
  });
  if (!syncParty(draft, scene)) return 'full';
}
