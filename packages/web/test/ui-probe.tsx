// One set of shared components for spikes/server/ui-e2e.ts: on the page of the sheet, at the
// table and inside the TV frame. It is not a part of the product, the build takes only table.html.
//
// Everything that belongs to the table loads inside its own branch. An import at the top would
// bring the styles of the table to the page of the sheet, and the table would be compared to itself.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ActionButton, Pips } from '@garizs/dnd-ui/ActionButton';
import { Button } from '@garizs/dnd-ui/Button';
import { SlotPrice } from '@garizs/dnd-ui/Cost';
import { SaveDC } from '@garizs/dnd-ui/Dice';
import { setArtSource } from '@garizs/dnd-ui/drawings';
import { HeroBadge, HpBar } from '@garizs/dnd-ui/Face';
import { Field, RouteLayer } from '@garizs/dnd-ui/Field';
import { CheckboxField, Counter, SelectField, TextField } from '@garizs/dnd-ui/Fields';
import { MechanicCard, MechanicRow } from '@garizs/dnd-ui/Mechanics';
import type { DieFace, EffectPart, Price, RollView } from '@garizs/dnd-ui/model';
import { RollOutcome } from '@garizs/dnd-ui/Outcomes';
import type { ActionTile, Health, TokenView } from '@garizs/dnd-ui/play';
import { VersusPlate } from '@garizs/dnd-ui/Prompt';
import { DiceRow } from '@garizs/dnd-ui/RolledDice';
import { Token } from '@garizs/dnd-ui/Token';
import { testId } from '@vtt/shared/table/test-ids.ts';

type Measure = { path: string; tag: string; box: [number, number, number, number]; style: Record<string, string> };
declare global { interface Window { uiProbe(): Measure[] } }

const fireball = { art: 'spell:fireball', title: 'Огненный шар' };
const fire: EffectPart[] = [{ formula: '8d6', type: 'fire' }];
const castPrice: Price = { kind: 'all', prices: [{ kind: 'action', text: 'Действие' }, { kind: 'slot', level: 3 }] };
const kiPrice: Price = { kind: 'resource', id: 'ki', art: 'resource:ki', name: 'Ци', mark: 'drop', n: 2 };
const damage: DieFace[] = [{ d: 6, v: 4 }, { d: 6, v: 2 }];
const check: RollView = {
  label: 'Проверка Ловкости', dice: 'к20: 14 и 3', total: 17, check: true,
  parts: [{ label: 'к20', value: 14 }, { label: 'Ловкость', value: 3 }],
  faces: [{ d: 20, v: 14 }, { d: 20, v: 3, dropped: true }],
};

const health: Health = { kind: 'exact', current: 21, max: 24, temp: 5 };
const dagger: ActionTile = { key: 'dagger', name: 'Кинжал', art: 'item:dagger', cost: 'action', pool: { left: 1, max: 2, look: 'dot' } };
const tokens: TokenView[] = [
  { id: 'wolf', name: 'Волк', art: 'beast:wolf', tag: '1', color: '#f6b967', side: 'enemy', at: { x: 0, y: 0 }, health: { kind: 'share', share: 0.4 }, mark: 'target' },
  { id: 'norin', name: 'Норин', color: '#d9b3ff', side: 'party', at: { x: 3, y: 1 }, health: { kind: 'exact', current: 0, max: 51 }, fate: 'down' },
];

let block: HTMLElement | null = null;
const nothing = () => {};
const half = { width: 414, maxWidth: '100vw' };

function Probe() {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(2);
  // The width is fixed, so that a wide page and the TV frame lay it out like a phone. Only a narrower phone shrinks it.
  // On a wide page the halves stand side by side: the TV frame cuts whatever is below its 1080 points.
  return <div ref={node => { block = node; }} data-testid={testId('ui-probe')}
    style={{ position: 'absolute', inset: '0 auto auto 0', display: 'flex', flexWrap: 'wrap', width: 828, maxWidth: '100vw', background: 'var(--bg)' }}>
    <div style={half}>
      <Button data-testid={testId('ui-probe-open')} onClick={() => setOpen(true)}>Открыть карточку</Button>
      <MechanicRow kind="spell" {...fireball} effects={fire} price={castPrice} onTap={nothing} onInfo={nothing}/>
      <MechanicRow kind="ability" art="feature:flurry-of-blows" title="Шквал ударов с оглушением и толчком на пятнадцать футов"
        reason="Сначала действие «Атака»" price={kiPrice} onTap={nothing} onInfo={nothing}/>
      <RollOutcome roll={check} animate={false} landed land={nothing}/>
      <DiceRow faces={damage} animate={false} defaultType="fire"/>
      <SaveDC ability="ЛОВ" dc={15}/>
      <SlotPrice slot={{ source: 'spell', level: 3, left: 2, max: 3 }} mode="stock"/>
      <SlotPrice slot={{ source: 'pact', level: 2, left: 1, max: 2 }} mode="stock"/>
      <div>
        <Button variant="primary">Применить</Button>
        <Button variant="secondary">Отмена</Button>
        <Button variant="danger">Удалить</Button>
      </div>
      <TextField label="Имя" defaultValue="Мира"/>
      <CheckboxField label="Надето" defaultChecked/>
      <SelectField label="Ячейка" defaultValue="3">
        <option value="3">III уровень</option>
        <option value="4">IV уровень</option>
      </SelectField>
      <Counter label="Стрелы" value={count} max={5} onChange={setCount}/>
      <h2>Огонь и лёд</h2>
      <p>Огонь охватывает <b>каждое существо</b> в сфере.</p>
      <small>Радиус 20 футов</small>
      <label>Подпись поля</label>
      <MechanicCard open={open} onClose={() => setOpen(false)} kind="spell" mode="read" {...fireball}
        subtitle="Воплощение · III" effects={fire} price={castPrice}/>
    </div>
    <div style={half}>
      {/* The badge finds its own corner of the screen, here it gets one. */}
      <div style={{ position: 'relative', height: 64 }}><HeroBadge name="Мира" art="badge:evocation" health={health} ac={15}/></div>
      <HpBar health={health}/>
      <div style={{ display: 'flex', gap: 20, padding: 16 }}>
        <ActionButton tile={dagger} size={54} onTap={nothing}/>
        <ActionButton tile={dagger} size={78} main onTap={nothing}/>
        <Pips label="Ци" pool={{ left: 3, max: 5, look: 'drop' }}/>
      </div>
      <Field cols={4} rows={2}>
        <RouteLayer route={{ path: [{ x: 3.5, y: 1.5 }, { x: 1.5, y: 1.5 }, { x: 1.5, y: 0.5 }], tone: 'safe' }}/>
        {tokens.map(token => <Token key={token.id} token={token}/>)}
      </Field>
      <div style={{ position: 'relative', height: 90 }}>
        <VersusPlate question={{ kind: 'hit', total: 16, ac: 13 }} answer={{ key: 'shield', label: 'Щит', art: 'spell:shield', reaction: true, price: { kind: 'slot', level: 1 }, ac: 18 }}/>
      </div>
    </div>
  </div>;
}

const measured = [
  'font-family', 'font-size', 'font-weight', 'line-height', 'color', 'background-color',
  'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius',
  'padding', 'margin', 'display', 'gap', 'min-height', 'opacity',
];

/** Every element of the set and of the open card, wherever they are mounted: the TV frame has a document of its own. */
window.uiProbe = () => {
  if (!block) throw Error('Набор компонентов ещё не нарисован');
  const page = block.ownerDocument, view = page.defaultView!, start = block.getBoundingClientRect();
  const round = (value: number) => Math.round(value * 10) / 10;
  function measure(element: Element, path: string): Measure[] {
    const box = element.getBoundingClientRect(), style = view.getComputedStyle(element);
    return [{
      path, tag: element.localName,
      box: [round(box.left - start.left), round(box.top - start.top), round(box.width), round(box.height)],
      style: Object.fromEntries(measured.map(name => [name, style.getPropertyValue(name)])),
    }, ...Array.from(element.children).flatMap((child, i) => measure(child, `${path} > ${child.localName}:${i + 1}`))];
  }
  const card = page.querySelector('dialog[data-ui]');
  return [...measure(block, 'набор'), ...card ? measure(card, 'окно') : []];
};

const host = new URLSearchParams(location.search).get('host');
const root = createRoot(document.getElementById('root')!);
if (host === 'sheet') {
  setArtSource('/sheet/assets/');
  root.render(<Probe/>);
} else if (host === 'table' || host === 'tv') {
  // The whole screen of the table comes first with all its styles, as in the product.
  await import('../src/table/App.tsx');
  const { TableUi } = await import('../src/table/Ui.tsx');
  const { PreviewFrame } = await import('../src/table/PreviewFrame.tsx');
  const set = <TableUi><Probe/></TableUi>;
  // The screen around the frame has a border of 1 px and the ratio 16:9. At this width 1920 × 1080 is left inside.
  root.render(host === 'table' ? set : <div style={{ width: 1920 }}><PreviewFrame>{set}</PreviewFrame></div>);
} else throw Error('Нет такой страницы: ' + host);
