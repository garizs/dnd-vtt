import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { Part, SidePanel, Tip } from '@garizs/dnd-ui/table/EditorPanels';
import { Pick, Stepper, Switch, ToolButton, TwoStep } from '@garizs/dnd-ui/table/controls';
import { Face } from '@garizs/dnd-ui/table/base';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useState } from 'react';
import type { Figure } from '@vtt/shared/table/footprint.ts';
import { mobGroups } from '@vtt/shared/table/groups.ts';
import { healthLimit } from '@vtt/shared/table/health.ts';
import { defaultReach, exampleSpeed, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Reveal } from '@vtt/shared/table/reveal.ts';
import type { FaceView } from '@garizs/dnd-ui/table/model';
import { msg } from '../table/i18n.ts';
import { dissolveStep, factsStep, figureStep, groupSteps, healthStep, hideGroupStep, showStep, unknownStep, type Facts } from './figure-edits.ts';
import { FacePart, feet, ShapePart } from './FigureParts.tsx';
import type { PrepQueue, Step } from './queue.ts';
import { Typed } from './tools/Typed.tsx';

const wounds: { value: NonNullable<Reveal['health']>; label: string }[] = [{ value: 'hidden', label: msg('Скрыты') }, { value: 'status', label: msg('Словом') }, { value: 'bar', label: msg('Полоса') }, { value: 'exact', label: msg('Числа') }];
const words = [
  { key: 'defenses', label: msg('Сопротивления и иммунитеты'), limit: 400 },
  { key: 'features', label: msg('Особенности'), limit: 800 },
  { key: 'conditions', label: msg('Состояния'), limit: 160 },
] as const;

/** Everything about one figure that is not on the bar over it. token has the name of the table, face the one with the number. */
export function FigurePanel({ scene, view, tokens, token, face, later, closed, queue, onClose, onLook }: {
  scene: string; view: View; /** Those on the map. */ tokens: readonly Token[]; token: Token; face: FaceView; /** The wave it comes with. */ later?: string;
  closed?: string; queue: PrepQueue; onClose(): void; onLook(): void;
}) {
  const { id, health, stats, reveal, dossier } = token, [error, fail] = useState('');
  const push = (...steps: Step[]) => closed ? queue.say(closed) : queue.push(...steps);
  const shape = (change: Partial<Figure>) => push(figureStep(scene, id, change)), facts = (change: Facts) => push(factsStep(scene, id, change));
  const groups = [...mobGroups(tokens)], mates = groups.find(([name]) => name === token.group)?.[1] ?? [], unknown = reveal?.name === false, alike = (name: string) => name.normalize().toLowerCase();
  return <SidePanel className="prep-side" data-part="figure" title={face.tag ? face.name + ' ' + face.tag : face.name} onClose={onClose}>
    <div className="prep-figure-head"><Face unit={face} size={58} /><ToolButton data-part="look" sign="info" hint={msg('Осмотреть')} onClick={onLook}>{msg('Осмотреть')}</ToolButton></div>
    {error && <p role="alert">{error}</p>}
    <Typed data-part="name" label={msg('Имя на столе')} value={token.name} max={32} wrong={text => text.trim() ? undefined : msg('Без имени нельзя.')} onSave={name => facts({ name })} />

    <Part title={msg('Что видят игроки')} data-part="shown">
      <Switch data-part="unknown" on={unknown} onChange={on => push(unknownStep(scene, id, on))}>{msg('Не опознан: «???» и без портрета')}</Switch>
      <small>{msg('Хиты')}</small>
      <Segmented className="tb-two" data-part="wounds" label={msg('Хиты на ТВ и телефонах')} layout="separate" value={reveal?.health ?? 'hidden'} options={wounds} onChange={health => push(showStep(scene, id, { health }))} />
      <details className="prep-words"><summary>{msg('Свои слова для карточки')}</summary>
        {words.map(({ key, label, limit }) => <div key={key} data-id={key}>
          <Typed area label={label} value={dossier?.[key] ?? ''} max={limit} onSave={text => push(showStep(scene, id, {}, { [key]: text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ') }))} />
          <Switch on={!!reveal?.[key]} onChange={on => push(showStep(scene, id, { [key]: on }))}>{msg('Показать игрокам')}</Switch></div>)}
      </details>
      <Tip>{msg('Это про одну фигуру. Глаз у раздела в осмотре открывает раздел сразу у всех таких мобов.')}</Tip>
    </Part>

    <ShapePart token={token} onShape={shape} />

    <Part title={msg('Хиты')} data-part="health">
      <div className="tb-side-line"><span>{msg('Всего')}</span><Stepper data-part="max" label={msg('Хиты, всего')} value={health?.max ?? 0} min={0} max={healthLimit} show={health?.max ? health.max : '—'}
        onChange={max => push(healthStep(scene, id, max || null, !health || health.current === health.max ? max : health.current))} /></div>
      {!!health?.max && <div className="tb-side-line"><span>{msg('Сейчас')}</span><Stepper data-part="current" label={msg('Хиты, сейчас')} value={health.current} min={0} max={health.max} onChange={current => push(healthStep(scene, id, health.max, current))} /></div>}
      {!health?.max && <Tip>{msg('Хиты не заданы: урон по этой фигуре стол не считает.')}</Tip>}
    </Part>

    {!token.origin && <Part title={msg('Числа')} data-part="numbers">
      <div className="tb-side-line"><span>{msg('КД')}</span><Stepper label={msg('КД')} value={stats?.ac ?? 0} min={0} max={99} show={stats?.ac ?? '—'} onChange={ac => facts({ ac: ac || null })} /></div>
      <div className="tb-side-line"><span>{msg('Скорость')}</span><Stepper label={msg('Скорость, футов')} value={token.movement?.speed ?? exampleSpeed} min={0} max={999} by={5} show={feet(token.movement?.speed ?? exampleSpeed)} onChange={speed => facts({ speed })} /></div>
      <div className="tb-side-line"><span>{msg('Досягаемость')}</span><Stepper label={msg('Досягаемость, футов')} value={token.reach ?? defaultReach} min={0} max={999} by={5} show={feet(token.reach ?? defaultReach)} onChange={reach => facts({ reach })} /></div>
      <Typed data-part="note" area label={msg('Заметка мастера')} value={stats?.note ?? ''} max={400} onSave={note => facts({ note })} />
    </Part>}

    <Part title={msg('Группа')} data-part="group">
      {later ? <Tip>{msg`Придёт позже: ${later}. В группу можно взять того, кто стоит на карте сразу.`}</Tip> : <>
        {groups.length > 0 && <div className="prep-picks">{groups.map(([name, { length }]) => <Pick key={name} data-id={name} on={name === token.group} hint={name === token.group ? msg`Вывести из группы «${name}»` : msg`Взять в группу «${name}»`}
          onClick={() => push(...groupSteps(scene, token, name === token.group ? null : name))}>{name} · {length}</Pick>)}</div>}
        <Typed key={id + groups.length} data-part="new-group" label={msg('Новая группа')} value="" max={48} placeholder={msg('Например, засада у моста')} wrong={text => groups.some(([name]) => alike(name) === alike(text.trim())) ? msg('Такая группа уже есть.') : undefined}
          onSave={name => { if (name) push(...groupSteps(scene, token, name)); }} />
        {token.group && <div className="tb-side-buttons" role="group" aria-label={token.group}>
          {mates.some(t => !t.hidden) && <Button data-part="hide-group" variant="secondary" onClick={() => push(hideGroupStep(scene, token.group!, true))}><Sign id="eye-off" size={16} />{msg('Скрыть всех')}</Button>}
          {mates.some(t => t.hidden) && <Button data-part="show-group" variant="secondary" onClick={() => push(hideGroupStep(scene, token.group!, false))}><Sign id="eye" size={16} />{msg('Показать всех')}</Button>}
          <TwoStep data-part="dissolve" hint={msg('Распустить группу. Фигуры останутся')} ask={msg('Точно распустить?')} onConfirm={() => push(dissolveStep(scene, token.group!))}>{msg('Распустить')}</TwoStep></div>}
      </>}
    </Part>

    <FacePart token={token} onFacts={facts} onFail={fail} />
  </SidePanel>;
}
