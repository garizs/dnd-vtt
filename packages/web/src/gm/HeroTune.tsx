import { Button } from '@garizs/dnd-ui/Button';
import { Part, Tip } from '@garizs/dnd-ui/table/EditorPanels';
import { Stepper, ToolButton, TwoStep } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useState, type ReactNode } from 'react';
import { speedsOf, type MovementSpeeds } from '@vtt/shared/table/movement-speed.ts';
import { defaultReach, exampleSpeed, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { slotLevels, slotLimit } from '@vtt/shared/table/slots.ts';
import { FacePart, feet, ShapePart } from '../prep/FigureParts.tsx';
import { openPrepAfter } from '../prep/address.ts';
import { factsStep } from '../prep/figure-edits.ts';
import { Typed } from '../prep/tools/Typed.tsx';
import { msg } from '../table/i18n.ts';
import { modeNames } from '../table/movement-modes.ts';
import { ru } from '../table/ru.ts';
import { factsCommand, hasSheet, inFog, shapeCommand, slotCommands, slotMaxCommand, slotsBack, speedCommand } from './tune.ts';

type Tune = { view: View; token: Token; disabled: boolean; onSend(commands: Command[]): void; onClose(): void };
const extra = ['fly', 'swim', 'climb', 'burrow'] as const satisfies readonly (keyof MovementSpeeds)[];
const circle = (level: number) => msg`${level} круг`;

/** What lies on the figure, one eye each: whether the players see it. */
function Effects({ token, disabled, run }: { token: Token; disabled: boolean; run(...commands: Command[]): void }) {
  const rows = token.effects ?? [];
  return rows.length > 0 && <Part title={msg('Наложения')} data-part="effects">
    {rows.map(({ uid, name, hide }) => {
      const hidden = hide === 'gm';
      return <div key={uid} className="tb-side-line" data-id={uid}><span>{name}{hidden && <small> · {msg('скрыто от игроков')}</small>}</span>
        <ToolButton sign={hidden ? 'eye-off' : 'eye'} pressed={!hidden} disabled={disabled} hint={(hidden ? msg('Показать игрокам') : msg('Скрыть от игроков')) + ': ' + name}
          onClick={() => run({ type: 'effect', change: { kind: 'hide', uid, hidden: !hidden } })} /></div>;
    })}
  </Part>;
}

/** The rare things about a hero, under his face in the card: the slots, the numbers nobody but the GM keeps, the figure. */
export function HeroTune({ view, token, disabled, onSend, onClose }: Tune): ReactNode {
  const [open, setOpen] = useState(false), [error, fail] = useState(''), sheet = hasSheet(view, token), speeds = speedsOf(token), levels = token.slots?.levels ?? [], back = slotsBack(token);
  // A picture is read for a while, and the answer to the last command may still be on its way.
  const run = (...commands: Command[]) => { fail(''); if (!disabled) onSend(commands); };
  const number = (label: string, value: number, onChange: (value: number) => void, part: string, none = false) => <div key={part} className="tb-side-line"><span>{label}</span>
    <Stepper data-part={part} label={label + msg(', футов')} value={value} min={0} max={999} by={5} disabled={disabled} show={none && !value ? '—' : feet(value)} onChange={onChange} /></div>;
  return <div className="gm-tune" data-part="tune">
    {inFog(view, token) && <p role="status" data-part="fogged">{msg('Герой под туманом: игрок не видит карту. Откройте все клетки фигуры или передвиньте её.')}</p>}
    <Effects {...{ token, disabled, run }} />
    {levels.length > 0 && <Part title={msg('Ячейки')} data-part="slots">
      {levels.map(({ level, current, max }) => <div key={level} className="tb-side-line"><span>{circle(level)}</span>
        <Stepper data-id={String(level)} label={msg`Ячейки, ${level} круг`} value={current} min={0} max={max} disabled={disabled} show={msg`${current} из ${max}`} onChange={left => run(...slotCommands(token, level, left))} /></div>)}
      {back && <Button data-part="slots-back" variant="secondary" disabled={disabled} onClick={() => run(back)}><Sign id="refresh" size={16} />{msg('Вернуть все ячейки')}</Button>}
    </Part>}
    <ToolButton data-part="tune-open" sign="edit" hint={sheet ? msg('Размер на карте, сторона, поворот, эмблема') : msg('Имя, портрет, скорости, ячейки, размер')} expanded={open} onClick={() => setOpen(!open)}>{msg('Настроить')}</ToolButton>
    {error && <p role="alert">{error}</p>}
    {open && <>
      {!sheet && <>
        <Typed data-part="name" label={msg('Имя на столе')} value={token.name} max={32} wrong={text => text.trim() ? undefined : msg('Без имени нельзя.')} onSave={name => run(factsCommand(token, { name }))} />
        <Part title={msg('Скорости')} data-part="speeds">
          {number(modeNames.walk, token.movement?.speed ?? exampleSpeed, speed => run(factsCommand(token, { speed })), 'walk')}
          {extra.map(mode => number(modeNames[mode], speeds[mode] ?? 0, feet => run(speedCommand(view, token, mode, feet)), mode, true))}
          {number(msg('Досягаемость'), token.reach ?? defaultReach, reach => run(factsCommand(token, { reach })), 'reach')}
        </Part>
        <Part title={msg('Сколько ячеек всего')} data-part="slot-limits">
          <div className="gm-tune-slots">{Array.from({ length: slotLevels }, (_, i) => {
            const level = i + 1, max = levels.find(row => row.level === level)?.max ?? 0;
            return <div key={level} className="tb-side-line"><span>{circle(level)}</span><Stepper data-id={String(level)} label={msg`Ячеек всего, ${level} круг`} value={max} min={0} max={slotLimit} disabled={disabled}
              show={max || '—'} onChange={next => run(slotMaxCommand(token, level, next))} /></div>;
          })}</div>
        </Part>
      </>}
      {token.away ? <Tip>{msg('Героя нет на карте.')}</Tip> : <ShapePart token={token} onShape={change => {
        const command = shapeCommand(view, token, change);
        if (typeof command === 'string') fail(command); else run(command);
      }} />}
      {!sheet && <FacePart token={token} onFacts={facts => run(factsCommand(token, facts))} onFail={fail} />}
      <TwoStep data-part="hero-remove" sign="trash" hint={msg('Удалить героя из кампании насовсем. Его телефон отключится от стола')} ask={msg`Нажмите ещё раз, чтобы удалить героя: ${token.name}`}
        disabled={disabled} onConfirm={() => { run({ type: 'remove', id: token.id }); onClose(); }}>{ru.remove}</TwoStep>
    </>}
  </div>;
}

/** What the GM has written down about this very figure, and the way to everything else about it. */
export function MobTune({ view, token, disabled, onSend, onClose, prep }: Tune & { /** There is a preparation to go to. */ prep: boolean }): ReactNode {
  const { id } = token;
  return <div className="gm-tune" data-part="tune">
    <Effects {...{ token, disabled }} run={(...commands) => onSend(commands)} />
    <Typed key={id} area data-part="note" label={msg('Заметка мастера')} value={token.stats?.note ?? ''} max={400} onSave={note => {
      const command = factsStep('', id, { note }).ask(view);
      if (command && typeof command !== 'string') onSend([command]);
    }} />
    {prep && <ToolButton data-part="tune-open" sign="edit" disabled={disabled} hint={msg('Имя, портрет, размер, поворот, группа и что видят игроки')} onClick={() => {
      openPrepAfter({ page: 'scene', scene: view.locationId, figure: id });
      onClose();
    }}>{msg('Настроить фигуру')}</ToolButton>}
  </div>;
}
