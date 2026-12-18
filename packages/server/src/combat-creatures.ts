import { randomUUID } from 'node:crypto';
import { actionsOf, applyAction } from '@vtt/shared/table/actions.ts';
import { clearPath } from '@vtt/shared/table/effect-path.ts';
import type { Command, Token, View } from '@vtt/shared/table/protocol.ts';
import { distanceToTarget } from '@vtt/shared/table/spell-distance.ts';
import { applyStrike } from './combat.ts';
import { monsterFor } from './combat-defenses.ts';
import type { Campaign, Scene } from './locations.ts';
import { russianCards } from './srd/localized.ts';
import { legacyRussianAttackNames } from './srd/russian.ts';

// SRD 5.1 pp. 94–96, 256–257. The printed attack's page is m.page.
// A saved copy holds editable hit, reach and damage. Link by original
// name and index before supplying the missing damage type and bow range.
// Never infer new mechanics from GM or translated prose.
function weapons(token: Token) {
  const m = monsterFor(token);
  if (!m) return;
  const lines = m.text.split('\n').filter(line => line.includes('Attack:'));
  if (lines.length !== m.attacks.length) return;
  return token.stats!.creature!.attacks.map((attack, index) => {
    const line = lines[index], original = m.attacks[index];
    if (!line || !original || !attack.damage || !line.startsWith(original.name + '. ')
        || ![original.name, russianCards[m.id]?.attacks[index], legacyRussianAttackNames[m.id]?.[index]]
          .includes(attack.name)) return null;
    const kind = /\. (Melee or Ranged|Ranged|Melee) Weapon Attack:/.exec(line)?.[1];
    // Compound, conditional and alternative damage, special targeting and
    // spell attacks remain manual. A post-hit rider is a separate GM step.
    // SRD 5.1 p. 307 (drow). A comma before a poison save ends a single
    // damage roll just like a period. Do not accept arbitrary comma clauses.
    const hit = /one (?:target|creature)\. Hit: \d+(?: \([^)]+\))? ([a-z]+) damage(?:\.|,(?= and the target must succeed on a DC \d+ Constitution saving throw or be poisoned\b))(.*)$/.exec(line);
    if (!hit || !kind) return null;
    const distance = /range (\d+)(?:\/(\d+))? ft/.exec(line);
    if ((kind !== 'Melee' && !distance) || (kind !== 'Ranged' && attack.reach == null)) return null;
    const range = distance ? { normal: Number(distance[1]), long: distance[2] ? Number(distance[2]) : undefined } : undefined;
    const reach = kind === 'Ranged' ? undefined : attack.reach;
    const rider = m.id === 'drow' && original.name === 'Hand Crossbow'
      ? 'При попадании отдельно проверьте яд. Спасбросок Телосложения Сл 13. При провале цель отравлена на 1 час, при итоге 8 или ниже также без сознания. Цель проснётся от урона или если другое существо действием её растормошит.'
      : hit[2]?.trim() ? 'После попадания проверьте дополнительный эффект в описании атаки.' : undefined;
    return { range, reach, rider, damageType: hit[1]!, magical: /^Magic Weapons\./m.test(m.text) };
  });
}

export function activeWeapons(token: Token): View['activeWeapons'] {
  return weapons(token)?.map(row => row && ({ range: row.range, rider: row.rider }));
}

export function creatureAttack(campaign: Campaign, scene: Scene, actor: Token,
  cmd: Extract<Command, { type: 'creatureAttack' }>) {
  if (actor.kind !== 'mob' || actor.hidden || scene.turn !== actor.id || !scene.initiative) return 'access';
  const target = scene.tokens.find(t => t.id === cmd.target);
  if (!target || target === actor) return 'access';
  if (scene.revision !== cmd.initiativeRevision || actionsOf(actor).revision !== cmd.revision
      || (target.healthRevision ?? 0) !== cmd.healthRevision) return 'stale';
  const weapon = weapons(actor)?.[cmd.attack];
  const attack = actor.stats?.creature?.attacks[cmd.attack];
  if (!weapon || !attack || !target.health ||
      (target.kind === 'hero' ? campaign.sheets?.[target.id]?.profile.ac : target.stats?.ac) == null) return 'invalid';
  const { range, rider, ...traits } = weapon;
  const max = range?.long ?? range?.normal ?? traits.reach!;
  if (distanceToTarget(actor, target, campaign.alternating) > max || !clearPath(scene, actor, target)) return 'range';
  const reason = applyAction(actor, scene.turn, false, { kind: 'action' });
  if (reason) return reason;
  return applyStrike(campaign, scene, actor, { kind: 'attack', attack: {
    ...traits, range, id: String(cmd.attack), toHit: attack.hit, damage: attack.damage, critFrom: 20, offHand: false,
  } }, [target], cmd, { id: randomUUID(), actor: actor.id, label: 'Атака оружием', private: cmd.private, rider });
}
