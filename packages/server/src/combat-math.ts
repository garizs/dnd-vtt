import { exhaustionDisadvantage } from '@garizs/dnd-core/character';
import { combineRollMode, effectRoll } from '@garizs/dnd-core/dice';
import { applyDamageTypes, attackOutcome, combinedRoll, rollWeaponDamage, type Protection } from '@garizs/dnd-core/combat';
import { cantripCount } from '@garizs/dnd-core/spells';
import { randomInt } from 'node:crypto';
import type { CombatResolution, CombatResult, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import { parseFormula, rollDice, type RollMode } from '@vtt/shared/table/dice.ts';
import { healthLimit } from '@vtt/shared/table/health.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { spellRule } from '@vtt/shared/table/combat-spells.ts';
import {
  adjustedDamage, creatureType, manualTarget, monsterFor, monsterSave, protection, shatterDisadvantage,
} from './combat-defenses.ts';

type Spell = HeroProfile['spells'][number];
type Attack = HeroProfile['attacks'][number];
export type CombatSource = { kind: 'attack'; attack: Attack } | { kind: 'spell'; spell: Spell; level: number };
type Target = { token: Token; profile?: HeroProfile; distance: number; mode?: RollMode };
type Face = (sides: number) => number;
export type CombatInput = {
  actor: Token; profile?: HeroProfile; source: CombatSource; targets: readonly Target[];
  mode?: RollMode; threatened?: boolean; manual?: boolean; face?: Face;
};

export { spellRule };

export function manualReason(source: CombatSource): string | undefined {
  if (source.kind === 'attack') {
    const { damage, critFrom } = source.attack;
    // PHB 2014 pp. 148–149. In particular a net restrains, it does not
    // inflict the numeric fallback of an old sheet's generic weapon card.
    if (!source.attack.damageType) return 'Уточните тип урона или особый эффект оружия.';
    // SRD 5.1 pp. 25, 94. Lower critical thresholds require a special rule.
    if (critFrom < 18) return 'Проверьте особый порог критического попадания.';
    if (!/^[-−]?\d{1,4}$/.test(damage) && !parseFormula(damage)) return 'Уточните формулу урона оружия.';
    return;
  }
  const { spell, level } = source;
  const rule = spellRule(spell.id);
  if (!rule) return 'Определите эффект по описанию заклинания.';
  if (spell.manual) return 'Учтите особенности героя, изменяющие обычный эффект заклинания.';
  // SRD 5.1 pp. 100–101. Cantrips use no slot.
  if (spell.level !== rule.level || !Number.isInteger(level) || level < rule.level || level > 9
      || (!rule.level && level !== 0) || spell.economy !== rule.economy || spell.concentration || spell.ritual) {
    return 'Сверьте круг, время накладывания и условия заклинания с карточкой.';
  }
  if (!!rule.attack !== (spell.attack != null)) return 'Сверьте вид и бонус атаки заклинанием.';
  if (rule.save !== spell.save?.ability) return 'Уточните характеристику и сложность спасброска.';
  if (rule.type === 'heal' && spell.mod == null) return 'Уточните модификатор заклинательной характеристики.';
}

const signed = (n: number) => n > 0 ? '+' + n : n < 0 ? String(n) : '';

function formulaFor(source: CombatSource, profile?: HeroProfile) {
  if (source.kind === 'attack') return source.attack.damage;
  const heroLevel = profile!.level;
  const { spell, level } = source;
  const rule = spellRule(spell.id)!;
  // Cantrip thresholds in SRD 5.1 pp. 114, 124, 144, 169, 174, 176.
  // Circle of Death adds two dice per higher slot (pp. 124–125).
  const count = rule.level ? rule.dice + (level - rule.level) * (rule.dicePerSlot ?? 1)
    : cantripCount(heroLevel);
  const bonus = spell.id === 'magic-missile' ? count : rule.type === 'heal' ? spell.mod! : 0;
  return count + 'd' + rule.sides + signed(bonus);
}

// SRD 5.1 pp. 76–77. Even multiple sources of advantage are cancelled
// by a single disadvantage. A critical uses only the kept d20.
function check(bonus: number, face: Face, mode: RollMode = 'normal', advantage = false, disadvantage = false) {
  return rollDice({
    kind: 'digital', formula: '1d20' + signed(bonus),
    mode: combineRollMode(mode, advantage, disadvantage),
  }, face)!;
}

function attackRoll(input: CombatInput, target: Target, result: CombatResult, face: Face) {
  const { actor, source } = input;
  const { token, distance } = target;
  const ac = token.kind === 'hero' ? target.profile?.ac : token.stats?.ac;
  if (ac == null) return 'Уточните КД цели.';
  const weapon = source.kind === 'attack' ? source.attack : undefined;
  const spell = source.kind === 'spell' ? source.spell : undefined;
  const range = weapon?.range;
  const ranged = spell ? spellRule(spell.id)!.attack === 'ranged' : !!range && distance > (weapon?.reach ?? 0);
  // SRD 5.1 pp. 95, 358–359. The caller determines if a seeing,
  // non-incapacitated hostile creature threatens a ranged attack.
  const near = distance <= 5;
  const c = token.movement?.conditions, a = actor.movement?.conditions;
  const prone = !!(token.actions?.prone || c?.unconscious);
  const advantage = incapacitated(c) || !!c?.restrained || (prone && near);
  const disadvantage = !!(actor.actions?.prone || a?.restrained || exhaustionDisadvantage('attack', a?.exhaustion)
    || (prone && !near) || (ranged && (input.threatened || (range && distance > range.normal))));
  const bonus = source.kind === 'attack' ? source.attack.toHit : source.spell.attack!;
  const roll = result.attack = check(bonus, face, input.mode, advantage, disadvantage);
  // SRD 5.1 pp. 25, 94. The Champion thresholds apply only to weapons.
  Object.assign(result, attackOutcome(roll.natural!, roll.total, ac, weapon?.critFrom,
    near && !!(c?.unconscious || c?.paralyzed)));
}

function saveRoll(spell: Spell, target: Target, result: CombatResult, face: Face) {
  const { token, profile } = target;
  const c = token.movement?.conditions;
  const { ability, dc } = spell.save!;
  // SRD 5.1 pp. 358–359. Automatic failure needs no roll or modifier.
  if ((ability === 'str' || ability === 'dex') && incapacitated(c)) {
    result.saved = false;
    return;
  }
  const monster = monsterFor(token);
  const bonus = token.kind === 'hero' ? profile?.saves[ability] : monsterSave(monster, ability);
  if (bonus == null) return 'Уточните модификатор спасброска цели.';
  const material = spell.id === 'shatter' && shatterDisadvantage(token, monster);
  if (material === undefined) return 'Уточните, из неорганического ли материала состоит цель «Дребезгов».';
  // SRD 5.1 pp. 305, 341, 344. Magic resistance, duergar resilience, sunlight.
  const text = monster?.text ?? '';
  if (/^Sunlight Weakness\./m.test(text) && !target.mode) return 'Проверьте, находится ли цель на солнечном свету.';
  const advantage = /^(Magic Resistance|Duergar Resilience|Limited Magic Immunity)\./m.test(text);
  const disadvantage = material || (ability === 'dex' && !!c?.restrained) || exhaustionDisadvantage('save', c?.exhaustion);
  const roll = result.save = check(bonus, face, target.mode, advantage, disadvantage);
  // SRD 5.1 pp. 76, 83. No natural 1/20 exception on ordinary saves.
  result.saved = roll.total >= dc;
}

function targetResult(input: CombatInput, target: Target, formula: string, face: Face, shared?: CombatRoll): CombatResult {
  const { source } = input;
  const { token, profile } = target;
  const monster = monsterFor(token);
  const text = monster?.text ?? '';
  const result: CombatResult = { id: token.id };
  const pending = (reason: string) => ({ ...result, pending: reason });
  const spell = source.kind === 'spell' ? source.spell : undefined;
  const rule = spell && spellRule(spell.id);
  const weapon = source.kind === 'attack' ? source.attack : undefined;
  const type = rule?.type ?? weapon?.damageType;
  const hp = token.health;
  if (!hp?.max) return pending('Уточните текущие и максимальные хиты цели.');
  const question = manualTarget(token, monster);
  if (question) return pending(question);
  // SRD 5.1 pp. 341, 350. Do not decide an opt-in or reflection roll here.
  if (source.kind === 'spell' && source.level <= 6 && /^Limited Magic Immunity\./m.test(text)) {
    return pending('Уточните, согласна ли цель принять эффект заклинания.');
  }
  if ((spell?.id === 'magic-missile' || rule?.area?.kind === 'line' || rule?.attack === 'ranged')
      && /^Reflective Carapace\./m.test(text)) return pending('Проверьте отражение заклинания панцирем.');
  // SRD 5.1 pp. 98, 161. A single aggregated loss must not silently
  // decide how many death save failures the simultaneous darts cause.
  if (spell?.id === 'magic-missile' && !hp.current && profile) {
    return pending('Определите последствия каждого снаряда для героя с нулём хитов.');
  }

  if (rule?.type === 'heal') {
    // SRD 5.1 pp. 97–98, 132–133, 153.
    const kind = creatureType(token);
    if (!kind) return pending('Уточните тип существа перед лечением.');
    if (kind === 'undead' || kind === 'construct' || (!hp.current && profile?.deathSaves?.fail === 3)) {
      return { ...result, healing: { kind: 'fixed', total: 0 }, amount: 0 };
    }
    if (!hp.current && !profile) return pending('Уточните, жива ли цель с нулём хитов.');
    const healing = effectRoll(formula, face)!;
    return { ...result, healing, amount: Math.max(0, healing.total) };
  }
  if (weapon || rule?.attack) {
    const problem = attackRoll(input, target, result, face);
    if (problem) return pending(problem);
    if (!result.hit) return { ...result, amount: 0 };
    // SRD 5.1 p. 8. The build excludes the temporary bonus. It does not
    // specify whether this melee attack uses Strength or heavy armor.
    if (weapon && input.actor.raging && (!weapon.range || target.distance <= (weapon.reach ?? 0))) {
      return pending('Уточните, использовалась ли Сила для атаки, и проверьте тип доспеха. Примените урон с учётом ярости вручную.');
    }
  }
  if (rule?.save) {
    const problem = saveRoll(spell!, target, result, face);
    if (problem) return pending(problem);
  }

  if (!type) return pending('Уточните тип урона.');
  // SRD 5.1 pp. 264, 268, 315–317, 345. Resolve every exception before
  // rolling anything. A manual ruling applies to the entire hit.
  if (/^Damage Transfer\./m.test(text)) return pending('Проверьте распределение урона между существами.');
  const defenses = new Map<string, Protection>();
  for (const part of new Set([type, ...(weapon?.extraDamage ?? []).map(p => p.type)])) {
    if ((part === 'fire' && /^Fire Absorption\./m.test(text))
        || (part === 'lightning' && /^Lightning Absorption\./m.test(text))
        || (part === 'acid' && /^Acid Absorption\./m.test(text))) return pending('Проверьте лечение от поглощения урона.');
    const flags = protection(token, profile, { type: part, spell: !!spell, magical: weapon?.magical });
    if (typeof flags === 'string') return pending(flags);
    defenses.set(part, flags);
  }
  const flags = defenses.get(type)!;
  // SRD 5.1 pp. 280–303, 396. An optional legendary resistance stays
  // with the GM. Evasion applies only to Dex saves for half damage.
  if (result.saved === false && !flags.immune && /^Legendary Resistance /m.test(text)) {
    return pending('Решите, тратит ли цель легендарное сопротивление.');
  }
  const evasion = rule?.half && rule.save === 'dex' && /^Evasion\./m.test(text);
  if (result.saved && (!rule?.half || evasion)) return { ...result, amount: 0 };
  const exceeds = 'Рассчитайте урон вручную. Бросок превышает лимит костей.';
  let amount: number;
  let radiant = type === 'radiant';
  if (weapon) {
    const parts = rollWeaponDamage({ damage: formula, damageType: type, extraDamage: weapon.extraDamage }, face, result.critical);
    if (!parts) return pending(exceeds);
    result.damage = combinedRoll(parts);
    if (parts.length > 1) result.damageParts = parts;
    const damage = applyDamageTypes(parts, defenses);
    amount = damage.total;
    radiant = damage.amounts.some(p => p.type === 'radiant' && p.amount > 0);
  } else {
    const roll = shared ?? effectRoll(formula, face, result.critical);
    if (!roll) return pending(exceeds);
    if (!shared) result.damage = roll;
    amount = adjustedDamage(result.saved || evasion ? Math.floor(roll.total / 2) : roll.total, flags);
  }
  if (amount > healthLimit) return pending('Проверьте урон, превышающий предел счётчика хитов.');
  if (hp.current && amount >= hp.current + hp.temp) {
    // SRD 5.1 pp. 327, 356–357, 368, 373. No recharge or optional state
    // is stored. The result retains the original dice for adjudication.
    if (!result.critical && !radiant && /^Undead Fortitude\./m.test(text)) {
      return pending('Проверьте спасбросок стойкости нежити перед падением до нуля хитов.');
    }
    if (/^Relentless /m.test(text)) return pending('Проверьте возможность остаться с одним хитом.');
  }
  return { ...result, amount };
}

/** Private calculation on one authoritative snapshot. The caller checks
 * ownership, costs, geometry and range, applies HP and filters each view.
 * Visibility plays no role in deciding saves or damage inside the area. */
export function resolveCombat(input: CombatInput): CombatResolution {
  const { source, targets, profile, face = sides => randomInt(1, sides + 1) } = input;
  const pending = input.manual ? 'Примените результат вручную с учётом бросков и особых правил.' : manualReason(source);
  if (pending) return { pending, results: [] };
  if (source.kind === 'spell' && !profile) return { pending: 'Уточните параметры заклинателя.', results: [] };
  const rule = source.kind === 'spell' ? spellRule(source.spell.id)! : undefined;
  if (!rule?.area && (!targets.length || targets.length > (rule?.maxTargets ?? 1))) {
    return { pending: source.kind === 'spell' && source.spell.id === 'magic-missile'
      ? 'Распределите снаряды между выбранными целями.' : 'Уточните одну цель применения.', results: [] };
  }
  const formula = formulaFor(source, profile);
  // SRD 5.1 p. 96. Roll exactly once for the entire area, even if no
  // creature is visible. No extra result, die or tick encodes a hidden count.
  // Acid Splash damages two nearby creatures simultaneously (pp. 96, 114).
  // Mass Healing Word heals chosen targets, with a separate roll per recipient.
  // Use the same representation for one or two creatures. A bystander
  // seeing only one must not infer the second from the shape of the event.
  const shared = rule?.area || rule?.targetGap ? effectRoll(formula, face)! : undefined;
  const results = targets.map(target => targetResult(input, target, formula, face, shared));
  return shared ? { shared, results } : { results };
}
