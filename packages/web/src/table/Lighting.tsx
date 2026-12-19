import { useState } from 'react';
import { Lamp, Moon, Sun, Trash2 } from 'lucide-react';
import { fogPath } from '../../../shared/src/table/fog.ts';
import { daylight, maxLightRange, maxLights, type Lighting } from '../../../shared/src/table/lighting.ts';
import { coord, defaultGrid, type Cell, type View } from '../../../shared/src/table/protocol.ts';
import type { Send } from './connection.ts';
import { ToolButton } from './GMHints.tsx';
import { msg } from './i18n.ts';
import './lighting.css';

export function SightLayer({ view }: { view: View }) {
  const { sightMask, brightMask } = view;
  if (!sightMask && !brightMask) return null;
  const grid = view.grid ?? defaultGrid;
  return <svg className="sight-layer" data-testid="sight-layer" aria-hidden="true"
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    viewBox={`0 0 ${grid.cols} ${grid.rows}`} preserveAspectRatio="none" shapeRendering="crispEdges">
    {brightMask && <path d={fogPath(brightMask, grid)} fill="#15132e" opacity=".24" />}
    {sightMask && <path d={fogPath(sightMask, grid)} fill="#0b1522" opacity=".55" />}
  </svg>;
}

const ambientOptions = [
  { value: 'bright', icon: Sun, label: msg('Светло') },
  { value: 'dim', icon: Lamp, label: msg('Сумерки') },
  { value: 'dark', icon: Moon, label: msg('Темно') },
] as const;

function RangeInput({ label, value, set, test }: {
  label: string; value: string; set: (value: string) => void; test: string;
}) {
  return <label>{label}
    <input type="number" min={0} max={maxLightRange} step={1} value={value} data-testid={test}
      onChange={event => set(event.target.value)} />
  </label>;
}

const valid = (value: string) => value !== '' && Number.isInteger(+value) && +value >= 0 && +value <= maxLightRange;
const unavailable = msg('Дождитесь завершения движения и возобновления игры.');
function Darkvision({ id, name, range, overridden, save, disabled }: {
  id: string; name: string; range: number; overridden: boolean; disabled: boolean; save: (range?: number) => void;
}) {
  const [value, set] = useState(String(range));
  return <div className="vision-range" data-hero={id}>
    <RangeInput label={name} value={value} set={set} test="vision-feet" />
    <ToolButton data-testid="vision-set" disabled={disabled || !valid(value) || +value === range}
      title={disabled ? unavailable : !valid(value) ? msg`Введите целое число от 0 до ${maxLightRange} фт.`
        : +value === range ? msg('Такая дальность уже задана.') : msg('Изменить тёмное зрение героя только в этой локации.')}
      onClick={() => save(+value)}>{msg('Задать')}</ToolButton>
    {overridden && <ToolButton disabled={disabled} title={disabled ? unavailable : msg('Вернуть значение из листа героя.')}
      onClick={() => save()}>{msg('Сбросить')}</ToolButton>}
  </div>;
}

// One click sets the ambient light. Source placement reuses the GM's
// current cell so no new map gesture competes with movement or editing.
export function LightingPanel({ view, send, at, disabled }: { view: View; send: Send; at?: Cell; disabled: boolean }) {
  const [bright, setBright] = useState('10');
  const [dim, setDim] = useState('20');
  const { lighting = daylight, lightingRevision: revision, locationId: context } = view;
  if (revision == null || !context) return null;
  const heroes = view.tokens.filter(t => t.kind === 'hero');
  const sourceIndex = at ? lighting.sources.findIndex(source => source.at.x === at.x && source.at.y === at.y) : -1;
  const ranges = valid(bright) && valid(dim) && +dim > 0 && +bright <= +dim;
  const limit = sourceIndex < 0 && lighting.sources.length >= maxLights;
  function save(change: Partial<Lighting>) {
    if (revision == null || disabled) return;
    send({ type: 'lighting', context, revision, lighting: { ...lighting, ...change } });
  }
  function place() {
    if (!at || !ranges) return;
    const source = { at: { x: at.x, y: at.y }, bright: +bright, dim: +dim };
    const sources = [...lighting.sources];
    if (sourceIndex < 0) sources.push(source);
    else sources[sourceIndex] = source;
    save({ sources });
  }
  return <details className="lighting-panel" data-testid="lighting-panel">
    <summary data-hint={msg('Освещение локации, источники света и тёмное зрение героев.')}><Lamp />{msg('Свет и зрение')}
      <small>{ambientOptions.find(option => option.value === lighting.ambient)?.label}</small>
    </summary>
    <p>{msg('В бою герои видят каждый со своей позиции. На ТВ видна вся доступная группе область. Затемнение сохраняет изученную карту.')}</p>
    <div className="light-mode" role="group" aria-label={msg('Освещение локации')}>
      {ambientOptions.map(({ value, label, icon: Icon }) =>
        <ToolButton key={value} data-testid={'lighting-' + value} disabled={disabled}
          title={disabled ? unavailable : msg('Сразу изменить освещение всей локации для группы.')}
          aria-pressed={lighting.ambient === value} onClick={() => save({ ambient: value })}>
          <Icon />{label}
        </ToolButton>)}
    </div>
    <h4>{msg('Источники света')}</h4>
    {lighting.sources.map(({ at, bright, dim }, i) => <div key={i} className="lamp-item">
      <span>{coord(at)} · {bright} / {dim} {msg('фт')}</span>
      <ToolButton aria-label={msg`Убрать свет в клетке ${coord(at)}`} disabled={disabled} title={disabled ? unavailable : undefined}
        onClick={() => save({ sources: lighting.sources.filter((_, index) => index !== i) })}><Trash2 /></ToolButton>
    </div>)}
    <p>{msg('Для выбора другой клетки снимите выделение фигуры клавишей Esc и нажмите на карту. Оба радиуса считаются от источника.')}</p>
    <div className="light-range">
      <RangeInput label={msg('Яркий, фт')} value={bright} test="lighting-bright-radius" set={setBright} />
      <RangeInput label={msg('До края тусклого, фт')} value={dim} test="lighting-dim-radius" set={setDim} />
    </div>
    {!ranges && <p role="alert">{msg`Укажите целые радиусы до ${maxLightRange} фт. Внешний радиус должен быть положительным и не меньше яркого.`}</p>}
    <ToolButton className="light-place" data-testid="lighting-place" onClick={place}
      disabled={!at || disabled || !ranges || limit}
      title={disabled ? unavailable : !at ? msg('Нажмите клетку карты или выберите фигуру для установки света.')
        : limit ? msg('Достигнут предел источников. Сначала уберите лишний.')
        : !ranges ? msg('Проверьте оба радиуса света.') : msg('Сразу обновить освещение для группы в этой локации.')}>
      {at ? sourceIndex < 0 ? msg`Добавить свет в ${coord(at)}` : msg`Изменить свет в ${coord(at)}` : msg('Выберите клетку')}
    </ToolButton>
    {heroes.length > 0 && <><h4>{msg('Тёмное зрение, фт')}</h4>
      <p>{msg('Значения из листа можно изменить для этой локации. Ноль отключает тёмное зрение.')}</p></>}
    {heroes.map(hero => {
      const override = lighting.darkvision[hero.id];
      const feet = override ?? view.heroCards?.[hero.id]?.darkvision ?? 0;
      return <Darkvision key={[hero.id, feet, override].join('/')} id={hero.id} name={hero.name} range={feet}
        disabled={disabled} overridden={override != null} save={value => {
          const darkvision = { ...lighting.darkvision };
          if (value === undefined) delete darkvision[hero.id];
          else darkvision[hero.id] = value;
          save({ darkvision });
        }} />;
    })}
  </details>;
}
