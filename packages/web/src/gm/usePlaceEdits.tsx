import { Button } from '@garizs/dnd-ui/Button';
import { SelectField } from '@garizs/dnd-ui/Fields';
import { Stepper } from '@garizs/dnd-ui/table/controls';
import type { DamageType } from '@garizs/dnd-core/items';
import { CellMarks, type CellLook } from '@garizs/dnd-ui/Field';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PlaceChange, PlaceView } from '@vtt/shared/table/field.ts';
import { defaultGrid, inBounds, sameCell, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { secretText } from '../table/battle-model.ts';
import type { StagePoint } from '../table/BattleField.tsx';
import { damageName } from '../table/damage-type.ts';
import { duration } from '../table/effect-display.ts';
import { msg } from '../table/i18n.ts';
import { brushCells, drawn, eraseChange, joined, moveChange, placeCommand, placesAt, type Brush } from './places.ts';
import { placeBeside, type Box } from './quick.ts';
import type { ToolPart } from './tool.ts';
import './gm-panels.css';

/* What can be done with a place that stands already: the tool of the fight and the usual map share it. */

/** What the panels of the fight leave free. */
function fightRoom(menu: HTMLElement): Box {
  const screen = menu.closest('.gm-screen'), tool = menu.closest('.gm-tool-panel')?.getBoundingClientRect(), journal = screen?.querySelector('.gm-side')?.getBoundingClientRect();
  return { left: (tool?.right ?? 0) + 10, top: 112, right: (journal?.left ?? innerWidth) - 10, bottom: innerHeight - 116 };
}

/** What can be done with the place that has been pressed, beside the cell of the press. The cards of the figures stand the same way. */
function PlaceMenu({ place, secret, at, size, room, disabled, rubbing, lit, onIgnite, onSupport, tokens, onTrigger, onRemove, onSecret, onRub, cell, onHit }: {
  place: PlaceView; /** Whom it is hidden from, in words. */ secret?: string; at: { x: number; y: number }; /** Points of the screen in a cell. */ size: number; room(menu: HTMLElement): Box; disabled: boolean; rubbing: boolean;
  tokens: View['tokens']; onTrigger(who: string): void;
  lit?: boolean; onIgnite(): void; onSupport(by: NonNullable<PlaceView['support']>): void;
  onRemove(): void; onSecret(): void; onRub(): void; /** The cell of the press: every piece of a wall has hit points of its own. */ cell: Cell; onHit(amount: number, type?: DamageType): void;
}) {
  const box = useRef<HTMLDivElement>(null), { name, note, left, body } = place, [amount, setAmount] = useState(10);
  const [who, setWho] = useState('');
  const hp = body?.pieces ? body.pieces.find(p => p.cells.some(c => sameCell(c, cell)))?.hp : body?.hp;
  useLayoutEffect(() => {
    const menu = box.current!;
    const { x, y } = placeBeside({ left: at.x, top: at.y, right: at.x + size, bottom: at.y + size }, { width: menu.offsetWidth, height: menu.offsetHeight }, room(menu));
    menu.style.setProperty('--gm-x', x + 'px');
    menu.style.setProperty('--gm-y', y + 'px');
  });
  return <div ref={box} className="gm-place-menu" data-part="place-menu" data-id={place.uid} role="group" aria-label={name}>
    <b>{name}</b>{secret && <small>{secret}</small>}
    {note && <p>{note}</p>}
    {left !== undefined && <p data-part="place-left">{msg`Осталось: ${duration(left)}`}</p>}
    {hp !== undefined && <>
      <p data-part="place-body">{body!.ac === undefined ? msg`Хиты ${hp}` : msg`Хиты ${hp} · КД ${body!.ac}`}</p>
      <div className="gm-place-buttons" role="group" aria-label={msg('Урон')}>
        <Stepper label={msg('Урон')} value={amount} min={1} max={999} disabled={disabled} onChange={setAmount} />
        <Button data-part="place-hit" disabled={disabled} onClick={() => onHit(amount)}>{msg('Урон')}</Button>
        {body!.weak?.map(type => <Button key={type} data-part="place-hit" data-id={type} disabled={disabled} onClick={() => onHit(amount, type)}>{damageName(type)} ×2</Button>)}
      </div>
    </>}
    {place.trigger && <div className="gm-place-buttons">
      <SelectField label={msg('Кто активирует')} value={who} onValueChange={setWho}>
        <option value="">{msg('Фигура')}</option>
        {tokens.filter(t => !t.away && !t.defeated && !t.ethereal).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </SelectField>
      <Button disabled={!who || disabled} onClick={() => onTrigger(who)}>{msg('Активировать')}</Button>
    </div>}
    {place.support && <div className="gm-place-buttons" role="group" aria-label={msg('Опора')}>
      {(['flat', 'anchored', 'loose'] as const).map(by => <Button key={by} disabled={disabled} pressed={place.support === by} onClick={() => onSupport(by)}>
        {by === 'flat' ? msg('На полу') : by === 'anchored' ? msg('Между опорами') : msg('Без опоры')}
      </Button>)}
    </div>}
    <div className="gm-place-buttons">
      {place.flammable && <Button disabled={disabled || lit} onClick={onIgnite}>{lit ? msg('Клетка горит') : msg('Поджечь клетку')}</Button>}
      <Button variant="danger" data-part="place-remove" disabled={disabled} onClick={onRemove}>{msg('Убрать')}</Button>
      <Button data-part="place-secret" disabled={disabled} onClick={onSecret}>{secret ? msg('Показать') : msg('Скрыть')}</Button>
      {drawn(place) && <Button data-part="place-rub" pressed={rubbing} onClick={onRub}>{msg('Стереть часть')}</Button>}
    </div>
  </div>;
}

type Draft = { look: CellLook; cells: Cell[] };
/** One drag from its press to its end. idle: given up in the middle, or there was nothing to pull. */
type Gesture = { from: StagePoint; act: 'draw' | 'rub' | 'move' | 'idle'; uid?: string; last: Cell; trail: Cell[] };
/** A change on its way, as it is counted from the view. */
type Sent = { make(view: View): PlaceChange | undefined; done?: (id?: string) => void; revision: number; /** It has really gone. */ out: boolean; again: boolean };
type Paint = (cells: Cell[]) => void;
const oneCell: Pick<Brush, 'shape' | 'size'> = { shape: 'cell', size: 5 };

/** Chooses a place, moves it, hides it, rubs it out. Whoever draws new ones gives paint: without it an empty cell is left alone. */
export function usePlaceEdits({ view, send, disabled, on, say, save }: Pick<ToolPart, 'view' | 'send' | 'disabled' | 'on' | 'say'> & {
  /** Another way to the table: a line of edits makes the change itself when its turn comes. */ save?(make: Sent['make'], done?: Sent['done']): void;
}, stroke = oneCell) {
  const [chosen, choose] = useState<{ uid: string; cell: Cell }>(), [rubbing, rub] = useState(false), [draft, draw] = useState<Draft>();
  const gesture = useRef<Gesture>(undefined), sent = useRef<Sent>(undefined);
  const { fieldRevision, grid = defaultGrid } = view, { shape } = stroke, find = (uid?: string, { field } = view) => field?.find(place => place.uid === uid);
  const picked = find(chosen?.uid), erasing = rubbing && !!picked && drawn(picked);

  function clear() {
    if (gesture.current) gesture.current.act = 'idle';
    draw(undefined);
    choose(undefined);
    rub(false);
  }
  useEffect(clear, [on, view.locationId, view.mapRevision]);
  // The place has gone, and what was being done with it too.
  useEffect(() => { if (chosen && !picked) { choose(undefined); rub(false); } }, [chosen, picked]);
  // A refusal comes without an answer of its own: the table is free again, and nobody has told of a success.
  useEffect(() => {
    const was = sent.current;
    if (!was) return;
    if (disabled) was.out = true;
    else {
      sent.current = undefined;
      // The places have changed while the stroke was drawn. It is counted anew and goes once more, but only once.
      if (was.out && !was.again && fieldRevision !== was.revision) commit(was.make, was.done, true);
    }
  });

  function commit(make: Sent['make'], done?: Sent['done'], again = false) {
    if (save) return save(make, done);
    if (disabled) return say(msg('Ждём ответа'));
    const change = make(view);
    if (!change) return;
    sent.current = { make, revision: view.fieldRevision ?? 0, out: false, again, ...(done && { done }) };
    send(placeCommand(view, change), id => {
      sent.current = undefined;
      // The first refusal has already been told about.
      if (again) say('');
      done?.(id);
    });
  }
  /** A circle stands on the crossing next to the pointer. */
  const goal = (p: StagePoint): Cell => shape === 'circle' ? { x: Math.round(p.x), y: Math.round(p.y) } : p.cell;
  const wipe = (uid: string, cells: Cell[]) => commit(now => { const place = find(uid, now); return place && eraseChange(place, cells); });

  function begin(from: StagePoint): Gesture {
    const start = { from, last: from.cell, trail: [] }, idle: Gesture = { ...start, act: 'idle' };
    if (from.shift || erasing) {
      const place = picked ? drawn(picked) ? picked : undefined : placesAt(view, from.cell).find(drawn);
      if (!place) say(picked ? msg('У этого места нельзя стереть клетки') : msg('Здесь нечего стирать'));
      return place ? { ...start, act: 'rub', uid: place.uid } : idle;
    }
    if (picked?.cells.some(cell => sameCell(cell, from.cell))) {
      if (picked.follows) say(msg('Это место идёт за хозяином'));
      return picked.follows ? idle : { ...start, act: 'move', uid: picked.uid };
    }
    choose(undefined);
    return { ...start, act: 'draw' };
  }
  /** What the stroke covers by now. A brush of one cell keeps everything it has passed. */
  function reached(g: Gesture, to: StagePoint): Cell[] {
    if (shape !== 'cell') return brushCells(view, stroke, g.from.cell, goal(to));
    g.trail = joined(g.trail, brushCells(view, stroke, g.last, to.cell));
    g.last = to.cell;
    return g.trail;
  }
  const show = (next?: Draft) => draw(now => now && next && now.look === next.look && now.cells.length === next.cells.length
    && now.cells.every((cell, i) => sameCell(cell, next.cells[i]!)) ? now : next);

  return {
    picked, erasing, commit, clear,
    /** The cells under the hand, for the layer of the map. What is rubbed out is bright on both screens. */
    under: draft && <div className="gm-place-draft"><CellMarks cells={draft.cells} look={draft.look} /></div>,
    /** Where the menu stands. */
    at: chosen && picked && !gesture.current ? chosen.cell : undefined,
    menu: (at: { x: number; y: number }, size: number, room: (menu: HTMLElement) => Box = fightRoom): ReactNode => picked && chosen && <PlaceMenu key={picked.uid} place={picked} tokens={view.tokens} secret={picked.secret && secretText(view, picked.known)} {...{ at, size, room, disabled }} rubbing={erasing}
      lit={picked.burning?.some(c => sameCell(c, chosen.cell))}
      onSupport={by => commit(() => ({ kind: 'support', uid: picked.uid, by }))}
      onTrigger={who => commit(() => ({ kind: 'trigger', uid: picked.uid, who }), clear)}
      onIgnite={() => commit(() => ({ kind: 'ignite', uid: picked.uid, at: chosen.cell }))}
      onRemove={() => commit(() => ({ kind: 'remove', uid: picked.uid }))} onSecret={() => commit(() => ({ kind: 'secret', uid: picked.uid, on: !picked.secret }))}
      cell={chosen.cell} onHit={(amount, type) => commit(() => ({ kind: 'hit', uid: picked.uid, at: chosen.cell, amount, ...(type && { type }) }))}
      onRub={() => rub(!rubbing)} />,
    /** false: there was nothing to press. */
    point(p: StagePoint, paint?: Paint): boolean {
      // A drag whose tool was put away in the middle has never told of its end.
      gesture.current = undefined;
      draw(undefined);
      const cells = brushCells(view, stroke, p.cell, goal(p));
      if (p.shift || erasing) {
        const { act, uid } = begin(p);
        if (act === 'rub') wipe(uid!, cells);
        return true;
      }
      const here = placesAt(view, p.cell);
      // The next press goes to the place under this one.
      if (here.length) choose({ uid: here[(here.findIndex(({ uid }) => uid === picked?.uid) + 1) % here.length]!.uid, cell: p.cell });
      else if (picked) choose(undefined);
      else if (paint) paint(cells);
      else return false;
      return true;
    },
    drag(from: StagePoint, to: StagePoint, end: boolean, paint?: Paint): boolean {
      const g = gesture.current?.from === from ? gesture.current : gesture.current = begin(from), { act, uid } = g;
      if (end) {
        gesture.current = undefined;
        draw(undefined);
      }
      if (act === 'idle' || end && to === from) return true;
      if (act === 'move') {
        const place = find(uid), change = place && moveChange(view, place, from.cell, to.cell);
        const moved = ({ x, y }: Cell) => ({ x: x + (change ? change.at.x - place!.at.x : 0), y: y + (change ? change.at.y - place!.at.y : 0) });
        if (!place) return true;
        if (!end) show({ look: 'jump', cells: place.cells.map(moved).filter(cell => inBounds(cell, grid)) });
        else if (change) commit(now => { const place = find(uid, now); return place && moveChange(now, place, from.cell, to.cell); }, () => choose({ uid: uid!, cell: moved(from.cell) }));
        return true;
      }
      if (act === 'draw' && !paint) return true;
      const cells = reached(g, to);
      if (!end) show({ look: act === 'rub' ? 'move' : 'hazard', cells });
      else if (act === 'rub') wipe(uid!, cells);
      else paint!(cells);
      return true;
    },
    /** drawing: an empty cell shows what would be put there. */
    hover(p: StagePoint | null, drawing = false) {
      // Over a place a press chooses it, and beside the chosen one lets it go: nothing is drawn then.
      const wiping = !!p && (p.shift || erasing), idle = !p || !wiping && (!drawing || !!picked || placesAt(view, p.cell).length > 0);
      show(idle ? undefined : { look: wiping ? 'move' : 'hazard', cells: brushCells(view, stroke, p.cell, goal(p)) });
    },
    /** One step back. false: there was nothing to give up. */
    stop(): boolean {
      const g = gesture.current;
      draw(undefined);
      if (g && g.act !== 'idle') g.act = 'idle';
      else if (erasing) rub(false);
      else if (picked) choose(undefined);
      else return false;
      return true;
    },
  };
}
