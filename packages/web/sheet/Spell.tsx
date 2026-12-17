import { msg } from '../src/table/i18n.ts';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { catalogFor } from '@sheet/data/personal';
import { ECONOMY_RU, spellEconomy } from '@sheet/rules/acts';
import { spellListKey } from '@sheet/rules/listedSpells';
import type { TableSpellProps } from '@sheet/table/bridge';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { canPlace, clearPath } from '@vtt/shared/table/effect-path.ts';
import { spellRule } from '@vtt/shared/table/combat-spells.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import type { CastRequest } from '@vtt/shared/table/casting.ts';
import type { Resolution, View } from '@vtt/shared/table/protocol.ts';
import { ru } from '../src/table/ru.ts';
import { operationId } from './operation.ts';
import { useSession } from './Session.tsx';
import { SpellMap, type SpellSelection } from './TableMap.tsx';
import { SpellDistance } from '../src/table/SpellDistance.tsx';
import { sheetRange } from './spellRange.ts';
import { originDistance, targetDistance, visibleSpellTokens } from './spellTargets.ts';
import { AimDialog, RollOptions } from './AimDialog.tsx';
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
  const submit = (value: SpellSelection, ritual: boolean, onAck: () => void, resolve?: Resolution) => {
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
      range: sheetRange(result.spell.range), resolve,
    }, onAck);
  };
  const unavailable = me.defeated ? msg('Герой повержен.') : incapacitated(me.movement?.conditions)
    ? ru.incapacitated : view.pendingMove?.id === me.id ? ru.pending : null;
  return <Draft key={key} {...props} view={view} images={images} disabled={disabled}
    error={error} unavailable={unavailable} submit={submit} />;
}

type DraftProps = TableSpellProps & {
  view: View; images: Map<string, string>; disabled: boolean; error: string; unavailable: string | null;
  submit: (selection: SpellSelection, ritual: boolean, onAck: () => void, resolve?: Resolution) => void;
};

function Draft(props: DraftProps) {
  const { view, images, disabled, error, unavailable, result, access, ritual, c, onClose, submit } = props;
  const [value, setValue] = useState<SpellSelection>({ targets: [] });
  const [expanded, expand] = useState(false);
  const [auto, setAuto] = useState(true);
  const [roll, setRoll] = useState<Resolution>({ mode: 'normal' });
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
  const replacing = spell.conc && c.concentration && catalogFor(c).spells[c.concentration];
  const tokens = useMemo(() => visibleSpellTokens(view), [view]);
  const targets = tokens.filter(token => value.targets.includes(token.id));
  const actor = view.tokens.find(t => t.id === view.self);
  const rule = spellRule(spell.id);
  const range = rule?.range ?? sheetRange(spell.range);
  const locked = disabled || !!unavailable || targets.length !== value.targets.length;
  const distant = actor && (value.area ? originDistance(actor, value.area.origin, range, view.alternating).distant
    : targets.some(t => targetDistance(actor, t, range, view.alternating).distant));
  const aimed = !!(actor && (value.area || targets.length));
  const obstacle = actor && (value.area ? !canPlace(view, actor, value.area) : targets.some(t => !clearPath(view, actor, t)));
  const shapeMismatch = rule?.area && (!value.area || rule.area.kind !== value.area.kind
    || rule.area.size !== value.area.size || (rule.area.width && rule.area.width !== value.area.width));
  const gap = rule?.targetGap;
  const issue = distant ? msg('Вне дальности. Измените цель или согласуйте с мастером.')
    : obstacle ? msg('На пути преграда. Измените цель или начало области.')
    : spell.id === 'hellish-rebuke' && targets.some(t => t.id === actor?.id) ? msg('Выберите существо, которое нанесло вам урон.')
    : shapeMismatch ? msg('Выберите форму области на карте.')
    : !aimed ? msg('Коснитесь цели на карте.')
    : rule && !rule.area && (targets.length > (rule.maxTargets ?? 1) || value.area)
      ? spell.id === 'magic-missile' ? msg('Для разделения стрел выберите решение мастера.')
        : msg`Выберите не больше ${rule.maxTargets ?? 1} целей.`
    : gap && targets.some((a, i) => targets.slice(i + 1).some(b => targetDistance(a, b, gap, view.alternating).distant))
      ? msg`Цели должны находиться в пределах ${gap} фт друг от друга.`
    : undefined;
  // Never silently downgrade an invalid automatic cast to payment only.
  const calculate = !!rule && !result.manual && auto;
  const canSubmit = !locked && !blocked && !(calculate && issue);
  const cast = (asRitual: boolean) => {
    if (locked || (asRitual ? !ritual || ritualBlocked : access.ritualOnly || !canSubmit)) return;
    submit(value, asRitual, () => {
      if (!close.current) return;
      close.current();
      window.dispatchEvent(new Event('dnd:close-combat-panel'));
    }, calculate && !asRitual ? roll : undefined);
  };

  const map = <SpellMap view={view} images={images} disabled={disabled} range={range} spellId={spell.id}
    harmful={rule ? rule.type !== 'heal' : !!(result.attack || result.effects?.some(e => e.kind === 'damage'))}
    single={!!rule && !rule.area && !rule.maxTargets && spell.id !== 'magic-missile'}
    value={value} onChange={setValue} aoe={rule?.area ? { type: rule.area.kind, size: rule.area.size } : spell.aoe} immersive={expanded} />;
  const price = [combat && economy !== 'passive' && ECONOMY_RU[economy], cost(props)].filter(Boolean).join(' · ');
  const settings = !access.ritualOnly && !!rule && !result.manual && <div className="aim-settings">
    <label className="aim-resolve" title={msg('Снять отметку, чтобы мастер определил эффект вручную')}>
      <input type="checkbox" aria-label={msg('Авторасчёт')} data-testid="aim-resolve" checked={auto} onChange={e => setAuto(e.target.checked)} disabled={disabled} />
      {auto ? msg('Авто') : msg('Решает мастер')}
    </label>
    {calculate && <RollOptions value={roll} change={setRoll} attack={!!rule.attack || !!result.attack} disabled={disabled} />}
  </div>;
  const details = <>
      {actor && <SpellDistance actor={actor} targets={targets} origin={value.area?.origin}
        range={range} alternating={view.alternating} />}
      {!access.ritualOnly && <>
        {issue && (calculate || aimed) && <div className="aim-warning" role="status">{issue}</div>}
        {!calculate && <div className="tip" data-testid="spell-ruling">{msg('Стол спишет стоимость. Эффект определит мастер.')}</div>}
        {calculate && rule?.rider && <div className="tip" data-testid="spell-rider">{rule.rider}</div>}
        {calculate && rule?.maxTargets && !issue && <div>{msg`Выбрано ${targets.length} из ${rule.maxTargets}`}</div>}
      </>}
      {replacing && <div className="warn-box">{msg('Концентрация на «')}{replacing.name}{msg('» закончится.')}</div>}
      {error && <div className="bad-box" role="alert">{error}</div>}
      {unavailable && <div className="warn-box" role="status">{unavailable}</div>}
      {disabled && !error && <div className="tip" role="status">{msg('Ждём ответа стола…')}</div>}
      {!access.ritualOnly && <>
        {!expanded && <div className="info-box" aria-live="polite">{price}</div>}
        {blocked && <div className="tip" role="status">{blocked}</div>}
      </>}
      {ritual && (!expanded || !combat) && <>
        {/* PHB 2014 pp. 201–202. The sheet supplies the base-level ritual result. */}
        <div className="tip">{ritualBlocked ||
          msg`Нажмите после наложения с концентрацией · ${ritual.result.spell.cast} + 10 минут · ${ritual.result.slot} ур.`}</div>
        <button type="button" data-testid="sheet-ritual" disabled={locked || !!ritualBlocked}
          onClick={() => cast(true)}>{msg('Завершить ритуал · без ячейки')}</button>
      </>}
  </>;
  const confirm = !access.ritualOnly && <button type="button" className="primary" data-testid="sheet-cast"
    disabled={!canSubmit} onClick={() => cast(false)}>
      {disabled ? msg('Ждём…') : calculate ? msg('Применить') : msg('Списать вручную')}
    </button>;
  const cancel = <button type="button" className="ghost" data-testid="sheet-cast-cancel" onClick={onClose}>
        {msg('Отменить выбор')}
      </button>;
  if (expanded) return <AimDialog title={spell.name} cost={price} back={() => expand(false)} collapse cancel={() => {
    onClose();
    window.dispatchEvent(new Event('dnd:close-combat-panel'));
  }}>
    {map}
    <aside className="aim-aside">
      <div className="aim-details">{details}</div>
      {settings}
      {confirm}
    </aside>
  </AimDialog>;
  return <section className="table-spell" aria-label={msg("Применение за столом")}>
    <div className="table-spell-preview">
      <button type="button" data-testid="aim-expand" className="primary" onClick={() => expand(true)}>
        {msg('На карту')} · {cost(props)}
      </button>
      {map}
    </div>
    <div className="table-spell-controls">{details}{settings}{confirm}{cancel}</div>
  </section>;
}
