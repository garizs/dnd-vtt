import type { RollInput, RollPlan } from '@garizs/dnd-core/mechanic';
import * as rules from '@garizs/dnd-core/plan';
import { Button, IconButton } from '@garizs/dnd-ui/Button';
import { DiceEntry, DiceModeChoice } from '@garizs/dnd-ui/DiceEntry';
import { TableButton } from '@garizs/dnd-ui/Offline';
import { Screen } from '@garizs/dnd-ui/Screen';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import type { Hand, PastRoll } from '@garizs/dnd-ui/play';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Bad } from '../../shared/src/table/field.ts';
import type { Prompt } from '../../shared/src/table/prompts.ts';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import type { Send } from '../src/table/connection.ts';
import { combatFeed } from '../src/table/DisplayFeed.ts';
import { heroOf } from '../src/table/hero-walk.ts';
import { msg } from '../src/table/i18n.ts';
import { saves, title as titleOf } from '../src/table/prompt-words.ts';
import { ru } from '../src/table/ru.ts';
import { pastOf } from './play-events.ts';
import './play-dice.css';

/* The player's own dice. The table makes the plan of every roll and checks the answer, here it is only asked for. */

type OwnMode = 'hand' | 'self';
/** How this hero throws, when it is not the table that does. */
export const ownMode = (hero?: Token): OwnMode | undefined => hero?.dice === 'table' ? undefined : hero?.dice;

const minus = (n: number) => String(n).replace('-', '−');
/** Why the table has not taken the dice: «От 10 до 29», «Что на к20?». */
export function badText({ min, max, faces }: Bad): string {
  if (faces) return msg('Что на к20?');
  return min === undefined || max === undefined ? ru.roll : msg`От ${minus(min)} до ${minus(max)}`;
}

/** For the window another object is another roll, and every view of the table brings a new one. */
export function useSamePlan(plan: RollPlan, title = plan.label): RollPlan {
  const kept = useRef<{ text: string; plan: RollPlan }>(undefined), next = { ...plan, label: title }, text = JSON.stringify(next);
  if (kept.current?.text !== text) kept.current = { text, plan: next };
  return kept.current.plan;
}

/** The dice to be taken, over the map. Closed, it stays mounted and remembers what has been entered. */
export function PlayDice({ plan, mode, title, art, open, pending, bad, past, onRoll, onTable, onClose }: {
  plan: RollPlan; mode: OwnMode; /** What has happened: «Маг · Дребезги». Without it the plan names itself. */ title?: string; art?: string;
  open: boolean; pending: boolean; bad?: Bad | null; /** What has just been rolled, see usePast. */ past?: PastRoll; onRoll(input: RollInput): void; onTable(): void; onClose(): void;
}) {
  // The words of the table lie under this window: a long wait has to be explained here.
  const [silent, wait] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => wait(true), 2500);
    return () => { clearTimeout(timer); wait(false); };
  }, [pending]);
  const error = silent ? msg('Стол не отвечает. Введённое не пропадёт') : bad && badText(bad);
  return <DiceEntry {...{ mode, rules, art, open, pending, past, onTable, onClose, error }} plan={useSamePlan(plan, title)} onSubmit={onRoll} />;
}

/** So long the plate and the signs of a roll are read on the map. What is older has been seen there. */
const reading = 4000;
/** What the window of a question has come over: the last roll of this hero or against him. It stays in sight for as long
 * as the window does, and what comes meanwhile takes its place. */
function usePast(view: View): PastRoll | undefined {
  const [opened] = useState(Date.now), { events, received } = combatFeed(view);
  for (const event of events.toReversed()) {
    if ((received.get(event.id) ?? 0) < opened - reading) continue;
    const past = pastOf(view, event);
    if (past) return past;
  }
}

/** The own attacks answered on this page. The table does not tell that a blow has hit: it asks for the damage. */
const attacks = new Set<string>();
const blowOf = ({ event, target }: Prompt) => [event, target].join('/');
/** What the window is about. The damage of a blow is asked for only after a hit. */
export function headOf(view: View, prompt: Prompt): string {
  if (prompt.asked) return msg`ГМ просит · ${prompt.label}`;
  const { kind, ability } = prompt, by = view.tokens.find(token => token.id === prompt.by && token.id !== view.self), told = titleOf(prompt, by?.name);
  // «Ядовитый газ» alone does not say what is thrown. The master's own request may already do.
  const save = kind === 'save' && ability && saves[ability], text = save && !told.includes(save) ? told + ' · ' + save : told;
  return prompt.plan?.kind === 'damage' && attacks.has(blowOf(prompt)) ? msg`Попал · ${text}` : text;
}

/** A question of the table answered with own dice. Put away, it waits as a plate: nothing is answered and nothing is spent.
 * waiting draws the plate, it calls back to see the dice again. */
export function OwnRoll({ view, prompt, plan, mode, art, open, onShow, pending, bad, onAnswer, onLater, waiting }: {
  view: View; prompt: Prompt; plan: RollPlan; mode: OwnMode; art?: string; pending: boolean; bad?: Bad;
  /** Kept by the host: the dice are called back from the window of a study too. */
  open: boolean; onShow(open: boolean): void;
  /** Without a roll the table throws. */
  onAnswer(choice: string, roll?: RollInput): void; /** The host keeps what has been put away. */ onLater?(): void; waiting(title: string, onOpen: () => void): ReactNode;
}) {
  const title = headOf(view, prompt), past = usePast(view);
  function answer(roll?: RollInput) {
    if (pending) return;
    if (plan.kind === 'attack') attacks.add(blowOf(prompt));
    onAnswer(prompt.choices.find(choice => !choice.pass)?.id ?? 'roll', roll);
  }
  return <>
    {!open && waiting(title, () => onShow(true))}
    <PlayDice {...{ plan, mode, title, art, open, pending, bad, past }} onRoll={answer} onTable={() => answer()} onClose={onLater ?? (() => onShow(false))} />
  </>;
}

const chases = [['auto', msg('Бью сам')], ['ask', msg('Спросить')]] as const;
/** Who throws the dice of the hero. It stands on the map and in the window of the d20 of the sheet, where it stays with the map closed. */
export function DiceHabit({ me, send, disabled }: { me: Token; send: Send; disabled: boolean }) {
  return <DiceModeChoice mode={me.dice ?? 'table'} onChange={dice => { if (!disabled) send({ type: 'habit', id: me.id, dice }); }} />;
}
/** Who throws the dice of the hero, and whether a blow at whoever leaves waits for a word. What the table does
 * without a choice comes with the hero: it depends on what is ready to be cast. */
export function PlayHabits({ me, send, disabled }: { me: Token; send: Send; disabled: boolean }) {
  const { chase = 'auto' } = me;
  function keep(habit: Pick<Token, 'chase'>) { if (!disabled) send({ type: 'habit', id: me.id, ...habit }); }
  return <div className="play-habits" data-part="habits">
    <h3>{msg('Кубики')}</h3>
    <DiceHabit {...{ me, send, disabled }} />
    <h3>{msg('Удар вслед')}</h3>
    <div className="play-habits-row" role="group" aria-label={msg('Удар вслед')}>{chases.map(([way, name]) =>
      <TableButton key={way} data-part="chase" data-id={way} pressed={chase === way} onClick={() => { if (chase !== way) keep({ chase: way }); }}>{name}</TableButton>)}</div>
  </div>;
}

/** The same for a hero without a card of the sheet. */
export function HabitsScreen({ open, onClose, hand, onHand, ...props }: { open: boolean; hand: Hand; onHand(): void; me: Token; send: Send; disabled: boolean; onClose(): void }) {
  const title = msg('Кубики и удар вслед');
  return <Screen open={open} label={title} className="play-habits-screen" onClose={onClose}>
    <header><h2>{title}</h2><IconButton className="ghost" label={msg('Закрыть')} onClick={onClose}><SystemSymbol id="system:x" size={22} /></IconButton></header>
    <PlayHabits {...props} />
    <Button className="play-habits-hand" pressed={hand === 'left'} onClick={onHand}>{msg('Под левую руку')}</Button>
  </Screen>;
}

/** The question whose answer the table has confirmed. The answer comes a moment before the question leaves the view.
 * The GM may take the answer back, and the same question comes again: then it has to be answered anew. */
export function useAnswered({ prompts }: View) {
  const [answered, close] = useState<string>();
  if (answered && !prompts?.some(one => one.id === answered)) close(undefined);
  return [answered, close] as const;
}
/** The mode of this player for a question that is thrown for. undefined: the usual button. */
export const ownRollOf = (view: View, { plan }: Prompt) => {
  const mode = ownMode(heroOf(view));
  return plan && mode && { plan, mode };
};
