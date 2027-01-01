import { Art } from '@garizs/dnd-ui/Art';
import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { SelectField, TextField } from '@garizs/dnd-ui/Fields';
import { ArtPicker, Stepper, Switch, ToolButton, TwoStep } from '@garizs/dnd-ui/table/controls';
import { DamageTypePicker } from '@garizs/dnd-ui/table/QuickEditor';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { damageTypes, type DamageType } from '@garizs/dnd-core/items';
import type { Ability, Condition } from '@garizs/dnd-core/mechanic';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { CustomPlace } from '@vtt/shared/table/field.ts';
import { writtenDc } from '@vtt/shared/table/place-text.ts';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { stateNames } from '@vtt/shared/table/reveal.ts';
import { cellSize } from '../table/battle-camera.ts';
import { damageName } from '../table/damage-type.ts';
import { msg } from '../table/i18n.ts';
import { abilityNames } from '../table/mechanic-row.ts';
import { Beside } from './Beside.tsx';
import { customProblem, finished, ownId, placeWith, readShelf, strokeChange, strokeProblem, tilesOf, withOwn, writeShelf, type Brush, type Fresh } from './places.ts';
import { offStage, type GmTool, type ToolPart } from './tool.ts';
import type { Box } from './quick.ts';
import { usePlaceEdits } from './usePlaceEdits.tsx';
import './gm-panels.css';

const feet = (n: number) => msg`${n} фт`;
const shapes: { value: Brush['shape']; label: string }[] = [
  { value: 'cell', label: msg('Клетка') }, { value: 'rect', label: msg('Прямоугольник') }, { value: 'circle', label: msg('Круг') },
];
const pictures = [
  { art: 'spell:create-or-destroy-water', name: msg('Вода') }, { art: 'spell:fog-cloud', name: msg('Туман') }, { art: 'spell:entangle', name: msg('Заросли') }, { art: 'spell:spike-growth', name: msg('Камни и шипы') },
  { art: 'spell:web', name: msg('Паутина') }, { art: 'spell:wall-of-ice', name: msg('Лёд') }, { art: 'spell:wall-of-stone', name: msg('Стена') },
  ...damageTypes.map(type => ({ art: 'damage:' + type, name: damageName(type) })), ...stateNames.map(([id, title]) => ({ art: 'condition:' + id, name: title })),
];
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="gm-places-row"><span>{label}</span>{children}</div>;

type Form = { place: CustomPlace; /** The name it had before the change. */ was?: string };
/** The table puts it 5 feet high by itself. */
const blank: CustomPlace = { name: '', art: 'damage:fire', height: 5 };

/** A place the GM makes up. A name and one thing it does are enough. */
export function CustomForm({ place, onChange, onSave, onClose }: { place: CustomPlace; onChange(place: CustomPlace): void; onSave(place: CustomPlace): void; onClose(): void }) {
  const { name, art, damage, save, condition, height = 5 } = place, ready = finished(place), problem = customProblem(ready);
  const hurts = !!damage?.dice.trim(), type = damage?.type ?? 'fire';
  const set = (change: Parameters<typeof placeWith>[1]) => onChange(placeWith(place, change));
  const flag = (key: 'difficult' | 'heavy' | 'closed' | 'trap', label: string) =>
    <Switch data-part={key} on={!!place[key]} onChange={on => set({ [key]: on || undefined })}>{label}</Switch>;
  return <form className="gm-place-form" data-part="place-form" aria-label={msg('Своё место')}
    onSubmit={event => { event.preventDefault(); if (!problem) onSave(ready); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
    <TextField label={msg('Название')} autoFocus autoComplete="off" maxLength={80} value={name} onValueChange={name => set({ name })} />
    <TextField label={msg('Урон')} autoComplete="off" maxLength={64} placeholder={msg('2к6 + 3')} value={damage?.dice ?? ''} onValueChange={dice => set({ damage: { dice, type } })} />
    {hurts && <DamageTypePicker value={type} onChange={next => { if (next) set({ damage: { dice: damage!.dice, type: next as DamageType } }); }} />}
    <SelectField label={msg('Состояние, пока внутри')} value={condition ?? ''} onValueChange={id => set({ condition: id as Condition || undefined })}>
      <option value="">{msg('Нет')}</option>
      {stateNames.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
    </SelectField>
    {(hurts || condition) && <>
      <SelectField label={msg('Спасбросок')} value={save?.ability ?? ''} onValueChange={id => set({ save: id ? { dc: 10, ...save, ability: id as Ability } : undefined })}>
        <option value="">{msg('Без спасброска')}</option>
        {Object.entries(abilityNames).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </SelectField>
      {save && <Row label={msg('Сложность')}><Stepper data-part="save-dc" label={msg('Сложность')} value={save.dc} min={1} max={60} onChange={dc => set({ save: { ...save, dc } })} /></Row>}
      {save && hurts && <Switch data-part="half" on={!!save.half} onChange={on => set({ save: { ability: save.ability, dc: save.dc, ...(on && { half: true }) } })}>{msg('Половина при успехе')}</Switch>}
      {flag('trap', msg('Ловушка: бьёт только на шаге'))}
    </>}
    {flag('difficult', msg('Трудно идти'))}{flag('heavy', msg('Густая завеса'))}{flag('closed', msg('Не пройти'))}
    <Row label={msg('Высота')}><Stepper data-part="height" label={msg('Высота')} value={height} min={0} max={995} by={5} show={feet(height)} onChange={height => set({ height })} /></Row>
    <ArtPicker label={msg('Рисунок')} options={pictures} value={art} size={26} columns={7} onPick={art => set({ art })} />
    <div className="gm-place-buttons">
      <Button type="submit" variant="primary" data-part="place-save" reason={problem}>{msg('Готово')}</Button>
      <Button data-part="place-cancel" onClick={onClose}>{msg('Отмена')}</Button>
    </div>
  </form>;
}

/** Lava, gas and smoke, drawn with the mouse at any moment of the fight. The editor of a scene has the same tool in its own column.
 * more: how that one saves, and what its panels leave free. */
export function usePlaces({ view, send, disabled, on, say, stage }: Omit<ToolPart, 'images'> & Partial<Pick<ToolPart, 'images'>>, more: Pick<Parameters<typeof usePlaceEdits>[0], 'save'> & { room?(): Box } = {}): GmTool & { list: ReactNode; menu: ReactNode } | undefined {
  const [shelf, keep] = useState(readShelf), [form, openForm] = useState<Form>(), [told, tell] = useState(false);
  const [dc, setDc] = useState<number>(), [hidden, hide] = useState(false), [shown, show] = useState(false), [shape, setShape] = useState<Brush['shape']>('cell'), [size, setSize] = useState(10);
  const fresh = useRef<Fresh>(undefined), edits = usePlaceEdits({ view, send, disabled, on, say, ...more }, { shape, size }), { picked, at, under, commit } = edits;
  const tiles = useMemo(() => tilesOf(shelf.own), [shelf.own]);
  if (view.fieldRevision === undefined) return;

  const tile = tiles.find(({ id }) => id === shelf.tile) ?? tiles[0]!, own = shelf.own.find(({ name }) => ownId(name) === tile.id);
  // A trap is hidden by itself, and what the GM decides about it says nothing about lava.
  const secret = tile.secret ? !shown : hidden, inside = tile.placed.inside;
  const written = writtenDc(tile.placed), brush: Brush = { what: tile.what, secret, shape, size, ...(written !== undefined && dc !== undefined && { dc }) };
  const store = (next: typeof shelf) => { keep(next); writeShelf(next); setDc(undefined); show(false); };
  const paint = (cells: Cell[]) => {
    const used = brush, problem = strokeProblem(cells);
    if (problem) return say(problem);
    commit(now => strokeChange(now, used, cells, fresh.current), uid => { if (uid) fresh.current = { uid, brush: used }; });
  };

  const list = <div className="gm-places" data-part="places">
        {form ? <CustomForm place={form.place} onChange={place => openForm({ ...form, place })} onClose={() => openForm(undefined)}
          onSave={place => { store(withOwn(shelf, place, form.was)); openForm(undefined); }} /> : <>
          <div className="gm-place-tiles" role="group" aria-label={msg('Заготовки')}>
            {tiles.map(({ id, placed: { name, art }, number, hint }) => <ToolButton key={id} className="gm-place-tile" data-id={id} pressed={id === tile.id}
              hint={hint} label={number ? name + ', ' + number : name} onClick={() => { if (id !== tile.id) store({ ...shelf, tile: id }); }}>
              <Art art={art} size={26} /><span>{name}</span>{number && <b>{number}</b>}
            </ToolButton>)}
            <ToolButton className="gm-place-tile" data-part="place-new" hint={msg('Придумать своё место. Оно останется в этом списке')} label={msg('Своё место')}
              onClick={() => openForm({ place: blank })}><Sign id="plus" size={24} /><span>{msg('Своё')}</span></ToolButton>
          </div>
          {own && <div className="gm-place-buttons">
            <Button data-part="place-edit" onClick={() => openForm({ place: own, was: own.name })}>{msg('Изменить')}</Button>
            <TwoStep data-part="place-forget" hint={msg('Убрать из списка. На карте всё останется')} ask={msg`Нажмите ещё раз, чтобы забыть: ${own.name}`}
              onConfirm={() => store({ tile: '', own: shelf.own.filter(one => one !== own) })}>{msg('Забыть')}</TwoStep>
          </div>}
          <Segmented label={msg('Форма')} layout="separate" value={shape} onChange={setShape} options={shapes} />
          {shape === 'circle' && <Row label={msg('Радиус')}><Stepper data-part="size" label={msg('Радиус')} value={size} min={5} max={30} by={5} show={feet(size)} onChange={setSize} /></Row>}
          {written !== undefined && <Row label={msg('Сложность')}><Stepper data-part="dc" label={msg('Сложность')} value={dc ?? written} min={1} max={60} onChange={setDc} /></Row>}
          <Switch data-part="secret" on={secret} onChange={on => tile.secret ? show(!on) : hide(on)}>{msg('Скрыто от игроков')}</Switch>
          <p>{msg('Протяните · Shift стирает')}{' '}
            <ToolButton data-part="place-rule" sign={told ? 'close' : 'info'} signSize={16} expanded={told} hint={msg('Когда бьёт')} onClick={() => tell(!told)} /></p>
          {told && <p>{inside?.step && !inside.turnStart ? msg('За каждую клетку. В начале хода нет') : msg('За каждую клетку пути и в начале хода')}</p>}
        </>}
      </div>, menu = at && <Beside stage={stage} at={at}>{point => edits.menu(point, cellSize * stage.current!.scale, more.room)}</Beside>;
  return {
    id: 'places', sign: 'brush', name: msg('Места'), hotkey: 'P', blocked: offStage(view), ...(picked && { place: picked.uid }),
    list, menu, panel: <>{list}{menu}</>,
    under,
    point: p => edits.point(p, paint),
    drag: (from, to, end) => edits.drag(from, to, end, paint),
    hover: p => edits.hover(p, true),
    stop() {
      if (edits.stop()) return true;
      if (form) openForm(undefined);
      return !!form;
    },
  };
}
