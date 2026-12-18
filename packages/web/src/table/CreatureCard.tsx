import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { BookOpen, LockKeyhole, Swords } from 'lucide-react';
import { sizeNames, type Creature, type MonsterDetails } from '@vtt/shared/table/bestiary.ts';
import { parseFormula, type RollMode } from '@vtt/shared/table/dice.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { clearPath } from '@vtt/shared/table/effect-path.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { distanceToTarget } from '@vtt/shared/table/spell-distance.ts';
import { defaultReach, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { catalog } from './catalog.ts';
import type { Send } from './connection.ts';
import { Modal } from './Modal.tsx';
import { combatFeed } from './DisplayFeed.ts';
import { SrdStatBlock } from './SrdStatBlock.tsx';
import './creature-card.css';

type Props = { token: Token; view: View; send: Send; disabled: boolean };
const signed = (n: number) => n < 0 ? String(n) : '+' + n;
const speedNames = { fly: msg('Полёт'), climb: msg('Лазание'), swim: msg('Плавание'), burrow: msg('Копание') };

function SrdReference({ id }: { id: string }) {
  const [entry, setEntry] = useState<MonsterDetails>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    let live = true;
    catalog.get(id).then(value => { if (live) setEntry(value); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [id, failed]);
  if (failed) return <div role="alert">{msg('Не удалось открыть карточку SRD.')}
    <button type="button" onClick={() => setFailed(false)}>{msg('Повторить')}</button>
  </div>;
  if (!entry) return <small role="status">{msg('Открываем карточку SRD…')}</small>;
  const { summary, text } = entry;
  return <section>
    <h3>{msg`Карточка SRD · ${summary.name}`}</h3>
    <small>{msg('SRD 5.1 (2014), с. ')}{summary.page}{msg(' · ПО ')}{summary.cr} · CC BY 4.0</small>
    <p>{msg('Здесь приведены исходные значения. Для атаки на карте действуют правки вашей копии. Кнопка урона учитывает первую формулу. Проверьте дополнительные эффекты в описании.')}</p>
    <div className="creature-source" data-testid="creature-source" tabIndex={0}>
      <SrdStatBlock text={text} heading="h4" />
    </div>
  </section>;
}

function Facts({ token, creature }: { token: Token; creature: Creature }) {
  const { type, size, speeds, initiative, darkvision, srd } = creature;
  return <div className="creature-facts">
    <strong>{sizeNames[size]}{type && ' · ' + type}</strong>
    <dl>
      <div><dt>{msg('КД')}</dt><dd>{token.stats?.ac ?? '—'}</dd></div>
      <div><dt>{msg('Инициатива')}</dt><dd>{signed(initiative)}</dd></div>
      <div><dt>{msg('Досягаемость')}</dt><dd>{token.reach ?? defaultReach}{msg(' фт')}</dd></div>
      <div><dt>{msg('Тёмное зрение')}</dt><dd>{darkvision ? darkvision + msg(' фт') : '—'}</dd></div>
      <div><dt>{msg('Ходьба')}</dt><dd>{token.movement?.speed ?? 0}{msg(' фт')}</dd></div>
      {(Object.keys(speedNames) as (keyof typeof speedNames)[]).map(k => speeds[k] != null &&
        <div key={k}><dt>{speedNames[k]}</dt><dd>{speeds[k]}{msg(' фт')}</dd></div>)}
    </dl>
    {srd && <SrdReference key={srd} id={srd} />}
  </div>;
}

type CardProps = Props & { creature: Creature };

function Strike({ creature, token, view, send, disabled, close }: CardProps & { close: () => void }) {
  const [index, setIndex] = useState(() => view.activeWeapons!.findIndex(Boolean));
  const [targetId, setTarget] = useState('');
  const [mode, setMode] = useState<RollMode>('normal');
  const [secret, setSecret] = useState(false);
  const attack = creature.attacks[index], weapon = view.activeWeapons?.[index];
  const { range, rider } = weapon ?? {};
  const max = range?.long ?? range?.normal ?? attack?.reach ?? 0;
  const targets = view.tokens.filter(t => t.id !== token.id).map(t => {
    const distance = distanceToTarget(token, t, view.alternating);
    const noAc = t.kind === 'mob' ? t.stats?.ac == null : !view.lobby?.sheetHeroes.includes(t.id);
    const problem = noAc || !t.health ? msg('вручную, нет КД или хитов')
      : distance > max ? msg('слишком далеко') : !clearPath(view, token, t) ? msg('за преградой') : '';
    return { t, distance, problem };
  }).sort((a, b) => Number(!!a.problem) - Number(!!b.problem) || a.distance - b.distance);
  const target = targets.find(row => row.t.id === targetId && !row.problem)?.t;
  const state = actionsOf(token);
  const ready = target && weapon && !disabled && !state.action && !view.pendingMove && !view.paused;
  return <Modal title={msg('Одиночная атака') + ' · ' + token.name} close={close}>
    <div className="creature-strike">
      <label>{msg('Оружие')}
        <select data-testid="creature-weapon" value={index} onChange={e => setIndex(Number(e.target.value))}>
          {creature.attacks.map((a, i) => <option key={i} value={i}>
            {a.name} {signed(a.hit)}{view.activeWeapons?.[i] ? '' : msg(' · вручную')}
          </option>)}
        </select>
      </label>
      {attack && weapon ? <>
        <small>{[attack.reach != null && attack.reach + msg(' фт'),
          range && [range.normal, range.long].filter(Boolean).join('/') + msg(' фт'),
          msg('Урон ') + attack.damage.replace(/d/gi, msg('к'))].filter(Boolean).join(' · ')}</small>
        <label>{msg('Цель')}
          <select data-testid="creature-target" value={target?.id ?? ''} onChange={e => setTarget(e.target.value)}>
            <option value="">{targets.some(row => !row.problem) ? msg('Выберите цель') : msg('Нет доступных целей')}</option>
            {targets.map(({ t, distance, problem }) => <option key={t.id} value={t.id} disabled={!!problem}>
              {[t.name, t.hidden && msg('скрыто'), distance + msg(' фт'), problem].filter(Boolean).join(' · ')}
            </option>)}
          </select>
        </label>
        <label>{msg('Дополнительное условие броска')}
          <select value={mode} onChange={e => setMode(e.target.value as RollMode)}>
            <option value="normal">{msg('Нет')}</option>
            <option value="advantage">{msg('Преимущество')}</option>
            <option value="disadvantage">{msg('Помеха')}</option>
          </select>
        </label>
        <label className="creature-secret"><input type="checkbox" checked={secret}
          onChange={e => setSecret(e.target.checked)} />{msg('Броски видит только мастер')}</label>
        <small>{msg('За одно действие стол проверит попадание по КД и спишет урон. При крите удвоятся только кости. Изменение хитов увидит владелец героя.')}</small>
        {rider && <strong>{rider}</strong>}
        <button type="button" className="primary" disabled={!ready} data-testid="creature-apply" onClick={() => {
          if (ready && target) send({ type: 'creatureAttack', id: token.id, attack: index, mode, private: secret,
            revision: state.revision, initiativeRevision: view.initiativeRevision!,
            target: target.id, healthRevision: target.healthRevision ?? 0 }, close);
        }}>{msg('Атаковать и применить урон')}</button>
      </> : <p>{msg('Для этой атаки нужны уточнения. Сверьте карточку, затем бросьте кости и примените последствия вручную.')}</p>}
      <button type="button" className="plain" onClick={close}>{msg('К ручным броскам')}</button>
    </div>
  </Modal>;
}

function Card({ creature, token, view, send, disabled }: CardProps) {
  const [open, setOpen] = useState(false);
  const [striking, setStriking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [last, setLast] = useState<{ id: string; label: string }>();
  const locked = disabled || !!view.paused;
  const automatic = view.turn === token.id && view.activeWeapons?.some(Boolean);
  const blocked = actionsOf(token).action ? msg('Действие потрачено')
    : incapacitated(token.movement?.conditions) || token.defeated ? msg('Не может действовать')
    : view.pendingMove ? msg('Завершите перемещение') : '';
  const event = combatFeed(view).events.at(-1);
  const row = event?.actor === token.id && (view.combatUndo === event.id || view.undo?.id === event.id)
    && !event.undone ? event.results[0] : undefined;
  // Match the acknowledged roll, even if a different client rolls at the same time.
  const result = view.rolls?.find(r => r.id === last?.id && r.visibility === 'gm');
  function roll(label: string, formula: string) {
    if (locked) return;
    send({ type: 'roll', visibility: 'gm', roll: { kind: 'digital', formula, mode: 'normal' } },
      id => { if (id) setLast({ id, label }); });
  }
  return <div className="creature-card" data-testid="creature-card">
    <div className="creature-heading">
      <button type="button" className="plain" ref={trigger} data-testid="creature-open" aria-haspopup="dialog"
        onClick={() => setOpen(true)}><BookOpen />{msg('Карточка')}</button>
      <div role="status" aria-atomic="true">
        {result?.kind === 'digital' && last ? <div className="creature-result" data-testid="creature-result"
          title={last.label + ' · ' + result.formula.replaceAll('d', msg('к')) + ' = ' + result.total}>
          <span>{last.label}</span>
          {result.natural != null && <small>{result.natural === 20 ? msg('Крит · 20') :
            result.natural === 1 ? msg('Промах · 1') : msg('к20 · ') + result.natural}</small>}
          <strong data-testid="creature-total">{result.total}</strong>
        </div> : <span>{sizeNames[creature.size]}{msg(' · Иниц. ')}{signed(creature.initiative)}</span>}
      </div>
    </div>
    {!automatic && creature.attacks.length > 0 && !token.hidden && !token.defeated && view.turn !== token.id &&
      <small>{msg('Для атаки с выбором цели передайте ход этой фигуре. Ручные броски ниже видит только мастер.')}</small>}
    {automatic && <button type="button" className="creature-attack primary" disabled={locked || !!blocked}
      data-testid="creature-attack" onClick={() => { setLast(undefined); setStriking(true); }}>
      <Swords />{blocked || msg('Атаковать')}</button>}
    {automatic && !blocked && <small>{msg('Выберите оружие и цель. Попадание и урон рассчитаются автоматически.')}</small>}
    {row && <div className="creature-applied" data-testid="creature-applied" role="status">
      {view.tokens.find(t => t.id === row.id)?.name} · {row.pending || (row.hit
        ? (row.critical ? msg('Критическое попадание') : msg('Попадание')) + msg(' · урон ') + row.amount
        : msg('Промах'))}
      {row.hit && event?.rider && <div>{event.rider}</div>}
    </div>}
    {creature.attacks.length > 0 && <div className="creature-rolls">
      <div className="creature-columns">
        <span title={msg('Броски видит только мастер. Хиты и действия не меняются.')}>
          <LockKeyhole />{msg('Вручную · ГМ')}</span>
        <span>{msg('Атака')}</span>
        <span>{msg('Урон')}</span>
      </div>
      {creature.attacks.map(({ name, hit, reach, damage }, i) => {
        // PHB 2014, pp. 194–196. The GM adjudicates the hit and rolls damage separately.
        const attack = '1d20' + signed(hit);
        const range = reach != null ? ' · ' + reach + msg(' фт') : '';
        return <div className="creature-columns" key={i}>
          <span title={name + range}>{name}{range}</span>
          <button type="button" disabled={locked} data-testid={'creature-hit-' + i}
            aria-label={name + msg(' · Бросить атаку ') + attack.replace('d', msg('к'))}
            title={name + msg(' · Атака ') + attack.replace('d', msg('к'))}
            onClick={() => roll(msg('Атака · ') + name, attack)}>{msg('к20')}{signed(hit)}</button>
          {parseFormula(damage) ? <button type="button" disabled={locked} data-testid={'creature-damage-' + i}
            aria-label={name + msg(' · Бросить урон ') + damage.replace(/d/gi, msg('к'))}
            title={name + msg(' · Урон ') + damage.replace(/d/gi, msg('к'))}
            onClick={() => roll(msg('Урон · ') + name, damage)}>{damage.replace(/d/gi, msg('к'))}</button>
            : <span title={damage ? msg('Фиксированный урон') : msg('Без броска урона')}>{damage || '—'}</span>}
        </div>;
      })}
    </div>}
    {striking && automatic && <Strike {...{ creature, token, view, send, disabled }} close={() => setStriking(false)} />}
    {open && <Modal title={token.name} close={() => {
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
    }}>
      <Facts token={token} creature={creature} />
    </Modal>}
  </div>;
}

export function CreatureCard(props: Props) {
  const creature = props.token.stats?.creature;
  return creature ? <Card key={props.token.id} {...props} creature={creature} /> : null;
}
