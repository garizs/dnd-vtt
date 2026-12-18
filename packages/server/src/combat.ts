import { randomUUID } from 'node:crypto';
import { clearPath, coveredTargets } from '@vtt/shared/table/effect-path.ts';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import { hostile } from '@vtt/shared/table/footprint.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { feetPerCell } from '@vtt/shared/table/distance.ts';
import { changeHealth, type Health, type HealthChange } from '@vtt/shared/table/health.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Command, Resolution, Token, View } from '@vtt/shared/table/protocol.ts';
import { distanceToOrigin, distanceToTarget } from '@vtt/shared/table/spell-distance.ts';
import { resolveCombat, spellRule, type CombatSource } from './combat-math.ts';
import type { Campaign, Scene } from './locations.ts';
import { canSee, type Audience } from './vision.ts';

type Binding = NonNullable<Campaign['sheets']>[string];
type Attack = Extract<Command, { type: 'act' }>;
type Cast = Extract<Command, { type: 'cast' }>;
type Resolved = CombatEvent | 'invalid' | 'access' | 'range';

// PHB 2014 p. 197 / SRD 5.1 p. 97. A natural 20 restores one HP.
// The sheet handles situational modifiers separately. This is the plain d20.
export function deathSave(previous: HeroProfile['deathSaves'], face: number) {
  if (previous?.stable || (previous?.ok ?? 0) >= 3 || (previous?.fail ?? 0) >= 3) return;
  if (face === 20) return { current: 1, saves: undefined };
  const ok = (previous?.ok ?? 0) + Number(face >= 10);
  const fail = Math.min(3, (previous?.fail ?? 0) + (face === 1 ? 2 : Number(face < 10)));
  return { current: 0, saves: ok === 3 ? { ok: 0, fail: 0, stable: true } : { ok, fail } };
}

// The manual health editor and automatic resolution have exactly one transition
// at zero HP. PHB 2014 pp. 197–198, 203 and 292, SRD 5.1 pp. 97–98.
export function applyHealth(token: Token, binding: Binding | undefined, change: HealthChange,
  health: Health | undefined, saves?: HeroProfile['deathSaves']) {
  delete token.deathRoll;
  if (binding || !health) delete token.deathSaves;
  if (token.kind === 'hero' && health) {
    const p = binding?.profile ?? token;
    if (health.current === 0) {
      delete token.raging;
      if (binding) binding.profile.concentration = null;
      if (saves) p.deathSaves = saves;
      else if (change.kind === 'damage' && token.health) {
        const atZero = token.health.current === 0;
        const overflow = change.amount - token.health.temp - token.health.current;
        const instant = (atZero ? change.amount : overflow) >= health.max;
        const old = p.deathSaves;
        const prev = atZero && old && !old.stable && old.ok < 3 ? old : { ok: 0, fail: 0 };
        const failures = !atZero ? 0 : change.critical ? 2 : 1;
        p.deathSaves = { ok: prev.ok, fail: instant ? 3 : Math.min(3, prev.fail + failures) };
      } else p.deathSaves ??= { ok: 0, fail: 0 };
    } else delete p.deathSaves;
    if (binding && (!health.current || !token.health?.current)) binding.revision++;
  }
  token.health = health;
  token.healthRevision = (token.healthRevision ?? 0) + 1;
}

// A failed resolution discards the entire transaction, including resource costs.
export function battle(campaign: Campaign, scene: Scene, actor: Token,
  cmd: Attack | Cast, source: CombatSource): Resolved {
  const intent = cmd.type === 'cast' ? cmd.resolve! : cmd.aim!;
  const label = cmd.type === 'cast' ? cmd.label
    : source.kind === 'attack' && source.attack.id === 'unarmed' ? 'Безоружный удар' : 'Атака оружием';
  const base = { id: randomUUID(), actor: actor.id, label, private: intent.private };
  const ruling = (pending: string): CombatEvent => ({ ...base, pending, results: [] });
  const seat = { role: 'play', id: actor.id } as const;
  const measure = (t: Token) => distanceToTarget(actor, t, campaign.alternating);
  let targets: Token[];
  if (cmd.type === 'act' && source.kind === 'attack') {
    const target = scene.tokens.find(t => t.id === cmd.aim!.target);
    if (!target || target === actor || !canSee(campaign, scene, seat, target)) return 'access';
    const range = source.attack.range;
    const max = range?.long ?? range?.normal ?? source.attack.reach;
    if (!max) {
      const pending = 'Проверьте досягаемость оружия и выполните бросок вручную.';
      return { ...base, results: [{ id: target.id, pending }] };
    }
    if (measure(target) > max || !clearPath(scene, actor, target)) return 'range';
    targets = [target];
  } else if (cmd.type === 'cast' && source.kind === 'spell') {
    const rule = spellRule(source.spell.id);
    if (!rule) return ruling('Мастер определяет последствия этого заклинания.');
    const max = rule.range === 'self' ? 0 : rule.range === 'touch' ? feetPerCell : rule.range;
    if (rule.area) {
      const { area } = cmd;
      if (!area || area.kind !== rule.area.kind || area.size !== rule.area.size
        || (rule.area.width != null && area.width !== rule.area.width)) return 'invalid';
      if (distanceToOrigin(actor, area.origin, campaign.alternating) > max) return 'range';
      const covered = coveredTargets(scene, actor, area, rule.range === 'self', source.spell.id === 'fireball');
      if (!covered) return 'range';
      targets = covered;
    } else {
      if (cmd.area || !cmd.targets.length) return 'invalid';
      targets = [];
      for (const id of cmd.targets) {
        const t = scene.tokens.find(t => t.id === id);
        if (!t || !canSee(campaign, scene, seat, t)) return 'access';
        if (measure(t) > max || !clearPath(scene, actor, t)) return 'range';
        targets.push(t);
      }
      if (targets.length > (rule.maxTargets ?? 1)) return source.spell.id === 'magic-missile'
        ? ruling('Распределите снаряды между целями и примените урон вручную.') : 'invalid';
      // SRD 5.1 p. 114. Both creatures must be within range of the caster
      // and within 5 feet of one another, using their actual footprints.
      if (rule.targetGap && targets.length === 2
          && distanceToTarget(targets[0]!, targets[1]!, campaign.alternating) > rule.targetGap) return 'range';
      if (source.spell.id === 'hellish-rebuke' && targets.includes(actor)) return 'invalid';
    }
  } else return 'invalid';

  return applyStrike(campaign, scene, actor, source, targets, intent, base);
}

// SRD 5.1 p. 95. Use the selected opponent's sight, never another hidden
// figure as a side channel. Additional sources remain a table choice.
function closeOpponent(campaign: Campaign, scene: Scene, actor: Token, target: Token) {
  if (!hostile(actor, target) || target.defeated || incapacitated(target.movement?.conditions)
      || distanceToTarget(actor, target, campaign.alternating) > 5) return false;
  if (target.kind === 'hero') return canSee(campaign, scene, { role: 'play', id: target.id }, actor);
  return scene.lighting?.ambient !== 'dark' && clearPath(scene, target, actor);
}

export function applyStrike(campaign: Campaign, scene: Scene, actor: Token, source: CombatSource, targets: Token[],
  intent: Resolution, base: Omit<CombatEvent, 'results'>): Resolved {
  const profile = campaign.sheets?.[actor.id]?.profile;
  const measure = (t: Token) => distanceToTarget(actor, t, campaign.alternating);
  const threatened = targets.length === 1 && closeOpponent(campaign, scene, actor, targets[0]!);
  const calculation = resolveCombat({ actor, profile, source, mode: intent.mode, threatened,
    targets: targets.map(token => ({ token, profile: campaign.sheets?.[token.id]?.profile, distance: measure(token) })),
  });
  const event: CombatEvent = { ...base, ...calculation };
  if (source.kind === 'spell' && !event.pending) {
    const rule = spellRule(source.spell.id);
    event.rider = rule?.rider;
    if (rule?.targetGap) event.targeted = true;
  }
  for (const row of event.results) {
    if (row.amount === 0 && !row.pending) row.applied = 0;
    if (!row.amount || row.pending) continue;
    const t = targets.find(target => target.id === row.id)!;
    const before = t.health!;
    const change: HealthChange = row.healing
      ? { kind: 'heal', amount: row.amount }
      : { kind: 'damage', amount: row.amount, critical: row.critical ? true : undefined };
    const health = changeHealth(before, change);
    if (!health) return 'invalid';
    row.applied = Math.abs(health.current - before.current);
    row.absorbed = before.temp - health.temp;
    applyHealth(t, campaign.sheets?.[t.id], change, health);
  }
  return event;
}

// Never reveal an invisible target through a count, gap or pending decision.
// The common dice roll of an area is independent of its target list.
export function combatFor(event: CombatEvent, seat: Audience, view: View): CombatEvent | undefined {
  if (seat.role === 'gm') return event;
  const own = seat.role === 'play' && seat.id === event.actor;
  if (view.paused || (event.private && !own)) return;
  const visible = new Set(view.tokens.map(t => t.id));
  if (!visible.has(event.actor)) return;
  const results = event.results.filter(row => visible.has(row.id)).map(row => {
    const { pending, ...result } = row;
    return pending && own ? { ...result, pending: 'Последствия определит мастер.' } : result;
  });
  if (!results.length && (!event.shared || event.targeted) && !own) return;
  return {
    id: event.id, actor: event.actor, label: event.label, shared: event.shared, targeted: event.targeted, results,
    undone: event.undone, private: event.private,
    pending: own && event.pending ? 'Последствия определит мастер.' : undefined,
  };
}
