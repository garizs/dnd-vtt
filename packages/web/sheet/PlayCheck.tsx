import { skills as known } from '@garizs/dnd-core/data/skills';
import type { Skill } from '@garizs/dnd-core/mechanic';
import type { SkillView } from '@garizs/dnd-ui/play';
import { SkillGrid } from '@garizs/dnd-ui/Moments';
import type { TableCombatProps } from '@garizs/sheet-host';

/** Every skill of the hero with the bonus the sheet has counted. */
export const skillsOf = ({ skills }: Pick<TableCombatProps['sheet'], 'skills'>): SkillView[] => Object.entries(known).flatMap(([id, { name }]) => {
  const own = skills[id];
  return own ? [{ id, name, bonus: own.calc.value, ...((own.prof === 'prof' || own.prof === 'expert') && { proficient: true }) }] : [];
});

/** The player's own idea between the fights: what to throw for. */
export function PlayCheck({ skills, onPick, onClose }: { skills: readonly SkillView[]; onPick(id: Skill): void; onClose(): void }) {
  return <SkillGrid skills={skills} onPick={id => onPick(id as Skill)} onClose={onClose} />;
}
