import { canJoin } from '@garizs/dnd-core/engine/hero';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { putWorld, tableWorld } from './battle-world.ts';
import { armorOf, maximumOf } from './battle-flags.ts';
import { currentScene, type Campaign } from './locations.ts';
import { speedAfterExhaustion } from '@garizs/dnd-core/character';
import { isDeepStrictEqual } from 'node:util';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import type { Health } from '@vtt/shared/table/health.ts';
import { keepsIssued } from '@garizs/dnd-core/weapons';
import { heroProfile, type HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Command, Token } from '@vtt/shared/table/protocol.ts';
import { baseHealth } from '@vtt/shared/table/reconcile.ts';
import type { Binding } from './fields.ts';
import type { Ctx } from './modules.ts';
import { baseOf, setHealth, takeBuild } from './rest.ts';
import { keepsBlade, packSource, splitSource, validSource } from './saved-hero.ts';
import { acceptAttunement, numbered, trimTurn } from './session-results.ts';
import type { Reason } from './stage.ts';

/* The whole hero from the phone, in a fight as well. The sheet has seen the present numbers, see base, so what it has
 * spent and bought counts. What acts on the hero, the experience and the turn stay with the table. */

export type HeroCommand = Extract<Command, { type: 'hero' }>;

/** PHB RU p. 15. A level above the present one comes only from the GM. Only a file brings its own, see hero-file.ts. */
export const mayReach = ({ profile, grow = 0 }: Binding, level: number) => level <= Math.max(profile.level, grow);

/** The copy without the texts and the books that go another way, of a hero of this level. */
export function validCopy(character: string, profile: HeroProfile) {
  const { characterId, level } = profile;
  if (!canJoin(profile) || !validSource(character, characterId) || splitSource(character).books !== undefined) return false;
  const { classes } = JSON.parse(character) as { classes: ({ level?: unknown } | null)[] };
  return classes.reduce((sum, row) => sum + Number(row?.level), 0) === level;
}

/** PHB RU p. 15: a new level adds to the maximum and heals nobody. At zero, here or in the sheet, the numbers of the
 * table stay, and p. 198: temporary hit points are apart from the maximum. temp: the player has named them himself. */
function healthAfter(token: Token, known: HeroProfile, incoming: HeroProfile, temp = token.health!.temp, base = known.hp.max, most = (n: number) => n): Health {
  const { hp } = incoming;
  const was = token.health!;
  // The table may have lowered the maximum, and the sheet does not know why.
  const own = baseHealth(incoming).max, max = own === base ? was.max : most(own);
  return { current: Math.min(max, hp.current && was.current ? hp.current : was.current), max, temp };
}

const shownSpells = 6;
/** The numbers of the hero as the GM reads them on his screen: the armour class with everything that acts on him. */
export const seenOf = (token: Token, profile: HeroProfile, campaign?: Campaign) => ({
  ...token.health!, ac: campaign ? armorOf(campaign, currentScene(campaign), token.id, profile.ac) : profile.ac,
});
type Seen = ReturnType<typeof seenOf>;
/** What has changed, in words for the GM. */
export function changesOf(before: HeroProfile, after: HeroProfile, was: Seen, now: Seen): string[] {
  const lines: string[] = [];
  const row = (what: string, from: number, to: number) => { if (from !== to) lines.push(`${what} ${from} → ${to}`); };
  row('уровень', before.level, after.level);
  row('максимум хитов', was.max, now.max);
  if (was.max === now.max) row('хиты', was.current, now.current);
  row('КД', was.ac, now.ac);
  // One spell may come from several sources.
  const known = new Map(before.spells.map(s => [s.id, s.name ?? s.id])), next = new Map(after.spells.map(s => [s.id, s.name ?? s.id]));
  const spells = [...[...next].filter(([id]) => !known.has(id)).map(([, name]) => '+ ' + name),
    ...[...known].filter(([id]) => !next.has(id)).map(([, name]) => '− ' + name)];
  const more = spells.length - shownSpells;
  if (spells.length) lines.push('заклинания: ' + spells.slice(0, shownSpells).join(', ') + (more > 0 ? ` и ещё ${more}` : ''));
  return lines;
}

/** A refusal has changed nothing. */
export function acceptHero(ctx: Ctx, token: Token, binding: Binding, cmd: HeroCommand): Reason | undefined {
  const { campaign, scene, notes, image, books } = ctx;
  const { profile: known, saved } = binding, { profile: sent, character } = cmd;
  if (!isDeepStrictEqual(cmd.base, baseOf(binding.revision, token))) return 'stale';
  if (scene.waiting) return 'answer';
  // Without the things the hero would lose them.
  if (sent.characterId !== known.characterId || !sent.inventory || !sent.money || sent.xp === undefined) return 'invalid';
  if (!keepsIssued(known.inventory, sent.inventory) || !acceptAttunement(campaign, token, sent.inventory)) return 'invalid';
  if (character === undefined ? saved : !validCopy(character, sent)) return 'invalid';
  if (!keepsBlade(binding, sent, character)) return 'invalid';
  if (cmd.books && !books(cmd.books)) return 'invalid';
  if (!canJoin(sent)) return 'level';
  if (!mayReach(binding, sent.level)) return 'level';
  // Удержание и расход боевого умения записывает только принятая команда движка.
  if (cmd.hold || cmd.act && 'card' in cmd.act && scene.initiative) return 'access';

  const health = healthAfter(token, known, sent, cmd.temp, scene.engine?.actors[token.id]?.maxHp,
    n => maximumOf(campaign, scene, token.id, n)), was = seenOf(token, known, campaign);
  const { deathSaves: _saves, inspiration: _inspiration, ...own } = numbered(sent, known);
  const next: HeroProfile = {
    ...own, xp: known.xp ?? sent.xp, concentration: null, ...(known.deathSaves && { deathSaves: known.deathSaves }),
    hp: { ...health, max: sent.hp.max, current: Math.min(health.current, sent.hp.max) },
  };
  // PHB RU p. 291. The table counts exhaustion, and the speed goes down once.
  const tired = scene.engine?.actors[token.id]?.exhaustion ?? known.travel?.conditions?.exhaustion ?? 0;
  if ((sent.travel?.conditions?.exhaustion ?? 0) !== tired) {
    const { conditions, ...travel } = sent.travel ?? { walk: sent.speed, conditions: undefined };
    next.travel = { ...travel, conditions: { ...conditions, exhaustion: tired || undefined } };
    next.speed = speedAfterExhaustion(travel.walk, tired);
  }
  const profile = heroProfile.safeParse(next);
  if (!profile.success) return 'invalid';
  if (cmd.pay) {
    const { costs, revision, initiativeRevision } = cmd.pay;
    if (!scene.initiative || revision !== actionsOf(token).revision) return 'stale';
    if (scene.revision !== initiativeRevision) return 'stale';
    const world = tableWorld(campaign, scene), initial = world.state;
    for (const what of costs) {
      const result = resolve(world, { type: 'manual', actor: token.id, change: { op: 'pay', what } });
      if (result.kind !== 'done') return 'access';
      world.state = applyChanges(world.state, result.changes);
    }
    putWorld(campaign, scene, initial, world.state);
  }
  takeBuild(campaign, scene, token, profile.data);
  setHealth(campaign, scene, token, health);
  token.name = sent.name;
  if (cmd.portrait !== undefined) token.portrait = image(cmd.portrait);
  if (character !== undefined) {
    const { books: kept, short: _short, ...rest } = saved ?? { exportedAt: Date.now() };
    const hash = cmd.books === undefined ? kept : cmd.books;
    binding.saved = { ...rest, character: packSource(character), ...(hash && { books: hash }), ...(cmd.short && { short: true }) };
  }
  trimTurn(campaign, token.id);
  binding.n = (binding.n ?? 0) + 1;
  binding.revision++;
  const lines = [...changesOf(known, profile.data, was, { ...seenOf(token, profile.data, campaign), ...health }).map(line => `${sent.name}: ${line}`), ...cmd.lines ?? []];
  notes.push(...(lines.length ? lines : [sent.name + ': лист обновлён']));
}
