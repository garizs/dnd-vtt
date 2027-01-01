import { Button, IconButton } from '@garizs/dnd-ui/Button';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { RollOutcome } from '@garizs/dnd-ui/Outcomes';
import { prefersReducedMotion } from '@garizs/dnd-ui/RolledDice';
import { OverWindows } from '@garizs/dnd-ui/Sheet';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { useEffect, useState } from 'react';
import type { Bad } from '../../shared/src/table/field.ts';
import type { OwnAnswer, Prompt } from '../../shared/src/table/prompts.ts';
import type { View } from '../../shared/src/table/protocol.ts';
import { testId } from '../../shared/src/table/test-ids.ts';
import type { Send } from '../src/table/connection.ts';
import { msg } from '../src/table/i18n.ts';
import { askedOf, holds, title } from '../src/table/prompt-words.ts';
import { Choices, Stake } from '../src/table/Prompts.tsx';
import { uiLabels } from '../src/table/ui-labels.ts';
import { OwnRoll, ownRollOf, useAnswered } from './PlayDice.tsx';
import { answerView, flightOf } from './play-events.ts';
import './sheet-question.css';

/** The question of the table over whatever is open. It is short, takes nothing away, and a touch leads to the question. */
export function QuestionSign({ view, prompt, onTap }: { view: View; prompt: Prompt; onTap(): void }) {
  const holding = holds(prompt), checks = view.prompts!.filter(one => one.to === view.self && !holds(one)).length;
  const name = title(prompt, view.tokens.find(t => t.id === prompt.by && t.id !== view.self)?.name);
  return <OverWindows className="sheet-question" data-look="sign">
    <UiRoot labels={uiLabels} surface="play" style={{ display: 'contents' }}>
      <Button className="play-later" data-part="question-sign" data-holds={holding || undefined} aria-label={(holding ? msg('Вопрос стола: ') : msg('Бросок ждёт: ')) + name} onClick={onTap}>
        <SystemSymbol id="system:dice-5" size={18} /><span>{holding ? msg('Вопрос стола') : checks > 1 ? msg`Броски: ${checks}` : prompt.label}</span></Button>
    </UiRoot>
  </OverWindows>;
}

/** What has come of an answer given without the map. choice: what has been chosen, when it has a name. */
type Told = ReturnType<typeof answerView> & { title: string; at: number; choice?: string; quiet?: true };
/** How long it stays after the dice have stopped. A touch takes it away at once. */
const toldLife = 4000;
/** The second tap of an impatient finger belongs to the button that was here a moment ago. */
const echo = 600;
const flies = ({ roll }: Told) => !!roll?.faces?.length && !roll.physical && !prefersReducedMotion();

/** The answer in the place of the question. On the map the plate and the signs over the figures tell the same.
 * landed is kept by the host: when a window opens or closes, this moves and must not throw the dice once more. */
function ToldAnswer({ told, landed, land, onClose }: { told: Told; landed: boolean; land(): void; onClose(): void }) {
  const { title, at, choice, quiet, roll, word } = told;
  return <OverWindows className="sheet-question" data-look="card">
    <UiRoot labels={uiLabels} style={{ display: 'contents' }}>
      <section className="player-prompt" aria-label={title} data-part="told-answer" onClick={() => { if (Date.now() - at > echo) onClose(); }}>
        <header><h2>{title}</h2><IconButton label={msg('Закрыть')} onClick={event => { event.stopPropagation(); onClose(); }}><SystemSymbol id="system:x" size={24} /></IconButton></header>
        {roll ? <RollOutcome roll={roll} animate={!landed} landed={landed} land={land} />
          : <p role="status">{word && <strong>{word}</strong>}<span>{quiet ? msg('Мастер увидел бросок') : choice ?? (word ? '' : msg('Ответ принят'))}</span></p>}
      </section>
    </UiRoot>
  </OverWindows>;
}

/** The question of the table to this hero while he is in the sheet. With a map it is answered there, where the dice
 * are seen, and the sheet has only the sign of it. While the map is closed it is answered in its place: what holds the table
 * opens by itself, a check by its sign. No event of the fight comes then, so what has come of the answer is told in the same place.
 * onMap: the screen of the map is on, and asks itself. */
export function SheetQuestion({ view, send, disabled, bad, map, onMap, onCall }: {
  view: View; send: Send; disabled: boolean; /** Why the own dice have not been taken. */ bad?: Bad; map: boolean; onMap: boolean; onCall(prompt: Prompt): void;
}) {
  const [answered, close] = useAnswered(view), [turned, turn] = useState<{ id: string; open: boolean }>();
  const [told, tell] = useState<Told>(), [landed, land] = useState(false), screen = map && onMap;
  useEffect(() => {
    if (!told) return;
    const timer = window.setTimeout(() => tell(undefined), (flies(told) ? flightOf(told) : 0) + toldLife);
    return () => window.clearTimeout(timer);
  }, [told]);
  // The map has the screen again and tells everything itself.
  useEffect(() => { if (screen) tell(undefined); }, [screen]);
  function learn(prompt: Prompt, choice: string, rolled: OwnAnswer | undefined) {
    const name = title(prompt), label = prompt.choices.find(one => one.id === choice)?.label;
    const next: Told = { title: name, at: Date.now(), ...(label && { choice: label }), ...(prompt.quiet ? { quiet: true } : rolled && answerView(view, name, rolled)) };
    tell(next);
    land(!flies(next));
  }
  if (screen) return null;
  // What comes next waits until this has been read.
  if (told) return <ToldAnswer {...{ told, landed }} land={() => land(true)} onClose={() => tell(undefined)} />;
  const prompt = askedOf(view.prompts);
  if (!prompt) return null;
  const { id } = prompt, own = ownRollOf(view, prompt), open = turned?.id === id ? turned.open : holds(prompt), show = (open: boolean) => turn({ id, open });
  const sign = <QuestionSign {...{ view, prompt }} onTap={() => map ? onCall(prompt) : show(true)} />;
  if (map) return sign;
  if (own) return <UiRoot labels={uiLabels} style={{ display: 'contents' }}>
    <OwnRoll key={id} {...{ view, prompt, ...own, bad, open }} onShow={show} pending={disabled || answered === id}
      onAnswer={(choice, roll) => send({ type: 'answerPrompt', id: prompt.to, prompt: id, choice, ...(roll && { roll }) }, (_, reply) => { close(id); learn(prompt, choice, reply?.rolled); })} waiting={() => sign} />
  </UiRoot>;
  if (!open) return sign;
  return <OverWindows className="sheet-question" data-look="card">
    <UiRoot labels={uiLabels} style={{ display: 'contents' }}>
      <section className="player-prompt" role="alertdialog" aria-label={msg('Вопрос стола')} key={id} data-testid={testId('prompt')} data-kind={prompt.kind}>
        <header><h2>{title(prompt, view.tokens.find(t => t.id === prompt.by && t.id !== view.self)?.name)}</h2>
          <IconButton label={msg('Свернуть')} onClick={() => show(false)}><SystemSymbol id="system:chevron-down" size={24} /></IconButton></header>
        <Stake prompt={prompt} />
        <Choices {...{ view, prompt, disabled }} send={(cmd, done, fail) => send(cmd, (one, reply) => {
          done?.(one, reply);
          if (cmd.type === 'answerPrompt') learn(prompt, cmd.choice, reply?.rolled);
        }, fail)} />
      </section>
    </UiRoot>
  </OverWindows>;
}
