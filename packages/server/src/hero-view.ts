import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import { sheetPart } from './heroes.ts';
import type { Campaign, Scene } from './locations.ts';
import { battleFocus } from './battle-world.ts';
import { restMarks, restView } from './rest.ts';
import { artOf } from './srd/art.ts';

import { clockOf, orderFor, ownerView, publicStates, travelView } from './battle-flags.ts';

export function shownActions(scene: Scene, t: Token): Token['actions'] {
  if (!publicStates(scene, t.id)?.includes('prone')) return t.actions;
  return { ...(t.actions ?? { action:null, bonus:false, reaction:false, revision:0 }), prone:true };
}

/** Перечисляем открытые поля, чтобы случайно не отправить внутренний снимок фигуры. */
export function ownToken(scene: Scene, t: Token, visible: ReadonlySet<string>, now: number): Partial<Token> {
  const effects = ownerView(scene, t.id, visible, now);
  return {
    away: t.away, ...travelView(scene,t), actions: shownActions(scene,t), health: t.health, healthRevision: t.healthRevision,
    slots: t.slots, deathSaves: t.deathSaves, deathRoll: t.deathRoll, deathTotal: t.deathTotal, deathWait: t.deathWait,
    inspiration: t.inspiration, inspirationRevision: t.inspirationRevision, dice: t.dice, chase: t.chase, forms: t.forms,
    fearSource: effects.find(e => e.conditions.includes('frightened') && e.from)?.from,
    effectOrder: orderFor(scene, t.id, effects), effects: effects.length ? effects : undefined, states: publicStates(scene, t.id),
    sneaking: scene.engine?.actors[t.id]?.hiddenFrom?.length ? true : undefined,
  };
}

export function sheetView(campaign: Campaign, scene: Scene, hero: Token | undefined, id: string): View['sheet'] {
  const binding = campaign.sheets?.[id];
  if (!binding) return;
  return {
    build: binding.build ?? buildTag(binding.profile), level: binding.profile.level,
    characterId: binding.profile.characterId, revision: binding.revision, operation: binding.operation,
    transferId: binding.profile.transferId,
    ...(binding.profile.vessel && { vessel: binding.profile.vessel }),
    xp: binding.profile.xp, money: binding.profile.money, inventory: binding.profile.inventory,
    exhaustion: binding.profile.inventory ? scene.engine?.actors[id]?.exhaustion ?? 0 : undefined,
    pact: binding.profile.pact, resources: binding.profile.resources, ...(battleFocus(campaign, id) ?? { concentration: null, focus: null }),
    ...(binding.profile.companionHp && { companionHp: binding.profile.companionHp }),
    deathSaves: hero?.health?.current === 0 ? binding.profile.deathSaves : undefined,
    rests: hero && restMarks(campaign, hero.id), ...sheetPart(campaign, id),
  };
}

export function covered(campaign: Campaign, scene: Scene, id: string, why: { curtain?: true; fogged?: true }): View {
  const hero = scene.tokens.find(t => t.id === id);
  return {
    ...why, paused: true, self: id, sheet: sheetView(campaign, scene, hero, id), tokens: hero ? [alone(scene, hero, clockOf(campaign, scene))] : [],
    map: null, turn: null, locationId: scene.id, clock: clockOf(campaign, scene),
    ...(why.fogged && restView(campaign, scene, { role: 'play', id }, new Set([id]))),
  };
}

function alone(scene: Scene, hero: Token, now: number): Token {
  const { id, kind, name, color, portrait, defeated, figure } = hero, own = ownToken(scene, hero, new Set([id]), now);
  // What somebody else concentrates on has a number of its own, and that is a trace of its caster.
  const held = new Set(own.effects?.map(e => e.uid));
  const effects = own.effects?.map(({ concentration, ...e }) => concentration && held.has(concentration) ? { ...e, concentration } : e);
  return { ...own, effects, id, kind, name, color, portrait, defeated, figure, art: portrait ? undefined : artOf(hero), x: 0, y: 0, away: true };
}
