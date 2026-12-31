import { Button } from '@garizs/dnd-ui/Button';
import { TextField } from '@garizs/dnd-ui/Fields';
import { Face } from '@garizs/dnd-ui/table/base';
import { useState, type ReactNode } from 'react';
import { moodLimit } from '@vtt/shared/table/field.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { faceOf } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import type { Part } from './GmTurn.tsx';
import './gm-panels.css';

/** Only about whoever is on this scene: the others have no card here. */
export const moodsOf = ({ prompts = [], tokens }: View): Prompt[] => prompts.filter(({ kind, to }) => kind === 'mood' && tokens.some(({ id }) => id === to));
/** What the GM answers most often: whom it is going for, and what else it may want. */
export const readyMoods = ({ tokens }: View): string[] => [...tokens.filter(t => t.kind === 'hero' && !t.away).map(({ name }) => msg`Атакует: ${name}`.slice(0, moodLimit)),
  msg('Хочет сбежать'), msg('Тянет время'), msg('Готов говорить')];
export const moodCommand = ({ to }: Prompt, text: string): Command => ({ type: 'mood', id: to, text: text.trim() });

/** What is asked of the GM alone comes before whatever the players still owe. Several of them scroll in their own room. */
export function Moods(part: Part): ReactNode {
  const moods = moodsOf(part.view);
  return moods.length > 0 && <div className="gm-moods" data-part="moods">{moods.map(prompt => <MoodForm key={prompt.id} {...part} prompt={prompt} />)}</div>;
}

/** Somebody has seen through a creature, and only the GM knows what it is up to. The fight does not wait for these words. */
export function MoodForm({ view, images, send, disabled, prompt }: Part & { prompt: Prompt }) {
  const [text, write] = useState(''), mob = view.tokens.find(t => t.id === prompt.to);
  if (!mob) return null;
  const say = (words: string) => { if (!disabled && words.trim()) send(moodCommand(prompt, words)); };
  const title = msg`Намерение: ${mob.name}`;
  return <form className="gm-mood" data-part="mood" data-id={prompt.id} aria-label={title} onSubmit={event => { event.preventDefault(); say(text); }}>
    <header><Face unit={faceOf(mob, images)} size={32} /><b>{title}</b></header>
    <small>{msg('Увидит вся группа')}</small>
    <div role="group" aria-label={msg('Готовые слова')}>{readyMoods(view).map((words, i) => <Button key={i} data-part="ready" disabled={disabled} onClick={() => say(words)}>{words}</Button>)}</div>
    <div>
      <TextField data-part="words" aria-label={msg('Своими словами')} placeholder={msg('Своими словами')} maxLength={moodLimit} autoComplete="off" value={text} onValueChange={write} />
      <Button type="submit" variant="primary" data-part="send" disabled={disabled || !text.trim()}>{msg('Сказать')}</Button>
    </div>
    <Button data-part="silent" disabled={disabled} onClick={() => send({ type: 'mood', id: prompt.to, text: null })}>{msg('Без ответа')}</Button>
  </form>;
}
