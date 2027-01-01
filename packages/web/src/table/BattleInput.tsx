import { Button } from '@garizs/dnd-ui/Button';
import { AreaMark, CellMarks, ReachRing } from '@garizs/dnd-ui/Field';
import { MechanicPrice } from '@garizs/dnd-ui/Mechanics';
import { Face } from '@garizs/dnd-ui/table/base';
import { Stepper } from '@garizs/dnd-ui/table/controls';
import { feetPerCell } from '../../../shared/src/table/distance.ts';
import type { Prompt } from '../../../shared/src/table/prompts.ts';
import type { Cell, View } from '../../../shared/src/table/protocol.ts';
import { useState } from 'react';
import { standing, usePreview, type BattleHand } from './battle.ts';
import { faceOf, type Pictures } from './battle-model.ts';
import type { Send } from './connection.ts';
import { msg } from './i18n.ts';
import { priceOf } from './prompt-words.ts';

export interface PickedAnswer { prompt: string; point?: Cell; choices: string[] }
export const needsMap = (p: Prompt) => !!p.input || p.to === 'gm';
export const switchChoice = (picked: string[], id: string, repeat: boolean, limit: number) => {
  if (!repeat && picked.includes(id)) return picked.filter(p => p !== id);
  return picked.length >= limit ? picked : [...picked, id];
};
/** Новое обращение не наследует точку или список целей незаконченного вопроса. */
export function useAnswerMap(view: View, send: Send) {
  const [last, set] = useState<PickedAnswer>();
  const prompt = view.prompts?.find(needsMap);
  const picked: PickedAnswer = last && last.prompt === prompt?.id ? last : { prompt: prompt?.id ?? '', choices: [] };
  function toggle(key: string) {
    const input = prompt?.input;
    if (input?.kind !== 'choices') return;
    set({ ...picked, choices: switchChoice(picked.choices, key, !!input.repeat, input.max) });
  }
  function point(p: { cell: Cell; token?: string }) {
    if (prompt?.input?.kind === 'point') {
      set({ ...picked, point: { x: p.cell.x, y: p.cell.y } });
      return true;
    }
    const target = p.token && prompt?.choices.find(c => c.at === p.token);
    if (target && prompt?.input?.kind === 'choices') { toggle(target.id); return true; }
    return false;
  }
  const at = prompt?.input?.kind === 'point' ? picked.point : undefined;
  const forecast = usePreview(send, at && prompt && { type: 'answerPreview', id: prompt.to, prompt: prompt.id, point: at });
  const trouble = forecast?.legal === false ? forecast.reason ?? msg('Сейчас нельзя') : undefined;
  const selected = new Set(prompt?.choices.flatMap(c => c.at && picked.choices.includes(c.id) ? [c.at] : []));
  return { prompt, picked, trouble, point, toggle, selected, back() { set({ ...picked, point: undefined, choices: picked.choices.slice(0, -1) }); } };
}
export type AnswerMap = ReturnType<typeof useAnswerMap>;

/** Место, выбранное в прицеле: область, клетка или все клетки того, кто там встанет. Негодное красное, причина стоит на плашке. */
export function PickedPlace({ hand: { overlay, place, card } }: { hand: BattleHand }) {
  return <>{overlay && <AreaMark draft {...overlay} label={card?.name} />}
    {place && <CellMarks look={place.bad ? 'hazard' : 'jump'} cells={place.bad && overlay ? overlay.cells : place.cells} />}</>;
}
/** Кольцо дальности вокруг места, от которого считают, и выбранное место. */
export function AnswerPlace({ map: { prompt, picked, trouble }, view }: { map: AnswerMap; view: View }) {
  const input = prompt?.input;
  if (input?.kind !== 'point') return null;
  const { from, range } = input;
  return <>{!!range && <ReachRing at={{ x: from.x + .5, y: from.y + .5 }} radius={range / feetPerCell + .5} />}
    {picked.point && <CellMarks look={trouble ? 'hazard' : 'jump'} cells={standing(picked.point, input.width ?? 1, view)} />}</>;
}

export function BattleInput({ view, prompt, send, images, disabled, map, phone }: {
  view: View; prompt: Prompt; send: Send; images: Pictures; disabled: boolean; map: AnswerMap; phone?: boolean;
}) {
  const { input, to, id } = prompt;
  const [n, set] = useState(input?.kind === 'number' ? input.min : 0);
  const { point, choices } = map.picked;
  const pass = prompt.choices.find(c => c.pass);
  const base = { type: 'answerPrompt' as const, id: to, prompt: id };
  function submit() {
    if (disabled || !input) return;
    switch (input.kind) {
      case 'number': send({ ...base, choice: 'number', n }); break;
      case 'point': if (point) send({ ...base, choice: 'point', point }); break;
      case 'choices': send({ ...base, choice: 'choices', choices }); break;
    }
  }
  const ok = input?.kind === 'point' ? !!point && !map.trouble : input?.kind === 'choices' ? choices.length >= input.min && choices.length > 0 : true;
  const owner = view.tokens.find(t => t.id === to);
  return <section data-part="battle-input" className={phone ? 'play-plate play-table-note' : 'gm-sight'}>
    <strong>{!phone && owner && owner.name + ' · '}{prompt.label}
      {input?.kind === 'choices' && ' · ' + choices.length + '/' + input.max}
      {input?.kind === 'point' && !point && ' · ' + msg('Куда?')}{input?.kind === 'point' && !!input.range && ' · ' + msg`${input.range} фт`}</strong>
    {map.trouble && <em className="bf-trouble" data-part="trouble" role="status">{map.trouble}</em>}
    <div className={phone ? 'play-line' : 'gm-sight-tools'}>
      {input?.kind === 'number' && <Stepper own label={prompt.label} value={n} min={input.min} max={input.max} onChange={set} disabled={disabled} />}
      {prompt.choices.filter(c => !c.pass).map(c => {
        const token = c.at && view.tokens.find(t => t.id === c.at), count = choices.filter(k => k === c.id).length;
        const price = priceOf(c);
        return <Button key={c.id} disabled={disabled} aria-pressed={!!count}
          onClick={() => input ? map.toggle(c.id) : send({ ...base, choice: c.id })}>
          {token && <Face unit={faceOf(token, images)} size={32} />}
          {c.label ?? (token ? token.name : msg('Выбрать'))}{!!count && ' ×' + count}{price && <MechanicPrice value={price} />}
        </Button>;
      })}
      {(point || !!choices.length) && <Button onClick={map.back} disabled={disabled}>{msg('Назад')}</Button>}
      {pass && <Button disabled={disabled} onClick={() => send({ ...base, choice: pass.id })}>{msg('Пропустить')}</Button>}
      {input && <Button disabled={!ok || disabled} onClick={submit}>{msg('Применить')}</Button>}
    </div>
  </section>;
}
