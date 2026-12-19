import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Eye, EyeOff, X } from 'lucide-react';
import type { attackOffer } from '@sheet/ui/tabs/attackOffer';
import type { AttackInfo } from '@sheet/rules/derive';
import { damageName } from '../src/table/damage-type.ts';
import { formatDice, parseDice } from '@sheet/rules/dice';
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
  title: string; cost: string; back: () => void; children: ReactNode; collapse?: boolean; cancel?: () => void;
};

export function AimDialog({ title, cost, back, children, collapse, cancel }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const contact = useRef<string | null>(null);
  const size = () => window.innerWidth + 'x' + window.innerHeight;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    // Long ability names, line wraps and system insets change the space that
    // the camera may use. The board itself always spans the viewport.
    const header = el.querySelector('header')!;
    const bar = el.querySelector('.aim-aside')!;
    const measure = () => {
      el.style.setProperty('--aim-title-height', header.offsetHeight + 'px');
      el.style.setProperty('--aim-bar-height', bar.getBoundingClientRect().height + 'px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(bar);
    return () => { observer.disconnect(); el.close(); };
  }, []);
  // The combat HUD may itself be a fullscreen element.
  const root = document.fullscreenElement;
  return createPortal(<dialog ref={dialog} data-testid="aim-dialog" className="table-aim" aria-label={title}
    onCancel={e => { e.preventDefault(); back(); }} onKeyDown={e => e.stopPropagation()}
    onPointerDownCapture={() => { contact.current = size(); }}
    onClickCapture={e => {
      // A finger held over a confirmation through rotation must be lifted
      // and tapped again. Keep keyboard activation available.
      if (e.detail && contact.current && contact.current !== size()) {
        e.preventDefault();
        e.stopPropagation();
      }
      contact.current = null;
    }}>
    <header>
      <button type="button" data-testid="aim-back" onClick={back} aria-label={collapse ? msg('К заклинанию') : msg('Отменить')}>
        <ArrowLeft size={19} aria-hidden /><span>{collapse ? msg('Назад') : msg('Отмена')}</span>
      </button>
      <div><strong>{title}</strong><span>{cost}</span></div>
      {cancel && <button type="button" data-testid="sheet-cast-cancel" onClick={cancel} aria-label={msg('Отменить выбор и вернуться на карту')}>
        <X size={20} aria-hidden="true" />
      </button>}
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
    <button type="button" className="aim-privacy" disabled={disabled} data-testid="aim-private"
      aria-pressed={!!value.private} aria-label={value.private ? msg('Мне и мастеру. Показать броски всем') : msg('Видят все. Оставить броски мне и мастеру')}
      title={value.private ? msg('Броски видны только вам и мастеру') : msg('Броски видны всем')}
      onClick={() => change({ ...value, private: !value.private })}>
      {value.private ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      {value.private ? msg('Мне и мастеру') : msg('Видят все')}
    </button>
  </div>;
}

type MapDialogProps = {
  actor: Token; view: View; images: Map<string, string>; disabled: boolean;
  close: () => void;
};
type AttackProps = MapDialogProps & { attack: AttackInfo; offer?: ReturnType<typeof attackOffer>; submit: (aim?: WeaponAim) => void };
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
  const price = [ECONOMY_RU[card.economy], card.cost?.label, card.range, card.area].filter(Boolean).join(' · ');
  return <AimDialog title={card.name} cost={price} back={close}>
    <SpellMap view={view} images={images} disabled={disabled} value={value} onChange={change}
      range={spec.range} aoe={spec.aoe} harmful={spec.harmful} ability immersive />
    <aside className="aim-aside">
      <div className="aim-details">
        <span data-testid="ability-ruling">{msg('Стол спишет стоимость. Эффект определит мастер.')}</span>
        {hint && <span className="aim-warning" role="status">{hint}</span>}
        <SpellDistance actor={actor} targets={selected} origin={value.area?.origin} range={spec.range} alternating={view.alternating} />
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
export function AttackDialog({ attack, offer, actor, view, images, disabled, close, submit }: AttackProps) {
  const [value, change] = useState<SpellSelection>({ targets: [] });
  const [roll, setRoll] = useState<Resolution>({ mode: 'normal' });
  const range = attack.ranged?.long ?? attack.ranged?.normal ?? attack.reach;
  const target = visibleSpellTokens(view).find(t => t.id === value.targets[0]);
  const dist = target && targetDistance(actor, target, range, view.alternating);
  const long = dist && attack.ranged && dist.feet > attack.ranged.normal;
  const blocked = !!target && !clearPath(view, actor, target);
  const manual = !attack.damageType;
  const unavailable = manual || disabled || !target || target.id === actor.id || dist?.distant || range == null || blocked;
  const warning = manual ? msg('Для этого оружия выберите «Вручную». Последствия определит мастер.')
    : !target ? value.targets.length ? msg('Цель больше не видна.') : msg('Коснитесь цели на карте.')
    : target.id === actor.id ? msg('Выберите другое существо.')
    : blocked ? msg('Между вами и целью преграда.')
    : range == null ? msg('Дальность определит мастер.')
    : dist?.distant ? msg('Вне дальности оружия.')
    : long ? msg('Дальняя дистанция даёт помеху.') : null;
  const bonus = attack.toHit.value;
  const damage = attack.extraDamage?.length && attack.damageType
    ? msg('Урон') + ' · ' + [formatDice(attack.damage) + ' (' + damageName(attack.damageType).toLowerCase() + ')',
      ...attack.extraDamage.map(p => formatDice(parseDice(p.dice)) + ' (' + damageName(p.type).toLowerCase() + ')')].join(' + ')
    : formatDice(attack.damage) + msg(' урона');
  const price = (offer?.price ?? msg('Атака')) + ' · ' + (bonus >= 0 ? '+' : '') + bonus + msg(' к попаданию')
    + (manual ? '' : ' · ' + damage);
  return <AimDialog title={attack.name} cost={price} back={close}>
    <SpellMap view={view} images={images} disabled={disabled} range={range} value={value} onChange={change}
      harmful immersive single />
    <aside className="aim-aside">
      <div className="aim-details">
        {target ? <SpellDistance actor={actor} targets={[target]} range={range} alternating={view.alternating} />
          : <span>{attack.range}</span>}
        {warning && <span className="aim-warning" data-testid="attack-hint" role="status">{warning}</span>}
        {actor.raging && attack.melee && <span>{msg('При попадании в ярости урон определит мастер.')}</span>}
        {offer?.offHand && <span>{msg('Вторая рука учтена в уроне. Отдельный бонусный удар согласуйте с мастером.')}</span>}
      </div>
      <div className="aim-settings">
        {!manual && <RollOptions value={roll} change={setRoll} attack disabled={disabled} />}
        <button type="button" data-testid="attack-manual" disabled={disabled}
          title={msg('Дополнительные эффекты и особые условия после броска вручную')} onClick={() => submit()}>
          {msg('Вручную')}
        </button>
      </div>
      <button type="button" className="primary" data-testid="attack-submit" disabled={unavailable}
        onClick={() => { if (target && !unavailable) submit({ ...roll, target: target.id }); }}>
        {msg('Атаковать')}
      </button>
    </aside>
  </AimDialog>;
}
