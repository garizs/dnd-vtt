import { useState } from 'react';
import { BattleInput, type AnswerMap } from '../src/table/BattleInput.tsx';
import type { RollInput } from '@garizs/dnd-core/mechanic';
import { Button } from '@garizs/dnd-ui/Button';
import type { Hand } from '@garizs/dnd-ui/play';
import type { PlayMode } from '@garizs/dnd-ui/PlayBattle';
import { CheckRequest } from '@garizs/dnd-ui/Prompt';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import type { Bad } from '../../shared/src/table/field.ts';
import type { Prompt } from '../../shared/src/table/prompts.ts';
import type { View } from '../../shared/src/table/protocol.ts';
import type { Send } from '../src/table/connection.ts';
import { msg } from '../src/table/i18n.ts';
import type { Pictures } from '../src/table/battle-model.ts';
import { askedOf, holds } from '../src/table/prompt-words.ts';
import { OwnRoll, ownRollOf, useAnswered } from './PlayDice.tsx';
import { questionOf } from './play-events.ts';

type Asked = { id: string; kind: string; mode?: PlayMode;
  /** Whom the answers strike, by the figure, and which one is looked at. A touch of a figure picks its answer. */ foes?: { now?: string; keys: ReadonlyMap<string, string>; pick(key: string): void };
  /** The own dice have been closed, and this shows them again with everything entered. */ back?(): void;
  /** Put away: the screen is free, and a plate brings the questions back. text: what fits on it, names: all of them. */ later?: { text: string; names: string[]; open(): void } };
/** The question of the table to this hero. It takes the place of everything but the map. Silence is no answer:
 * the table waits, and nothing is spent. bad: why the own dice have not been taken. say: tells what has become of a secret roll.
 * onAnswered: the table has taken the answer. under: a window lies over the map, and a check does not take its place. onLater: a check has been put off. */
export function useQuestion(view: View, send: Send, disabled: boolean, bad?: Bad, { hand, images, map, say, onAnswered, under, onLater }: { hand?: Hand; images?: Pictures; map?: AnswerMap; say?(text: string): void; onAnswered?(prompt: Prompt): void; under?: boolean; onLater?(): void } = {}): Asked | undefined {
  const [answered, close] = useAnswered(view);
  // Whose dice the table has judged last: with several checks on the phone, bad may be about another one.
  const [tried, attempt] = useState<string>();
  // What the player has put away himself. Nothing else may keep a question from him.
  const [away, putAway] = useState<readonly string[]>([]);
  // Whose dice have been closed without an answer.
  const [closed, shut] = useState<string>();
  const [looked, look] = useState<{ id: string; key: string }>();
  const own = view.prompts ?? [];
  const prompt = askedOf(own.filter(one => !away.includes(one.id))) ?? own[0];
  if (!prompt) return;
  const { id, kind, to, label, plan, choices, quiet } = prompt, pass = choices.find(choice => choice.pass)?.id, pending = disabled || answered === id;
  const answer = (choice: string, roll?: RollInput) => {
    attempt(id);
    send({ type: 'answerPrompt', id: to, prompt: id, choice, ...(roll && { roll }) }, () => {
      close(id);
      if (quiet) say?.(msg('Мастер увидел бросок'));
      onAnswered?.(prompt);
    });
  };
  const free = !holds(prompt), later = () => { putAway(ids => [...ids, id]); onLater?.(); };
  // Here all of them have been put away. They come back together, one after another.
  if (free && (under || away.includes(id))) return { id, kind, later: { text: own.length > 1 ? msg`Броски: ${own.length}` : label, names: own.map(one => one.label), open: () => putAway([]) } };
  if (prompt.input && map && images) return { id, kind, mode: { kind: 'custom', asks: true,
    content: <BattleInput key={id} phone {...{ view, images, send, prompt, map }} disabled={pending} /> } };
  const asked = questionOf(view, prompt, images), dice = ownRollOf(view, prompt);
  if (dice) {
    const { question } = asked, art = 'art' in question ? question.art : undefined, open = closed !== id, show = (open: boolean) => shut(open ? undefined : id);
    return { id, kind, ...(!open && { back: () => show(true) }), mode: { kind: 'custom', asks: true, content: <OwnRoll key={id} {...{ view, prompt, ...dice, art, open, pending }} onShow={show} bad={!tried || tried === id ? bad : undefined}
      onAnswer={answer} onLater={free ? later : undefined}
      waiting={(title, onOpen) => <Button className="play-plate play-dice-waiting" data-part="dice-waiting" onClick={onOpen}>
        <b>{msg('Бросок ждёт')}</b><small>{title}</small></Button>} /> } };
  }
  if (prompt.asked) return { id, kind, mode: { kind: 'custom', asks: true, content: <CheckRequest key={id} name={label} bonus={plan?.groups[0]?.flat ?? 0} {...{ pending, hand }}
    onRoll={() => answer(choices.find(choice => !choice.pass)?.id ?? 'roll')} onLater={later} /> } };
  const struck = choices.filter(choice => choice.at), key = looked?.id === id ? looked.key : undefined, pick = (key: string) => look({ id, key });
  return { id, kind, ...(struck.length && { foes: { now: (choices.find(choice => choice.id === key) ?? struck[0])!.at, keys: new Map(struck.map(choice => [choice.at!, choice.id])), pick } }),
    mode: { kind: 'ask', ask: { ...asked, pending, looked: key, onLook: pick, onAnswer(key) {
    const choice = key ?? pass;
    if (choice !== undefined) answer(choice);
  } } } };
}

/** The checks that have been put away. It costs nothing to keep them: the GM sees that they are still asked. */
export function LaterCheck({ text, names, open }: NonNullable<Asked['later']>) {
  const all = names.join(', ');
  return <Button className="play-later" data-part="later" aria-label={names.length > 1 ? msg`Броски ждут: ${all}` : msg`Бросок ждёт: ${all}`} onClick={open}>
    <SystemSymbol id="system:dice-5" size={18} /><span>{text}</span></Button>;
}

/** «Нет связи» in the top row for as long as there is none. A tap tells what it means and what becomes of the last action. */
export const OfflineSign = ({ text, onTap }: { text: string; onTap(): void }) =>
  <Button className="play-later play-offline" data-part="offline" aria-label={text} onClick={onTap}>
    <Sign id="offline" size={18} /><span>{msg('Нет связи')}</span></Button>;
