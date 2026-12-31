import { Button } from '@garizs/dnd-ui/Button';
import { FileField, TextField } from '@garizs/dnd-ui/Fields';
import { Face } from '@garizs/dnd-ui/table/base';
import { Stepper, Swatches, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useRef, useState, type ReactNode } from 'react';
import { colors, defaultReach, exampleSpeed } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { ru } from '../table/ru.ts';
import { photoOf, pictureOf, swatches, usePhotos } from './portrait.ts';

const nameMax = 32;

/** A hero made by the GM. The table finds the place: with the group, or in the queue of a fight. taken: the colours of the others. */
export function HeroForm({ send, disabled, blocked, taken, onClose }: {
  send: Send; disabled: boolean; blocked?: string; taken: readonly string[]; onClose(name?: string): void;
}): ReactNode {
  const [name, setName] = useState(''), [color, setColor] = useState(() => colors.find(color => !taken.includes(color)) ?? colors[0]);
  const [speed, setSpeed] = useState(exampleSpeed), [reach, setReach] = useState(defaultReach), [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState(''), photos = usePhotos(), latest = useRef(0), clean = name.trim();
  /** Of two pictures chosen one after another the last one stays, whichever has been read sooner. */
  function picture(read: Promise<string>, failed: string) {
    const mine = ++latest.current;
    setError('');
    read.then(image => { if (mine === latest.current) setImage(image); }, () => { if (mine === latest.current) setError(failed); });
  }
  return <form className="prep-hero" data-testid={testId('figure-form')} aria-label={msg('Новый герой')} onSubmit={event => {
    event.preventDefault();
    if (clean && !disabled && !blocked) send({ type: 'addHero', name: clean, color, speed, reach, portrait: image }, () => onClose(clean));
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // The page under the form stays.
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }}>
    <div className="prep-hero-face">
      <Face unit={{ id: 'new', name: clean || '?', color, image: image ?? undefined }} size={84} />
      <FileField label={<><Sign id="photo" size={18} />{image ? ru.change : ru.portrait}</>} labelClassName="tb-file" accept="image/png,image/jpeg,image/webp" data-testid={testId('figure-form-file')} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) picture(pictureOf(file), msg('Не удалось открыть рисунок. Подойдёт PNG, JPEG или WebP до 20 МБ.'));
      }} />
      {image && <ToolButton sign="trash" signSize={17} hint={msg('Убрать портрет')} label={msg('Убрать портрет')} onClick={() => { latest.current++; setImage(null); }} />}
    </div>
    <div className="prep-hero-fields">
      <TextField label={ru.name} data-testid={testId('figure-form-name')} required autoFocus autoComplete="off" maxLength={nameMax} value={name} onValueChange={setName} />
      <span className="prep-hero-number"><span>{msg('Скорость, фт')}</span>
        <Stepper label={msg('Скорость, фт')} data-testid={testId('figure-form-speed')} value={speed} min={0} max={999} by={5} onChange={setSpeed} /></span>
      <span className="prep-hero-number"><span>{msg('Досягаемость, фт')}</span>
        <Stepper label={msg('Досягаемость, фт')} data-testid={testId('figure-form-reach')} value={reach} min={0} max={999} by={5} onChange={setReach} /></span>
      <span className="prep-hero-number"><span>{ru.color}</span><Swatches label={ru.color} colors={swatches} value={color} onChange={value => setColor(colors.find(color => color === value) ?? color)} /></span>
    </div>
    {!!photos.length && <div className="tb-body-photos" role="group" aria-label={msg('Портреты из библиотеки')}>{photos.map(({ id, name, image }) =>
      <Button key={id} aria-label={name} data-hint={name} onClick={() => picture(photoOf(id), msg('Не удалось взять портрет из библиотеки. Попробуйте ещё раз.'))}><Face unit={{ id, name, color, image }} size={40} /></Button>)}</div>}
    {(error || blocked) && <p className="gm-players-error" role="alert">{error || blocked}</p>}
    <div className="prep-hero-acts">
      <small>{msg('Встанет рядом с группой. Если идёт бой, бросит инициативу и войдёт в очередь')}</small>
      <Button variant="secondary" onClick={() => onClose()}>{msg('Отмена')}</Button>
      <Button type="submit" variant="primary" data-testid={testId('figure-form-save')} disabled={!clean || disabled || !!blocked}>{msg('Создать героя')}</Button>
    </div>
  </form>;
}
