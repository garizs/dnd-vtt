import { lights } from '@garizs/dnd-core/data/lights';
import { feetPerCell } from '@garizs/dnd-core/geometry/grid';
import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { CellMarks } from '@garizs/dnd-ui/Field';
import { Part, SidePanel, Tip } from '@garizs/dnd-ui/table/EditorPanels';
import { Pick, Stepper, Switch, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useState } from 'react';
import { isDay, maxLightRange, maxLights, type Lighting } from '@vtt/shared/table/lighting.ts';
import { coord, defaultGrid, sameCell, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { cellSize } from '../../table/battle-camera.ts';
import { msg } from '../../table/i18n.ts';
import { lampAt, lightingOf, lightStep, withLamp, type Lamp } from '../ground-edits.ts';
import type { PrepTool, ToolPart } from './tool.ts';

const torch = lights.find(({ id }) => id === 'torch')!, feet = (n: number) => msg`${n} фт`;
const ambients: { value: Lighting['ambient']; label: string }[] = [{ value: 'sun', label: msg('Солнце') }, { value: 'bright', label: msg('Светло') }, { value: 'dim', label: msg('Сумерки') }, { value: 'dark', label: msg('Темно') }];
/** Not brighter than it reaches, and it reaches somewhere. */
const fitted = (lamp: Lamp, change: Partial<Reach>): Lamp => {
  const next = { ...lamp, ...change };
  return change.dim === undefined ? { ...next, dim: Math.max(next.dim, next.bright) } : { ...next, bright: Math.min(next.bright, next.dim) };
};
type Reach = { bright: number; dim: number; sun?: true };

/** Lamps are where the GM has put them, whatever tool he holds. The rings are only there while the light is being arranged. */
export function Lamps({ view, on, chosen }: { view: View; on?: boolean; chosen?: Cell }) {
  const { sources } = lightingOf(view), grid = view.grid ?? defaultGrid;
  if (!sources.length) return null;
  return <>
    {on && <svg className="prep-lights" viewBox={'0 0 ' + grid.cols + ' ' + grid.rows} preserveAspectRatio="none" aria-hidden="true">
      {sources.map(({ at, bright, dim, sun }) => <g key={at.x + ',' + at.y} data-sun={sun} data-chosen={chosen && sameCell(at, chosen) || undefined}>
        <circle cx={at.x + .5} cy={at.y + .5} r={dim / feetPerCell} />{bright > 0 && <circle cx={at.x + .5} cy={at.y + .5} r={bright / feetPerCell} />}</g>)}
    </svg>}
    {sources.map(({ at, sun }) => <i key={at.x + ',' + at.y} className="prep-lamp" data-part="lamp" data-sun={sun} data-chosen={chosen && sameCell(at, chosen) || undefined} role="img" aria-label={sun ? msg`Солнечный свет, ${coord(at)}` : msg`Свет, ${coord(at)}`}
      style={{ left: at.x * cellSize, top: at.y * cellSize, width: cellSize, height: cellSize }}><Sign id={sun ? 'sun' : 'light'} size={26} /></i>)}
  </>;
}

/** Day, dusk or dark, and lamps: a press puts one, a drag moves it. */
export function useLight({ scene, view, queue, closed, on, say }: ToolPart): PrepTool {
  const [kept, keep] = useState<Reach>(torch), [picked, pick] = useState<Cell>(), [pull, lead] = useState<{ from: Cell; to: Cell }>(), [hint, aim] = useState<Cell>();
  const now = lightingOf(view), chosen = picked && lampAt(now, picked), sizes = chosen ?? kept;
  function stop() {
    const something = !!pull || !!chosen;
    lead(undefined);
    pick(undefined);
    return something;
  }
  useEffect(() => { stop(); aim(undefined); }, [on, view.locationId, view.mapRevision]);
  const change = (make: (now: Lighting) => Lighting | undefined, key?: string) => closed ? say(closed) : queue.push(lightStep(scene, make, key));
  function put(at: Cell) {
    if (lampAt(now, at)) return pick(at);
    if (now.sources.length >= maxLights) return say(msg`Больше ${maxLights} источников света в сцене не помещается.`);
    change(now => withLamp(now, at, { at: { x: at.x, y: at.y }, bright: kept.bright, dim: kept.dim, ...(kept.sun && { sun: true }) }));
    if (!closed) pick(at);
  }
  function move(from: Cell, to: Cell) {
    if (sameCell(from, to)) return;
    if (lampAt(now, to)) return say(msg('В этой клетке уже есть свет.'));
    change(now => { const lamp = lampAt(now, from); return lamp && withLamp(now, from, { ...lamp, at: { x: to.x, y: to.y } }); });
    if (!closed) pick(to);
  }
  function size(next: Partial<Reach>) {
    const { bright, dim, sun } = fitted({ at: { x: 0, y: 0 }, ...sizes }, next), reach: Reach = { bright, dim, ...(sun && { sun }) };
    keep(reach);
    if (chosen) change(now => { const lamp = lampAt(now, chosen.at); return lamp && withLamp(now, chosen.at, { at: lamp.at, ...reach }); }, chosen.at.x + ',' + chosen.at.y);
  }
  const remove = () => { if (!chosen) return; change(now => withLamp(now, chosen.at, null)); pick(undefined); };
  const heroes = view.tokens.filter(t => t.kind === 'hero');
  return {
    buttons: [{ id: 'light', sign: 'light', name: msg('Свет и темнота'), hotkey: 'L' }], at: 'light',
    over: <><Lamps view={view} on chosen={chosen?.at} />{(pull ?? hint) && <CellMarks cells={[pull?.to ?? hint!]} look={pull && !sameCell(pull.from, pull.to) && lampAt(now, pull.to) ? 'hazard' : 'move'} />}</>,
    panel: <SidePanel className="prep-side" data-part="light" title={msg('Свет и темнота')}>
      <Segmented className="tb-two" data-part="ambient" label={msg('Освещение сцены')} layout="separate" value={now.ambient} options={ambients} onChange={ambient => change(now => now.ambient === ambient ? undefined : { ...now, ambient })} />
      <Tip>{now.ambient === 'sun' ? msg('На солнце светло, а вампирам, дроу и другим, кто его не терпит, оно вредит.') : isDay(now) ? msg('Сейчас светло, и лампы ничего не меняют. Они заметны в сумерках и в темноте. Солнечный свет действует и сейчас: он вредит тем, кто его не терпит.') : msg('В бою герои видят только освещённое и то, до чего хватает тёмного зрения. Стены свет останавливают. Вне боя карта видна вся: лишнее закройте туманом.')}</Tip>
      <Part title={chosen ? msg`Источник в ${coord(chosen.at)}` : msg('Новый источник')} data-part="lamp">
        <div className="prep-picks">{lights.map(({ id, name, bright, dim }) => <Pick key={id} data-id={id} on={sizes.bright === bright && sizes.dim === dim} hint={msg`${name}: ярко ${bright} фт, тускло до ${dim} фт`} onClick={() => size({ bright, dim })}>{name}</Pick>)}</div>
        <div className="tb-side-line"><span>{msg('Яркий')}</span><Stepper data-part="bright" label={msg('Яркий свет, футов')} value={sizes.bright} min={0} max={maxLightRange} by={5} show={feet(sizes.bright)} onChange={bright => size({ bright })} /></div>
        <div className="tb-side-line"><span>{msg('Тусклый до')}</span><Stepper data-part="dim" label={msg('Край тусклого света, футов')} value={sizes.dim} min={1} max={maxLightRange} by={5} show={feet(sizes.dim)} onChange={dim => size({ dim })} /></div>
        <Switch data-part="sun" on={!!sizes.sun} onChange={on => size({ sun: on || undefined })}>{msg('Солнечный свет')}</Switch>
        {chosen ? <ToolButton data-part="remove" variant="danger" sign="trash" hint={msg('Погасить и убрать')} hotkey="Del" onClick={remove}>{msg('Убрать')}</ToolButton>
          : <Tip>{msg('Нажмите клетку, чтобы поставить. Готовый источник можно нажать и перетащить.')}</Tip>}
      </Part>
      {now.sources.length > 0 && <Part title={msg`Источников: ${now.sources.length}`} data-part="lamps">
        <div className="prep-picks">{now.sources.map(({ at, bright, dim }) => <Pick key={at.x + ',' + at.y} on={!!chosen && sameCell(chosen.at, at)} hint={msg`${coord(at)}: ярко ${bright} фт, тускло до ${dim} фт`} onClick={() => pick(at)}>{coord(at)}</Pick>)}</div>
      </Part>}
      {heroes.length > 0 && <Part title={msg('Тёмное зрение')} data-part="darkvision">
        {heroes.map(({ id, name }) => {
          const own = now.darkvision[id], card = view.heroCards?.[id]?.darkvision ?? 0;
          return <div className="tb-side-line" key={id} data-id={id}><span>{name}</span>
            <Stepper label={msg`Тёмное зрение, ${name}`} value={own ?? card} own={own !== undefined} min={0} max={maxLightRange} by={5} show={feet(own ?? card)} onChange={feet => change(now => ({ ...now, darkvision: { ...now.darkvision, [id]: feet } }), 'see:' + id)} />
            {own !== undefined && <Button data-part="card" variant="secondary" onClick={() => change(({ darkvision: { [id]: was, ...darkvision }, ...now }) => ({ ...now, darkvision }))}>{msg('Как в листе')}</Button>}</div>;
        })}
        <Tip>{msg('Меняется только в этой сцене. Ноль: в темноте герой не видит.')}</Tip>
      </Part>}
    </SidePanel>,
    point: p => put(p.cell),
    drag(from, to, end) {
      const lamp = lampAt(now, from.cell);
      if (!lamp) { if (end && to !== from) put(to.cell); return; }
      lead(end || to === from ? undefined : { from: from.cell, to: to.cell });
      if (end && to !== from) move(from.cell, to.cell);
    },
    hover: p => aim(now => p && now && sameCell(now, p.cell) ? now : p?.cell),
    stop,
    key(key) {
      if (key !== 'Delete' || !chosen) return false;
      remove();
      return true;
    },
  };
}
