import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AttackInfo } from '@sheet/rules/derive';
import { formatDice } from '@sheet/rules/dice';
import { ECONOMY_RU } from '@sheet/rules/acts';
import type { AbilityAim, Resolution, Token, View, WeaponAim } from '@vtt/shared/table/protocol.ts';
import { clearPath } from '@vtt/shared/table/effect-path.ts';
import { msg } from '../src/table/i18n.ts';
import { SpellDistance } from '../src/table/SpellDistance.tsx';
import { abilityTarget, type AbilityChoice } from './ability-target.ts';
import { SpellMap, type SpellSelection } from './TableMap.tsx';
import { targetDistance, visibleSpellTokens } from './spellTargets.ts';
import './AimDialog.css';

type DialogProps = {
  title: string; back: () => void; children: ReactNode; collapse?: boolean;
};

export function AimDialog({ title, back, children, collapse }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  // The combat HUD may itself be a fullscreen element.
  const root = document.fullscreenElement;
  return createPortal(<dialog ref={dialog} data-testid="aim-dialog" className="table-aim" aria-label={title}
    onCancel={e => { e.preventDefault(); back(); }} onKeyDown={e => e.stopPropagation()}>
    <header>
      <strong>{title}</strong>
      <button type="button" data-testid="aim-back" onClick={back}>
        {collapse ? msg('К заклинанию') : msg('Отменить')}
      </button>
    </header>
    <div className="aim-grid">{children}</div>
  </dialog>, root && root !== document.documentElement ? root : document.body);
}

export function RollOptions({ value, change, attack, disabled }: {
  value: Resolution; change: (value: Resolution) => void; attack: boolean; disabled: boolean;
}) {
  return <div className="aim-roll">
    {attack && <select aria-label={msg('Бросок атаки')} data-testid="aim-mode" value={value.mode} disabled={disabled}
      onChange={e => change({ ...value, mode: e.target.value as Resolution['mode'] })}>
      <option value="normal">{msg('Обычный бросок')}</option>
      <option value="advantage">{msg('С преимуществом')}</option>
      <option value="disadvantage">{msg('С помехой')}</option>
    </select>}
    <label><input type="checkbox" checked={!!value.private} disabled={disabled} data-testid="aim-private"
      onChange={e => change({ ...value, private: e.target.checked })} />{msg('Броски только мне и мастеру')}</label>
  </div>;
}

type MapDialogProps = {
  actor: Token; view: View; images: Map<string, string>; disabled: boolean;
  close: () => void;
};
type AttackProps = MapDialogProps & { attack: AttackInfo; submit: (aim?: WeaponAim) => void };
type AbilityProps = MapDialogProps & { ability: AbilityChoice; submit: (aim: AbilityAim) => void };

export function AbilityDialog({ ability, actor, view, images, disabled, close, submit }: AbilityProps) {
  const [value, change] = useState<SpellSelection>({ targets: [] });
  const { card, spec } = ability;
  const { selected, aim, blocked, distant } = abilityTarget(view, actor, ability, value);
  const hint = blocked && value.area ? msg('На пути преграда. Переместите начало области.')
    : blocked ? msg('На пути преграда. Согласуйте действие с мастером.')
    : distant ? msg('Вне дальности. Согласуйте действие с мастером.')
    : spec.range === 'special' ? msg('Особую дальность проверяет мастер.')
    : value.targets.length > 128 ? msg('Выберите не больше 128 целей.')
    : undefined;
  return <AimDialog title={card.name} back={close}>
    <SpellMap view={view} images={images} disabled={disabled} value={value} onChange={change}
      range={spec.range} aoe={spec.aoe} harmful={spec.harmful} ability immersive />
    <aside className="aim-aside">
      <div className="aim-details">
        <strong>{[ECONOMY_RU[card.economy], card.cost?.label].filter(Boolean).join(' · ')}</strong>
        <span>{[card.range, card.area].filter(Boolean).join(' · ')}</span>
        <span data-testid="ability-ruling">{msg('Выбор увидит мастер. Он определит последствия умения.')}</span>
        {hint && <span className="aim-warning" role="status">{hint}</span>}
        <SpellDistance actor={actor} targets={selected} origin={value.area?.origin} range={spec.range} alternating={view.alternating} />
        {card.summary && <small>{card.summary}</small>}
      </div>
      <button type="button" className="primary" data-testid="ability-submit" disabled={disabled || !aim}
        onClick={() => { if (aim && !disabled) submit(aim); }}>
        {msg('Применить умение')}
      </button>
    </aside>
  </AimDialog>;
}

/** A local draft. The manual branch opens the existing dice/rider flow
 * only after the server confirms the attack cost. */
export function AttackDialog({ attack, actor, view, images, disabled, close, submit }: AttackProps) {
  const [value, change] = useState<SpellSelection>({ targets: [] });
  const [roll, setRoll] = useState<Resolution>({ mode: 'normal' });
  const range = attack.ranged?.long ?? attack.ranged?.normal ?? attack.reach;
  const target = visibleSpellTokens(view).find(t => t.id === value.targets[0]);
  const dist = target && targetDistance(actor, target, range, view.alternating);
  const long = dist && attack.ranged && dist.feet > attack.ranged.normal;
  const blocked = !!target && !clearPath(view, actor, target);
  const unavailable = disabled || !target || target.id === actor.id || dist?.distant || range == null || blocked;
  const warning = !target ? value.targets.length ? msg('Цель больше не видна.') : msg('Коснитесь цели на карте.')
    : target.id === actor.id ? msg('Выберите другое существо.')
    : blocked ? msg('Между вами и целью преграда.')
    : range == null ? msg('Дальность определит мастер.')
    : dist?.distant ? msg('Вне дальности оружия.')
    : long ? msg('Дальняя дистанция даёт помеху.') : null;
  const bonus = attack.toHit.value;
  return <AimDialog title={attack.name} back={close}>
    <SpellMap view={view} images={images} disabled={disabled} range={range} value={value} onChange={change}
      harmful immersive single />
    <aside className="aim-aside">
      <div className="aim-details">
        <strong>{bonus >= 0 ? '+' : ''}{bonus}{msg(' к атаке · ')}{formatDice(attack.damage)}{msg(' урона')}</strong>
        <span>{attack.range}</span>
        {warning && <span className="aim-warning" data-testid="attack-hint" role="status">{warning}</span>}
        <RollOptions value={roll} change={setRoll} attack disabled={disabled} />
        <button type="button" data-testid="attack-manual" disabled={disabled} onClick={() => submit()}>
          {msg('Бросить вручную')}
        </button>
        <small>{msg('Для дополнительных эффектов и особых условий бросайте вручную.')}</small>
      </div>
      <button type="button" className="primary" data-testid="attack-submit" disabled={unavailable}
        onClick={() => { if (target && !unavailable) submit({ ...roll, target: target.id }); }}>
        {msg('Атаковать')}
      </button>
    </aside>
  </AimDialog>;
}
