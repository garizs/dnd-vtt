import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { DiceModeChoice } from '@garizs/dnd-ui/DiceEntry';
import { TextField } from '@garizs/dnd-ui/Fields';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useState, type FormEvent } from 'react';
import { formulaLimit, parseFormula, type RollMode } from '@vtt/shared/table/dice.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { description, participant, quickDice, rollModes } from '../table/Dice.tsx';
import { msg } from '../table/i18n.ts';
import { chaseCommand, chaseOf, chases } from './chase.ts';
import { offStage, type GmTool, type ToolPart } from './tool.ts';
import './gm-panels.css';

/** Free dice of the GM, who throws for the mobs and who strikes after those who leave. */
export function useDiceTool({ view, send, disabled, say }: ToolPart): GmTool | undefined {
  const [formula, write] = useState(msg('1к20')), [mode, setMode] = useState<RollMode>('normal'), [open, show] = useState(false);
  if (view.fieldRevision === undefined) return;
  const parsed = parseFormula(formula), closed = offStage(view) ?? (view.curtain ? msg('Сначала верните карту') : undefined), shown = open && !closed;
  const { rolls = [], pendingMove } = view;

  function ask(cmd: Command) {
    if (disabled) say(msg('Ждём ответа'));
    else send(cmd);
  }
  const roll = (formula: string, mode: RollMode = 'normal') => ask({ type: 'roll', visibility: shown ? 'public' : 'gm', roll: { kind: 'digital', formula, mode } });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (parsed) roll(formula, parsed.singleD20 ? mode : 'normal');
  }

  return {
    id: 'dice', sign: 'dice', name: msg('Кубики'), hotkey: 'G', blocked: view.paused ? msg('Сначала верните карту') : undefined,
    panel: <div className="gm-places" data-part="dice">
      <div className="gm-dice-quick" role="group" aria-label={msg('Бросить сразу')}>
        {quickDice.map(sides => <Button key={sides} data-sides={sides} disabled={disabled} onClick={() => roll('1d' + sides)}>{msg`к${sides}`}</Button>)}
      </div>
      <form className="gm-dice-form" onSubmit={submit} onKeyDown={event => {
        // The field gives the keys back to the screen, and the next press puts the tool away.
        if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); (event.target as HTMLElement).blur(); }
      }}>
        <TextField label={msg('Формула')} autoComplete="off" spellCheck={false} maxLength={formulaLimit} placeholder={msg('1к20+5 или 2к6+1к4')} value={formula} onValueChange={write} />
        <Button type="submit" variant="primary" data-part="dice-roll" disabled={disabled || !parsed}>{msg('Бросить')}</Button>
      </form>
      {!!formula.trim() && !parsed && <p role="alert">{msg('Например, 2к6 + 3')}</p>}
      {parsed?.singleD20 && <Segmented label={msg('Режим броска к20')} layout="separate" value={mode} onChange={setMode}
        options={(Object.keys(rollModes) as RollMode[]).map(value => ({ value, label: rollModes[value] }))} />}
      <Segmented label={msg('Кто увидит результат')} layout="separate" value={shown ? 'public' : 'gm'} onChange={value => show(value === 'public')}
        options={[{ value: 'gm', label: msg('Только мне') }, { value: 'public', label: msg('Всем'), disabled: !!closed, ...(closed && { title: closed }) }]} />
      {rolls.length > 0 && <ol className="gm-dice-last" aria-label={msg('Последние броски')} aria-live="polite">
        {rolls.slice(0, 3).map(roll => <li key={roll.id} data-id={roll.id}>
          <b>{roll.total}</b><span>{participant(view, roll)}</span><small>{description(roll)}</small>
          {roll.visibility === 'gm' && <i title={msg('Тайно')}><Sign id="eye-off" size={16} /></i>}
        </li>)}
      </ol>}
      <h3>{msg('Кто бросает за мобов')}</h3>
      <DiceModeChoice mode={view.mobDice ?? 'table'} onChange={dice => ask({ type: 'mobDice', dice })} />
      <h3>{msg('Удары вслед')}</h3>
      <Segmented label={msg('Удары вслед')} layout="separate" value={chaseOf(view)} disabled={disabled || !!pendingMove} onChange={by => ask(chaseCommand(by))} options={chases} />
      {pendingMove && <p>{msg('Сначала перемещение')}</p>}
    </div>,
  };
}
