import type { RollPlan } from '@garizs/dnd-core/mechanic';
import type { Price } from '@garizs/dnd-ui/model';
import type { Choice, Prompt } from '../../../shared/src/table/prompts.ts';
import { msg } from './i18n.ts';

export const saves = { str: msg('Спасбросок Силы'), dex: msg('Спасбросок Ловкости'), con: msg('Спасбросок Телосложения'),
  int: msg('Спасбросок Интеллекта'), wis: msg('Спасбросок Мудрости'), cha: msg('Спасбросок Харизмы') };

/** What is thrown together with the d20 of the plan: «Благословение» adds a d4. */
export const besides = ({ mode, groups }: RollPlan) => groups[0]?.dice.slice(mode === 'normal' ? 1 : 2) ?? [];

/** Whether the table waits for the answer. A check the GM has asked for and the intention of a mob stop nobody: the server lets the fight go on. */
export const holds = ({ kind, asked }: Prompt): boolean => !asked && kind !== 'mood';

/** What this question is for the screen: a hit that can still be answered, a blow at whoever leaves, a prepared act. */
export function momentOf({ kind, focus, strike, choices }: Prompt): string {
  if (focus) return 'concentration';
  if (kind !== 'reaction') return kind;
  if (strike) return 'response';
  const has = (id: string) => choices.some(choice => choice.id === id);
  return has('strike') ? 'chase' : has('release') ? 'ready' : kind;
}

/** Which question of the table this player sees. The fight waits for every other one, so it goes before a check, whenever it has come. */
export const askedOf = (prompts: readonly Prompt[] | undefined): Prompt | undefined => {
  const own = prompts ?? [];
  return own.find(holds) ?? own[0];
};

/** Saying no. A blow at whoever leaves is let go, everything else is left without an answer. */
export const refusal = (prompt: Prompt) => ['chase', 'ready'].includes(momentOf(prompt)) ? msg('Пропустить') : msg('Не отвечать');

/** A number goes right after the name, words behind a dot: «Фокусировка +2», «Вспышка · помеха». */
export function namedChoice({ at, label }: Choice, tokens: readonly { id: string; name: string }[]) {
  const name = at && tokens.find(t => t.id === at)?.name;
  return name && label && name !== label && !label.startsWith(name + ' · ') ? name + ' · ' + label : label;
}
export function spoken(choice: Choice, tokens: readonly { id: string; name: string }[], fallback: string) {
  const label = namedChoice({ ...choice, label: choice.label ?? fallback }, tokens), { does } = choice;
  return label && does ? label + (/^[+−\d]/.test(does) ? ' ' : ' · ') + does : label!;
}

/** What an answer takes: the reaction, a slot, a resource. pact: the level of the slot of the pact, when the reader knows it. */
export function priceOf({ reaction, slot, pay }: Choice, pact?: number): Price | undefined {
  const prices: Price[] = [
    ...(reaction ? [{ kind: 'reaction' as const, text: '' }] : []),
    ...(slot === undefined ? [] : slot !== 'pact' ? [{ kind: 'slot' as const, level: slot, source: 'ordinary' as const }]
      : pact === undefined ? [{ kind: 'label' as const, text: msg('ячейка договора') }] : [{ kind: 'slot' as const, level: pact, source: 'pact' as const }]),
    ...(pay ? [{ kind: 'resource' as const, art: 'resource:' + pay.id, ...pay }] : []),
  ];
  return prices.length > 1 ? { kind: 'all', prices } : prices[0];
}

/** Удар вслед: кто уходит. */
export const leaving = (by?: string) => by ? msg`${by} уходит` : msg('Враг уходит');
/** Чем на это можно ответить. */
export const answerWith = (kind: string, label: string) => kind === 'chase' ? msg`Ударить вслед: ${label}?` : msg`Ответить: ${label}?`;

/** What the table asks about, and who causes it when that matters. */
export function title(prompt: Prompt, by?: string) {
  const { label } = prompt, kind = momentOf(prompt);
  if (kind === 'concentration') return msg('Концентрация · ') + label;
  if (kind === 'knockout') return msg`${label} падает`;
  if (kind === 'chase') return named(label, leaving(by));
  return named(label, by);
}
/** An arrow already says whose doing it is: «Гончая → Гавен · 14». */
export const named = (label: string, by?: string) => [by, label].filter(Boolean).join(label.startsWith('→') ? ' ' : ' · ');
