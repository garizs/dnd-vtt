import { msg } from './i18n.ts';
import { useState } from 'react';
import { Minus, Moon, Pencil, Plus, Sparkles } from 'lucide-react';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { configureSlots, slotLevels, slotLimit, type SlotChange } from '@vtt/shared/table/slots.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Send } from './connection.ts';
import { GuestWindow } from './GuestWindow.tsx';
import './slots.css';

type Props = { token: Token; send: Send; disabled: boolean; error: string };
type Draft = { kind: 'set'; revision: number; fields: string[] } | { kind: 'rest'; revision: number };

function edit(token: Token): Draft {
  const fields = Array.from({ length: slotLevels }, (_, i) =>
    token.slots?.levels.find(row => row.level === i + 1)?.max.toString() ?? '');
  return { kind: 'set', revision: token.slots?.revision ?? 0, fields };
}

export function Slots(props: Props) {
  const [open, setOpen] = useState(false);
  const { token, disabled } = props;
  if (token.kind !== 'hero') return null;
  const levels = token.slots?.levels ?? [];
  const remaining = levels.reduce((count, row) => count + row.current, 0);
  const total = levels.reduce((count, row) => count + row.max, 0);
  const label = msg`Ячейки заклинаний · ${token.name} · ${total ? msg`${remaining} из ${total}` : msg('Настроить')}`;
  return <>
    <button type="button" className="slots-button" disabled={disabled} onClick={() => setOpen(true)}
      data-testid={testId('slots-button')} data-token-id={token.id} aria-label={label} title={label} aria-haspopup="dialog">
      <Sparkles aria-hidden="true" />
      {total ? <span>{msg('Ячейки') + ' '}{remaining}/{total}</span> : <span className="slots-empty">{msg('Ячейки')}</span>}
    </button>
    {open && <SlotDialog key={token.id} {...props} close={() => setOpen(false)} />}
  </>;
}

function SlotDialog({ token, send, disabled, error, close }: Props & { close: () => void }) {
  const levels = token.slots?.levels ?? [];
  const revision = token.slots?.revision ?? 0;
  const [draft, setDraft] = useState<Draft | undefined>(() => levels.length ? undefined : edit(token));
  const conflict = draft && draft.revision !== revision;
  const limits = draft?.kind === 'set' ? draft.fields.map(Number) : [];
  const preview = configureSlots(levels, limits);
  const changed = preview.length !== levels.length ||
    preview.some((row, i) => row.level !== levels[i]?.level || row.max !== levels[i]?.max);

  function apply(change: SlotChange) {
    if (disabled || conflict) return;
    send({ type: 'slots', id: token.id, revision, change }, () => {
      if (change.kind === 'set' && !preview.length) close();
      else setDraft(undefined);
    });
  }

  return <GuestWindow title={msg("Ячейки заклинаний")} close={close}>
    <div className="slots-editor" data-testid={testId('slots-dialog')}>
      <strong><Sparkles aria-hidden="true" />{token.name}</strong>
      {conflict ? <>
        <p role="alert">{msg('Ячейки изменились на другом устройстве. Проверьте новые значения.')}</p>
        <button type="button" disabled={disabled} onClick={() => setDraft(edit(token))}>{msg('Обновить данные')}</button>
      </> : draft?.kind === 'set' ? <form onSubmit={event => {
        event.preventDefault();
        if (changed) apply({ kind: 'set', limits });
      }}>
        <p>{msg('Введите максимумы из листа героя. Оставьте поле пустым, если ячеек этого круга нет.')}</p>
        <div className="slots-limits">
          {draft.fields.map((value, index) => <label key={index}>{msg`${index + 1} круг`}
            <input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={String(slotLimit).length}
              data-testid={testId(`slots-limit-${index + 1}`)} value={value} placeholder="—" disabled={disabled}
              onChange={event => {
                const next = event.target.value;
                if (/^\d*$/.test(next)) setDraft({ ...draft, fields: draft.fields.with(index, next) });
              }} />
          </label>)}
        </div>
        {!!levels.length && <small>{msg('Расход сохраняется. После изменения останется ')}{preview.length
          ? preview.map(row => msg`${row.level} круг · ${row.current}/${row.max}`).join(', ') : msg('0 ячеек')}.</small>}
        <button className={preview.length || !changed ? 'primary' : 'danger'} data-testid={testId('slots-save')}
          disabled={disabled || !changed} type="submit">{preview.length || !changed ? msg('Сохранить') : msg('Убрать все ячейки')}</button>
        {!!levels.length && <button type="button" className="plain" onClick={() => setDraft(undefined)}>{msg('Отмена')}</button>}
      </form> : draft?.kind === 'rest' ? <>
        <p>{msg('Восстановить все потраченные ячейки после долгого отдыха?')}</p>
        <button className="primary" type="button" data-testid={testId('slots-confirm')}
          disabled={disabled} onClick={() => apply({ kind: 'restoreAll' })}>{msg('Восстановить все')}</button>
        <button type="button" className="plain" onClick={() => setDraft(undefined)}>{msg('Отмена')}</button>
      </> : <>
        <div className="slots-rows">
          {levels.map(({ level, current, max }) => <div className="slots-level" key={level}>
            <span>{msg`${level} круг`}</span>
            <button type="button" aria-label={msg`Потратить ячейку ${level} круга`} disabled={disabled || !current}
              data-testid={testId(`slots-spend-${level}`)} onClick={() => apply({ kind: 'spend', level })}><Minus /></button>
            <span aria-live="polite" data-testid={testId(`slots-count-${level}`)}><strong>{current}</strong>/{max}</span>
            <button type="button" aria-label={msg`Вернуть ячейку ${level} круга`} disabled={disabled || current === max}
              data-testid={testId(`slots-restore-${level}`)} onClick={() => apply({ kind: 'restore', level })}><Plus /></button>
          </div>)}
        </div>
        {levels.some(row => row.current < row.max) && <button type="button" disabled={disabled}
          data-testid={testId('slots-restore-all')} onClick={() => setDraft({ kind: 'rest', revision })}><Moon />{msg('Восстановить все')}</button>}
        <button type="button" data-testid={testId('slots-edit')} className="plain" disabled={disabled}
          onClick={() => setDraft(edit(token))}><Pencil />{msg('Настроить максимумы')}</button>
      </>}
      {error && !conflict && <small role="alert">{error}</small>}
    </div>
  </GuestWindow>;
}
