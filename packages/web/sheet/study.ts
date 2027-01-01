import { no } from '@garizs/dnd-core/refusals';
import { skills } from '@garizs/dnd-core/data/skills';
import type { FactList } from '@garizs/dnd-ui/model';
import type { StudyView, StudyWay } from '@garizs/dnd-ui/play';
import { forbidden } from '@garizs/dnd-core/influence';
import { effectsOf } from '../../shared/src/table/effects.ts';
import type { StudyAct } from '../../shared/src/table/field.ts';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import { faceOf, fateOf, marksOf, studyWhole, type Pictures } from '../src/table/battle-model.ts';
import { msg } from '../src/table/i18n.ts';
import { waitText } from '../src/table/links.ts';
import { mechanicRow } from '../src/table/mechanic-row.ts';
import { uiLabels } from '../src/table/ui-labels.ts';

/* What the group knows about an enemy, in the words of the study window. The server sends only what is open,
 * and nothing is worked out here: a part that has not come stays under its lock. */

const wounds = { whole: msg('Невредим'), hurt: msg('Ранен'), bad: msg('Тяжело ранен'), barely: msg('Едва стоит'), down: msg('Повержен') };
const symbols = { lore: 'system:book', perception: 'system:eye', insight: 'system:mood-search' } as const;

export function lineOf(act: StudyAct, index: number, face?: string) {
  const { art, effects, facts, status, then, held } = mechanicRow(act, face), mark = status ?? then?.status;
  const detail: FactList = [...facts, then?.facts, mark && { kind: 'note', text: mark.name }, held];
  return { key: act.id + ':' + index, title: act.name, art, effects, detail };
}

/** The states everybody sees, and then what the GM has opened by the eye: exhaustion, a load, own words. */
function conditionsOf(token: Token) {
  const marks = marksOf(token), words = token.enemy?.conditions?.split(' · ').filter(word => !marks.some(({ title }) => title === word));
  return words?.length ? [...marks, { art: '', title: words.join(' · ') }] : marks;
}

/** undefined: the table has told nothing about this figure. */
export function studyOf(view: View, token: Token, images: Pictures): { study: StudyView; ways: StudyWay[] } | undefined {
  const whole = studyWhole(view, token.id);
  if (!whole) return;
  const { ways, wound, kind, mood, ac, hp, speed, none, defence, guard, stats, acts, traits } = whole, { image, art } = faceOf(token, images);
  return {
    study: {
      name: token.name, color: token.color, art, image, kind, mood, ac, hp, speed, none, defence, guard, stats, traits,
      wound: wound && wounds[wound], conditions: conditionsOf(token), acts: acts?.map((act, i) => lineOf(act, i, art)),
    },
    ways: ways.map(({ key, skill, bonus }) => ({ key, name: skills[skill].name, symbol: symbols[key], bonus })),
  };
}

/** The dice of a study have been asked for and not thrown yet. */
export const rollWaits = msg('Бросок ждёт');
/** One reason for all the ways, or null. Looking is always allowed. spent: the action of this turn is gone. */
export function studyBlocked(view: View, me: Token, spent: boolean): string | null {
  const fate = fateOf(me), fighting = !!view.initiative;
  if (fate !== 'alive') return uiLabels.figure[fate];
  if (view.prompts?.some(one => one.to === me.id && one.kind === 'study')) return rollWaits;
  if (view.muster) return msg('Бой ещё не начался');
  if (fighting && view.turn !== me.id) return msg(no.turn);
  if (view.pendingMove?.id === me.id) return msg('Ждём мастера');
  // PHB RU pp. 290–292: a state that takes the actions away.
  const why = forbidden(effectsOf(me), me.id, 'action');
  return why ? why.label : waitText(view) ?? (fighting && spent ? msg(no.action) : null);
}
