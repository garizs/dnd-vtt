import { skills } from '@garizs/dnd-core/data/skills';
import type { Ability, Skill } from '@garizs/dnd-core/mechanic';
import { formatMod } from '@garizs/dnd-core/notation';
import { msg } from './i18n.ts';
import { abilityNames } from './mechanic-row.ts';

/* The numbers of a mob the GM has set instead of the rules, by the names of Creature.own. Only the GM is ever shown which they are. */

const names: Record<string, string> = { mastery: msg('Бонус мастерства'), initiative: msg('Инициатива'), passive: msg('Пассивная Внимательность') };
/** Whether the save of this ability is such a number. name: the short word of the ability, as the card has it. */
export const ownSave = (own: Readonly<Record<string, number>>, name: string): boolean =>
  (Object.keys(abilityNames) as Ability[]).some(id => abilityNames[id] === name && own['saves.' + id] !== undefined);
/** Everything that has no place of its own on the card. listed: the card has the skills and the senses, and the marks stand there. */
export const ownWords = (own: Readonly<Record<string, number>>, listed = false): string[] => Object.entries(own).flatMap(([key, value]) => {
  const skill = !listed && key.startsWith('skills.') ? skills[key.slice(7) as Skill].name : undefined, name = skill ?? (listed && key === 'passive' ? undefined : names[key]);
  return name ? [`${name} ${key === 'passive' ? value : formatMod(value)} ✎`] : [];
});
