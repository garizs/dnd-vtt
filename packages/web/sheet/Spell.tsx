import { msg } from '../src/table/i18n.ts';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { catalog } from '@sheet/data/catalog';
import { ECONOMY_RU, spellEconomy } from '@sheet/rules/acts';
import { spellListKey } from '@sheet/rules/listedSpells';
import type { TableSpellProps } from '@sheet/table/bridge';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import type { CastRequest } from '@vtt/shared/table/casting.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { ru } from '../src/table/ru.ts';
import { operationId } from './operation.ts';
import { useSession } from './Session.tsx';
import { SpellMap, type SpellSelection } from './TableMap.tsx';
import { SpellDistance } from '../src/table/SpellDistance.tsx';
import { sheetRange } from './spellRange.ts';
import { visibleSpellTokens } from './spellTargets.ts';
import './Spell.css';

function cost({ access, result, source, sheet }: TableSpellProps) {
  const level = result.slot + msg(' ур.');
  if (access.resourceId) {
    const counter = sheet.resources.find(row => row.id === access.resourceId);
    return (counter?.unlimited ? msg('Без ограничений') : msg('Особое использование')) + ' · ' + level;
  }
  if (!result.spell.level) return msg('Заговор · без ячейки');
  switch (source?.kind) {
    case 'spellcasting': return msg('Ячейка ') + level;
    case 'pact': return msg('Ячейка договора ') + level;
    case 'mastery': return msg('Мастерство · без ячейки');
    case 'signature': return msg('Фирменное · одно использование без ячейки');
    default: return msg('Выберите источник');
  }
}

export function Spell(props: TableSpellProps) {
  const { view, send, error, disabled, images } = useSession();
  const { c, access, result, source } = props;
  const [sent, setSent] = useState<string>();
  const profile = view?.sheet;
  const me = view?.tokens.find(token => token.id === view.self && token.kind === 'hero');
  const slotRevision = me?.slots?.revision;
  if (!view?.locationId || view.paused || !me || !profile || profile.characterId !== c.id || slotRevision === undefined) {
    return <div className="warn-box table-spell" role="status">
      {error || (view?.paused ? ru.paused : msg('Дождитесь подтверждения героя и его ресурсов за столом.'))}
    </div>;
  }
  // If the socket closed after the server committed but before the ack, the
  // next snapshot is proof of the cast. Never offer to resend this draft.
  if (sent && profile.operation === sent) {
    return <div className="info-box table-spell" role="status">{msg('Стол подтвердил применение заклинания.')}</div>;
  }

  // Remount the private draft when the meaning of a target, source or slot changes.
  const key = JSON.stringify([view.locationId, view.art?.id, view.map, view.grid, me.id, c.id,
    profile.revision, slotRevision, spellListKey(access), source?.id, result.slot]);
  const submit = (value: SpellSelection, ritual: boolean, onAck: () => void) => {
    const request: CastRequest = {
      spellId: result.spell.id, classId: access.classId, resourceId: access.resourceId ?? null,
      source: ritual ? null : source?.id ?? null, ritual,
    };
    const operation = operationId();
    setSent(operation);
    send({
      type: 'cast', id: me.id, operation, revision: profile.revision,
      initiativeRevision: view.initiative?.revision ?? null, actionRevision: actionsOf(me).revision,
      slotRevision, request, targets: value.targets, area: value.area, label: result.spell.name,
      range: sheetRange(result.spell.range),
    }, onAck);
  };
  const unavailable = me.defeated ? msg('Герой повержен.') : incapacitated(me.movement?.conditions)
    ? ru.incapacitated : view.pendingMove?.id === me.id ? ru.pending : null;
  return <Draft key={key} {...props} view={view} images={images} disabled={disabled}
    error={error} unavailable={unavailable} submit={submit} />;
}

type DraftProps = TableSpellProps & {
  view: View; images: Map<string, string>; disabled: boolean; error: string; unavailable: string | null;
  submit: (selection: SpellSelection, ritual: boolean, onAck: () => void) => void;
};

function Draft(props: DraftProps) {
  const { view, images, disabled, error, unavailable, result, access, ritual, c, onClose, submit } = props;
  const [value, setValue] = useState<SpellSelection>({ targets: [] });
  // An ack for a dismissed card must not close a newer one.
  const close = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    close.current = onClose;
    return () => { close.current = undefined; };
  }, [onClose]);

  const { spell } = result;
  const { economy } = spellEconomy(spell.cast);
  const combat = !!view.initiative;
  const blocked = combat && economy === 'passive' ? msg('Долгое наложение доступно вне боя.') : props.blocked;
  const ritualBlocked = combat ? msg('Завершить ритуал можно вне боя.') : ritual?.blocked;
  const replacing = spell.conc && c.concentration && catalog.spells[c.concentration];
  const tokens = useMemo(() => visibleSpellTokens(view), [view]);
  const targets = tokens.filter(token => value.targets.includes(token.id));
  const actor = view.tokens.find(t => t.id === view.self);
  const range = sheetRange(spell.range);
  const locked = disabled || !!unavailable || targets.length !== value.targets.length;
  const cast = (asRitual: boolean) => {
    if (locked || (asRitual ? !ritual || ritualBlocked : access.ritualOnly || blocked)) return;
    submit(value, asRitual, () => close.current?.());
  };

  return <section className="table-spell" aria-label={msg("Применение за столом")}>
    <SpellMap view={view} images={images} disabled={disabled} range={range}
      value={value} onChange={setValue} aoe={spell.aoe} />
    <div className="table-spell-controls">
      {actor && <SpellDistance actor={actor} targets={targets} origin={value.area?.origin}
        range={range} alternating={view.alternating} />}
      {!value.area && !targets.length && <div className="tip" role="status">{msg('Без целей на карте')}</div>}
      {replacing && <div className="warn-box">{msg('Концентрация на «')}{replacing.name}{msg('» закончится.')}</div>}
      {error && <div className="bad-box" role="alert">{error}</div>}
      {unavailable && <div className="warn-box" role="status">{unavailable}</div>}
      {disabled && !error && <div className="tip" role="status">{msg('Ждём ответа стола…')}</div>}
      {!access.ritualOnly && <>
        <div className="info-box" aria-live="polite">
          {combat && economy !== 'passive' && <>{ECONOMY_RU[economy]} · </>}{cost(props)}
        </div>
        <button type="button" className="primary" data-testid="sheet-cast"
          disabled={locked || !!blocked} onClick={() => cast(false)}>{msg('Применить за столом')}</button>
        {blocked && <div className="tip" role="status">{blocked}</div>}
      </>}
      {ritual && <>
        {/* PHB 2014 pp. 201–202. The sheet supplies the base-level ritual result. */}
        <div className="tip">{ritualBlocked ||
          msg`Нажмите после наложения с концентрацией · ${ritual.result.spell.cast} + 10 минут · ${ritual.result.slot} ур.`}</div>
        <button type="button" data-testid="sheet-ritual" disabled={locked || !!ritualBlocked}
          onClick={() => cast(true)}>{msg('Завершить ритуал · без ячейки')}</button>
      </>}
      <button type="button" className="ghost" data-testid="sheet-cast-cancel" onClick={onClose}>
        {msg('Отменить выбор')}
      </button>
    </div>
  </section>;
}
