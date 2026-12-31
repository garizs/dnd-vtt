
/* The second level of the screen of the GM: what an act or a question has to say in whole sentences. The first level has
 * the name, the numbers and the signs, see docs/rework/interface.md, rules 1 and 10. */

/** Core speaks to anybody at the table. On his own screen the GM has the hand and «Вручную» for these words. */
export const byHand = (reason: string): string => reason.replace(/\s*(Решает мастер[^.]*|Проведите по карточке заклинания)\.\s*$/, '').trim();
