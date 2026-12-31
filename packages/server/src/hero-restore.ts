import { canJoin } from '@garizs/dnd-core/engine/hero';
import type { State } from '@garizs/dnd-core/engine/world';
import { restoreCompanions } from './companion-health.ts';
import { reflectExhaustion } from './hero-exhaustion.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import type { Binding } from './fields.ts';
import { dress, spentBy } from './hero-back.ts';
import { currentScene, syncParty, type Campaign } from './locations.ts';
import { renewToken } from './revert.ts';
import { stands } from './entry.ts';
import { numbered, refreshActor, syncMaximum } from './session-results.ts';
import type { Reason } from './stage.ts';

/** One hero as a save has kept him, the rest of the table stays. The caller sees to it that his picture and his books are
 * there. In a fight only the sheet returns: hit points, effects, what is spent, the place and the turn are the present ones.
 * Out of a fight they are as in the save, and so is the place while the same map is shown and the cell is free. The key of
 * the phone, the nickname and the texts of the player never change.
 * scene: the shown one of that save, clock: its time, see clockOf. A refusal has changed something: throw the draft away. */
export function restoreHero(campaign: Campaign, id: string, old: { binding: Binding; token: Token; scene?: string; engine?: State; clock?: number }): Reason | undefined {
  const scene = currentScene(campaign), binding = campaign.sheets?.[id], token = scene.tokens.find(t => t.id === id);
  if (!binding || !token?.health) return 'stale';
  if (campaign.scenes.some(s => s.waiting)) return 'answer';
  if (!canJoin(old.binding.profile)) return 'level';
  const { profile: known, saved } = binding, was = structuredClone({ binding: old.binding, token: old.token });
  if (was.binding.profile.characterId !== known.characterId || !was.token.health || (saved && !was.binding.saved)) return 'invalid';
  const fight = !!(scene.initiative || scene.initiativeCall), profile = numbered(was.binding.profile, known);
  const died = scene.engine?.actors[id]?.dead, used = fight ? spentBy(known, token) : spentBy(profile, was.token);
  if (fight) {
    for (const key of ['deathSaves', 'effectLabels', 'companionHp'] as const) {
      if (known[key] === undefined) delete profile[key];
      else Object.assign(profile, { [key]: known[key] });
    }
  } else {
    const { x, y, away } = was.token;
    token.health = was.token.health;
    if (was.token.inspiration) token.inspiration = true;
    else delete token.inspiration;
    delete token.raging;
    if (old.scene === scene.id && !away && !token.away && stands(scene, token, { x, y })) Object.assign(token, { x, y });
  }
  token.name = was.token.name;
  token.portrait = was.token.portrait;
  const emblem = was.token.figure?.emblem;
  if (emblem !== token.figure?.emblem) token.figure = { size: 'medium', side: 'party', facing: 0, ...token.figure, emblem };
  const { grow } = binding, marks = new Set(campaign.rests?.map(r => r.id)), rested = was.binding.rested?.filter(mark => marks.has(mark.id));
  // The texts are the present ones, so the file they have come from is too: by another one the phone throws away what it has not sent.
  const copy = was.binding.saved && { ...was.binding.saved, nickname: saved?.nickname, ...(saved && { exportedAt: saved.exportedAt }) };
  dress(campaign, scene, id, profile, used, copy, was.binding.n);
  if (!fight) restoreCompanions(campaign, id, scene, true);
  binding.revision = Math.max(binding.revision, was.binding.revision + 1);
  // One level at a time: a leave reaches no further than the next one.
  if (grow !== profile.level + 1) delete binding.grow;
  if (rested?.length) binding.rested = rested;
  else delete binding.rested;
  if (fight) refreshActor(campaign, scene, id);
  else {
    const hp = token.health.current;
    refreshActor(campaign, scene, id, true);
    const state = scene.engine, prior = old.engine, before = prior?.actors[was.token.id];
    if (state && prior && before) {
      const restored = state.actors[id]!;
      restored.stock = structuredClone(before.stock);
      restored.diceLeft = before.diceLeft;
      restored.exhaustion = before.exhaustion;
      reflectExhaustion(binding, restored.exhaustion ?? 0);
      restored.dead = before.dead;
      const occupied = new Set(state.active.map(e => e.key));
      for (const e of prior.active) {
        if (e.bearer !== was.token.id || e.kind === 'zone' || e.kind === 'being' || occupied.has(e.key)) continue;
        const source = e.source === was.token.id ? id : e.source;
        if (!Object.hasOwn(state.actors, source)) continue;
        if (source !== id && e.focus && state.actors[source]?.focus !== e.focus) continue;
        if (source === id && e.focus === before.focus && before.focus) restored.focus = e.focus;
        const kept = structuredClone(e);
        kept.bearer = id;
        kept.source = source;
        kept.created = state.clock.turn;
        for (const limit of kept.expiry) {
          if (limit.owner === was.token.id) limit.owner = id;
          if (limit.fromTurn !== undefined) limit.fromTurn = state.clock.turn + Math.max(0, limit.fromTurn - prior.clock.turn);
        }
        state.active.push(kept);
      }
      // Пересчитываем уже с наложениями из точки, включая дополнительный запас Подмоги.
      token.health.current = hp;
      restored.hp = hp;
      syncMaximum(campaign, scene, token);
    }
  }
  const gone = scene.engine?.actors[id]?.dead;
  if (gone) token.defeated = true;
  else if (died) delete token.defeated;
  // Whatever the phone has sent about the former numbers comes too late.
  renewToken(token, scene);
  if (!syncParty(campaign, scene)) return 'full';
}
