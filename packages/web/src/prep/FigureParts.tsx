import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { FileField, SelectField } from '@garizs/dnd-ui/Fields';
import { Part, Tip } from '@garizs/dnd-ui/table/EditorPanels';
import { Pick, Stepper, Swatches, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Face } from '@garizs/dnd-ui/table/base';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useRef } from 'react';
import { sizeNames } from '@vtt/shared/table/bestiary.ts';
import { figureOf, sideNames, span, type Figure, type Side, type Size } from '@vtt/shared/table/footprint.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { emblems } from '../table/HeroSymbol.tsx';
import { msg } from '../table/i18n.ts';
import type { Facts } from './figure-edits.ts';
import { photoOf, pictureOf, swatches, usePhotos } from './portrait.ts';

/* The same parts for a mob in the preparation and for a hero at the table. */

export const feet = (n: number) => msg`${n} фт`;
const quarter = 45;

export function ShapePart({ token, onShape }: { token: Token; onShape(change: Partial<Figure>): void }) {
  const figure = figureOf(token), turn = (by: number) => onShape({ facing: (figure.facing + by + 360) % 360 });
  return <Part title={msg('Фигура')} data-part="shape">
    <div className="prep-picks" role="group" aria-label={msg('Размер')}>{(Object.keys(sizeNames) as Size[]).map(size => <Pick key={size} data-id={size} on={figure.size === size} hint={sizeNames[size]} onClick={() => onShape({ size })}>{sizeNames[size]}</Pick>)}</div>
    {figure.size === 'gargantuan' ? <div className="tb-side-line"><span>{msg('Ширина')}</span><Stepper data-part="space" label={msg('Ширина, клеток')} value={span(token)} min={4} max={8} show={`${span(token)} × ${span(token)}`} onChange={space => onShape({ space })} /></div>
      : <Tip>{figure.size === 'tiny' ? msg('Четверо крошечных встают в одну клетку.') : msg`Занимает ${span(token)} × ${span(token)}`}</Tip>}
    <Segmented className="tb-two" data-part="side" label={msg('Сторона')} layout="separate" value={figure.side} options={(Object.keys(sideNames) as Side[]).map(value => ({ value, label: sideNames[value] }))} onChange={side => onShape({ side })} />
    <div className="tb-side-line" data-part="facing"><span>{msg('Поворот')}</span><ToolButton sign="undo" hint={msg('Повернуть влево')} onClick={() => turn(-quarter)} />
      <Stepper label={msg('Поворот, градусов')} value={figure.facing} min={0} max={359} by={15} show={figure.facing + '°'} onChange={facing => onShape({ facing })} /><ToolButton sign="redo" hint={msg('Повернуть вправо')} onClick={() => turn(quarter)} /></div>
    <SelectField label={msg('Эмблема класса')} data-part="emblem" value={figure.emblem ?? ''} onValueChange={emblem => onShape({ emblem: (emblem || undefined) as Figure['emblem'] })}>
      <option value="">{msg('Без эмблемы')}</option>{Object.entries(emblems).map(([id, [, name]]) => <option key={id} value={id}>{name}</option>)}</SelectField>
  </Part>;
}

export function FacePart({ token, onFacts, onFail }: { token: Token; onFacts(facts: Facts): void; /** An empty one takes the last words away. */ onFail(text: string): void }) {
  const photos = usePhotos(), chosen = useRef(0);
  /** Of two pictures chosen one after another the last one stays. */
  function picture(read: Promise<string>, failed: string) {
    const mine = ++chosen.current;
    onFail('');
    read.then(portrait => { if (mine === chosen.current) onFacts({ portrait }); }, () => { if (mine === chosen.current) onFail(failed); });
  }
  return <Part title={msg('Портрет')} data-part="portrait">
    <div className="tb-side-buttons">
      <FileField label={<><Sign id="photo" size={18} />{msg('Свой рисунок')}</>} labelClassName="tb-file" accept="image/png,image/jpeg,image/webp" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) picture(pictureOf(file), msg('Не удалось открыть рисунок. Подойдёт PNG, JPEG или WebP до 20 МБ.'));
      }} />
      {token.portrait && <Button data-part="no-portrait" variant="secondary" onClick={() => { chosen.current++; onFacts({ portrait: null }); }}>{msg('Убрать портрет')}</Button>}
    </div>
    {photos.length > 0 && <div className="tb-body-photos" role="group" aria-label={msg('Портреты из библиотеки')}>{photos.map(({ id, name, image }) =>
      <Button key={id} data-id={id} aria-label={name} data-hint={name} onClick={() => picture(photoOf(id), msg('Не удалось взять портрет из библиотеки. Попробуйте ещё раз.'))}><Face unit={{ id, name, color: token.color, image }} size={40} /></Button>)}</div>}
    <Swatches label={msg('Цвет')} colors={swatches} value={token.color} onChange={color => onFacts({ color: color as Token['color'] })} />
  </Part>;
}
