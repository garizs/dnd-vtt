import type { RollInput } from '@garizs/dnd-core/mechanic';
import type { FactList } from '@garizs/dnd-ui/model';
import type { Decision } from '@garizs/dnd-ui/table/GmPanels';
import type { Choice, Prompt } from '@vtt/shared/table/prompts.ts';
import { type Command, type View } from '@vtt/shared/table/protocol.ts';
import { faceOf, type Pictures } from '../table/battle-model.ts';
import { refArt } from '../table/battle.ts';
import { msg } from '../table/i18n.ts';
import { leaving, momentOf, named, priceOf, refusal, spoken } from '../table/prompt-words.ts';
import { dice } from '../table/Prompts.tsx';

/* Everything the fight waits for, in one queue. The server has decided what can be answered,
 * here only stands how it looks and which commands a press sends. */

export type DecisionAnswer = { commands: Command[] };
/** Changes nothing on the table: the GM takes the targets into the quick edits. */
export const pickTargets = 'pick';
/** Sends nothing by itself either: the GM opens the window for the dice that have been thrown by hand. */
export const enterDice = 'enter';

/** The same answer paid by slots of different levels is one button. The level is chosen beside it, as for a spell. */
export const slotPick = 'slot:';
/** Which slot the GM has chosen: by the question and the first of the equal answers. */
export type PickedSlots = Readonly<Record<string, string>>;
type Answers = { key: string; now: Choice; all: Choice[] };
function answersOf({ id, choices }: Prompt, picked: PickedSlots): Answers[] {
  const kinds = new Map<string, Choice[]>();
  for (const choice of choices.filter(c => !c.pass)) {
    const { label, at, reaction, pay, slot } = choice, kind = slot === undefined ? choice.id : JSON.stringify([label, at, reaction, pay?.id, pay?.n]);
    kinds.set(kind, [...kinds.get(kind) ?? [], choice]);
  }
  return [...kinds.values()].map(all => {
    const key = id + ':' + all[0]!.id;
    return { key, all, now: all.find(c => c.id === picked[key]) ?? all[0]! };
  });
}

const abilities = { str: msg('СИЛ'), dex: msg('ЛОВ'), con: msg('ТЕЛ'), int: msg('ИНТ'), wis: msg('МДР'), cha: msg('ХАР') };
export const abilityNames: Readonly<Record<string, string>> = { str: msg('Сила'), dex: msg('Ловкость'), con: msg('Телосложение'),
  int: msg('Интеллект'), wis: msg('Мудрость'), cha: msg('Харизма') };

// ── A question of the table ──

/** How the owner of the creature enters the dice of this question. undefined: there are none, or the table throws them. */
export function ownDice({ tokens, mobDice }: Pick<View, 'tokens' | 'mobDice'>, { to, plan, choices }: Prompt): 'hand' | 'self' | undefined {
  const token = tokens.find(t => t.id === to), mode = token?.kind === 'hero' ? token.dice : mobDice;
  return plan && mode && mode !== 'table' && choices.some(({ id }) => id === 'roll') ? mode : undefined;
}
/** Without the dice the table throws. */
export const rollAnswer = (prompt: Prompt, roll?: RollInput): Command =>
  ({ type: 'answerPrompt', id: prompt.to, prompt: prompt.id, choice: 'roll', ...(roll && { roll }) });

/** What has happened stands in the label, and the answers say what they give. */
const telling = (prompt: Prompt) => momentOf(prompt) !== 'chase' && prompt.choices.some(choice => choice.does);

function questionTitle(prompt: Prompt, by?: string) {
  const { label, ability, dc, strike, choices, plan } = prompt, kind = momentOf(prompt);
  if (strike) {
    const better = Math.max(strike.armor, ...choices.map(c => c.armor ?? 0)), total = strike.critical ? msg('Крит') : strike.total;
    return total + ' ▸ ' + strike.armor + (better > strike.armor ? ' → ' + better : '');
  }
  if (telling(prompt)) return named(label, by);
  if (kind === 'ready') return msg`Подготовлено · ${label}`;
  if (kind === 'chase') return msg`Удар вслед · ${label}`;
  if (kind === 'knockout') return msg`${label} падает`;
  const what = kind === 'concentration' ? msg('Концентрация') : ability && plan?.kind !== 'check' && msg`Спасбросок ${abilities[ability]}`;
  // Healing and a die of something else come with the same plan of plain dice.
  if (kind === 'damage') return msg`Урон · ${label}`;
  return (what || label) + (dc === undefined ? '' : msg`, Сл ${dc}`);
}

/** What the title does not say, in a few words. Who has caused it is a face, and what is secret is the crossed eye. */
function questionNote(prompt: Prompt, by?: string) {
  const { label, strike, choices, secret, plan } = prompt, kind = momentOf(prompt);
  if (kind === 'chase') return by && leaving(by);
  if (telling(prompt)) return;
  const helps = strike && !strike.critical && choices.some(c => (c.armor ?? 0) > (strike.total ?? 0));
  return [kind !== 'knockout' && plan?.kind !== 'check' && !questionTitle(prompt).includes(label) && label,
    strike && (helps ? msg('Спасёт') : !(secret && choices.some(c => !c.pass && c.armor === undefined)) && msg('Всё равно попадёт'))].filter(Boolean).join(' · ');
}
/** The crossed eye: whom the table does not tell. */
function questionSecret({ secret, quiet }: Prompt): Decision['hidden'] {
  if (secret) return { hint: msg('Видите только вы') };
  return quiet ? { hint: msg('Игрок итога не узнает'), word: msg('итог') } : undefined;
}

function question(view: View, images: Pictures, prompt: Prompt, picked: PickedSlots): Decision[] {
  const token = view.tokens.find(t => t.id === prompt.to), by = view.tokens.find(t => t.id === prompt.by), target = view.tokens.find(t => t.id === prompt.target);
  if (!token) return [];
  const { id, at, plan } = prompt, art = refArt(prompt.art), note = questionNote(prompt, by?.name), answers = answersOf(prompt, picked);
  const led = view.gmHeroes?.includes(token.id), hero = token.kind === 'hero' && !led, own = ownDice(view, prompt);
  const byTable = hero ? msg('Бросить за игрока') : own ? msg('Кинет стол') : msg('Бросить'), chase = momentOf(prompt) === 'chase';
  const cause = by && !chase && !telling(prompt) && by.id !== token.id ? faceOf(by, images) : undefined;
  const hidden = questionSecret(prompt);
  const facts: FactList = [!!plan && { kind: 'note', text: dice(prompt) },
    ...(answers.length === 1 ? answers[0]!.now.signs ?? [] : []).map(sign => ({ kind: 'sign' as const, sign })),
    hero && !view.online?.includes(token.id) && { kind: 'warning', text: msg('Нет связи') }];
  return [{
    id, who: faceOf(token, images), title: questionTitle(prompt, by?.name), ...(art && { art }), targets: target ? [faceOf(target, images)] : [], facts, since: at, ...(note && { note }),
    ...(cause && { by: cause }), ...(hidden && { hidden }),
    choices: [...(own ? [{ id: enterDice, name: msg('Ввести'), tone: 'yes' as const }] : []), ...answers.flatMap(({ all, now }) => [
      ...(all.length > 1 ? all.map(one => ({ id: slotPick + one.id, name: '', ...(one === now && { tone: 'yes' as const }), price: priceOf({ id: one.id, slot: one.slot }) })) : []),
      // What the title already names is not named again as the price.
      { id: now.id, ...(answers.length === 1 && !own && { tone: 'yes' as const }), name: spoken(now, view.tokens, byTable),
        price: priceOf(now.pay && now.pay.name === prompt.label ? { ...now, pay: undefined } : now) },
    ]), ...prompt.choices.filter(c => c.pass).map(choice => ({ id: choice.id, tone: 'no' as const, name: choice.label ?? refusal(prompt), price: priceOf(choice) }))],
  }];
}

/** since is zero when nobody has written down the moment: the screen counts from when it saw the decision. */
export function decisionsOf(view: View, images: Pictures, picked: PickedSlots = {}): { items: Decision[]; answer(item: string, choice: string): DecisionAnswer | null; /** The pressed level of a slot sends nothing. */ pick(item: string, choice: string): PickedSlots | null } {
  const prompts = (view.prompts ?? []).filter(({ kind }) => kind !== 'mood'), items = prompts.flatMap(prompt => question(view, images, prompt, picked));
  return {
    items,
    answer(item, choice) {
      const prompt = prompts.find(({ id }) => id === item);
      return prompt?.choices.some(({ id }) => id === choice) ? { commands: [{ type: 'answerPrompt', id: prompt.to, prompt: item, choice }] } : null;
    },
    pick(item, choice) {
      const prompt = choice.startsWith(slotPick) && prompts.find(({ id }) => id === item), id = choice.slice(slotPick.length);
      const chosen = prompt && answersOf(prompt, picked).find(({ all }) => all.some(one => one.id === id));
      return chosen ? { ...picked, [chosen.key]: id } : null;
    },
  };
}
