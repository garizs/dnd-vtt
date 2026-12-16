import { useEffect, useRef, useState } from 'react';
import { BookOpen, LockKeyhole } from 'lucide-react';
import { sizeNames, type Creature, type MonsterDetails } from '@vtt/shared/table/bestiary.ts';
import { parseFormula } from '@vtt/shared/table/dice.ts';
import { defaultReach, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { catalog } from './catalog.ts';
import type { Send } from './connection.ts';
import { Modal } from './Modal.tsx';
import './creature-card.css';

type Props = { token: Token; view: View; send: Send; disabled: boolean };
const signed = (n: number) => n < 0 ? String(n) : '+' + n;
const speedNames = { fly: 'Полёт', climb: 'Лазанье', swim: 'Плавание', burrow: 'Копание' };

function Original({ id }: { id: string }) {
  const [entry, setEntry] = useState<MonsterDetails>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    let live = true;
    catalog.get(id).then(value => { if (live) setEntry(value); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [id, failed]);
  if (failed) return <div role="alert">Не удалось открыть оригинал из SRD.
    <button type="button" onClick={() => setFailed(false)}>Повторить</button>
  </div>;
  if (!entry) return <small role="status">Открываем оригинал…</small>;
  const { summary, text } = entry;
  return <section>
    <h3>Оригинал · {summary.english}</h3>
    <small>SRD 5.1 (2014), с. {summary.page} · ПО {summary.cr} · CC BY 4.0</small>
    <p>Здесь приведены исходные значения. Для атаки на карте действуют правки вашей копии.
      Кнопка урона учитывает первую формулу. Проверьте дополнительные эффекты в описании.</p>
    <div className="creature-source" data-testid="creature-source" lang="en" tabIndex={0}>{text}</div>
  </section>;
}

function Facts({ token, creature }: { token: Token; creature: Creature }) {
  const { type, size, speeds, initiative, darkvision, srd } = creature;
  return <div className="creature-facts">
    <strong>{sizeNames[size]}{type && ' · ' + type}</strong>
    <dl>
      <div><dt>КД</dt><dd>{token.stats?.ac ?? '—'}</dd></div>
      <div><dt>Инициатива</dt><dd>{signed(initiative)}</dd></div>
      <div><dt>Досягаемость</dt><dd>{token.reach ?? defaultReach} фт</dd></div>
      <div><dt>Тёмное зрение</dt><dd>{darkvision ? darkvision + ' фт' : '—'}</dd></div>
      <div><dt>Ходьба</dt><dd>{token.movement?.speed ?? 0} фт</dd></div>
      {(Object.keys(speedNames) as (keyof typeof speedNames)[]).map(k => speeds[k] != null &&
        <div key={k}><dt>{speedNames[k]}</dt><dd>{speeds[k]} фт</dd></div>)}
    </dl>
    {srd && <Original key={srd} id={srd} />}
  </div>;
}

function Card({ creature, token, view, send, disabled }: Props & { creature: Creature }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [last, setLast] = useState<{ id: string; label: string }>();
  const locked = disabled || !!view.paused;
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
        onClick={() => setOpen(true)}><BookOpen />Карточка</button>
      <div role="status" aria-atomic="true">
        {result?.kind === 'digital' && last ? <div className="creature-result" data-testid="creature-result"
          title={last.label + ' · ' + result.formula + ' = ' + result.total}>
          <span>{last.label}</span>
          {result.natural != null && <small>d20 · {result.natural}</small>}
          <strong data-testid="creature-total">{result.total}</strong>
        </div> : <span>{sizeNames[creature.size]} · Иниц. {signed(creature.initiative)}</span>}
      </div>
    </div>
    {creature.attacks.length > 0 && <div className="creature-rolls">
      <div className="creature-columns">
        <span><LockKeyhole />Только ГМ</span>
        <span>Атака</span>
        <span>Урон</span>
      </div>
      {creature.attacks.map(({ name, hit, reach, damage }, i) => {
        // PHB 2014, pp. 194–196. The GM adjudicates the hit and rolls damage separately.
        const attack = '1d20' + signed(hit);
        const range = reach != null ? ' · ' + reach + ' фт' : '';
        return <div className="creature-columns" key={i}>
          <span title={name + range}>{name}{range}</span>
          <button type="button" disabled={locked} data-testid={'creature-hit-' + i}
            aria-label={name + ' · Бросить атаку ' + attack} title={name + ' · Атака ' + attack}
            onClick={() => roll('Атака · ' + name, attack)}>d20{signed(hit)}</button>
          {parseFormula(damage) ? <button type="button" disabled={locked} data-testid={'creature-damage-' + i}
            aria-label={name + ' · Бросить урон ' + damage} title={name + ' · Урон ' + damage}
            onClick={() => roll('Урон · ' + name, damage)}>{damage}</button>
            : <span title={damage ? 'Фиксированный урон' : 'Без броска урона'}>{damage || '—'}</span>}
        </div>;
      })}
    </div>}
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
