import { msg } from './i18n.ts';
import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Eye, EyeOff, Pencil } from 'lucide-react';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { enemyFor, type Dossier, type Reveal } from '@vtt/shared/table/reveal.ts';
import type { Send } from './connection.ts';
import { Modal } from './Modal.tsx';
import './reveal-controls.css';

type Props = { token: Token; send: Send; disabled: boolean };
type Fields = Required<Dossier>;
type Draft = { revision: number; before: Fields; values: Fields };

const flags = {
  name: msg('Имя'), portrait: msg('Портрет'), ac: msg('КД'), speeds: msg('Скорости'),
  defenses: msg('Защиты'), attacks: msg('Атаки'), features: msg('Особенности'), conditions: msg('Состояния'),
};
const health = { hidden: msg('Скрыто'), status: msg('Статус'), bar: msg('Полоса'), exact: msg('Числа') };
const summaries = { hidden: msg('Хиты скрыты'), status: msg('Состояние'), bar: msg('Полоса хитов'), exact: msg('Точные хиты') };
const statuses = { whole: msg('Цел'), wounded: msg('Ранен'), defeated: msg('Повержен') };
const texts = [
  { key: 'defenses', label: msg('Сопротивления и иммунитеты'), limit: 400 },
  { key: 'features', label: msg('Особенности'), limit: 800 },
  { key: 'conditions', label: msg('Состояния'), limit: 160 },
] as const;

function Controls({ token, send, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const panel = useId();
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const revision = token.revealRevision ?? 0;
  const reveal: Required<Reveal> = {
    name: true, portrait: true, health: 'hidden', ac: false, speeds: false, attacks: false,
    defenses: false, features: false, conditions: false, ...token.reveal,
  };
  const saved: Fields = { defenses: '', features: '', conditions: '', ...token.dossier };
  const values = draft?.values ?? saved;
  const conflict = !!draft && draft.revision !== revision;
  const hp = enemyFor(token)?.hp;
  useEffect(() => { if (open) box.current?.scrollIntoView({ block: 'nearest' }); }, [open]);

  function permit(change: Reveal) {
    // Only the already saved dossier can be shared by the one-click controls.
    send({ type: 'reveal', id: token.id, revision, reveal: { ...reveal, ...change } }, () => {
      setDraft(d => d?.revision === revision ? { ...d, revision: revision + 1 } : d);
    });
  }

  function change(key: keyof Fields, text: string) {
    const before = draft?.before ?? saved;
    const next = { ...values, [key]: text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ') };
    setDraft(texts.some(t => next[t.key] !== before[t.key])
      ? { revision: draft?.revision ?? revision, before, values: next } : undefined);
  }

  function merge() {
    if (!draft) return;
    const next = { ...saved };
    for (const { key } of texts) {
      if (draft.values[key] !== draft.before[key]) next[key] = draft.values[key];
    }
    setDraft(texts.some(t => next[t.key] !== saved[t.key]) ? { revision, before: saved, values: next } : undefined);
  }

  function close() {
    setWriting(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  function save() {
    if (!draft || disabled || conflict) return;
    send({ type: 'reveal', id: token.id, revision, reveal, dossier: draft.values }, () => {
      setDraft(current => current === draft ? undefined : current);
      close();
    });
  }

  return <div className="reveal-controls" ref={box}>
    <button type="button" className="reveal-toggle" aria-expanded={open} aria-controls={open ? panel : undefined}
      data-testid="reveal-toggle" onClick={() => setOpen(!open)}>
      <ChevronDown />{msg('ТВ и игроки')}
      <span>{draft ? msg('Черновик') : !reveal.name && '???'}{(draft || !reveal.name) && ' · '}{summaries[reveal.health]}</span>
    </button>
    {open && <section id={panel} aria-label={msg("Видимость карточки")}>
      {token.hidden && <small>{msg('Существо скрыто. Настройки вступят в силу после показа.')}</small>}
      <div className="reveal-flags">
        {(Object.keys(flags) as (keyof typeof flags)[]).map(key => {
          const Icon = reveal[key] ? Eye : EyeOff;
          return <button type="button" key={key} data-testid={'reveal-' + key}
            title={(reveal[key] ? msg('Скрыть') : msg('Показать')) + ' · ' + flags[key]}
            disabled={disabled} aria-pressed={reveal[key]} onClick={() => permit({ [key]: !reveal[key] })}>
            <Icon aria-hidden="true" />{flags[key]}{key === 'name' && !reveal.name && ' · ???'}
          </button>;
        })}
      </div>
      <small className="reveal-status">{msg('Здоровье')}
        <strong>{hp?.mode === 'exact' ? hp.current + ' / ' + hp.max
          : hp?.mode === 'status' ? statuses[hp.value] : hp?.mode === 'bar' ? '≈ ' + hp.percent + '%'
          : reveal.health === 'hidden' ? msg('Скрыто') : msg('Хиты не заданы')}</strong>
      </small>
      <div className="reveal-health" role="group" aria-label={msg("Здоровье на ТВ и телефонах")}>
        {(Object.keys(health) as (keyof typeof health)[]).map(level =>
          <button type="button" key={level} data-testid={'reveal-health-' + level}
            disabled={disabled} aria-pressed={reveal.health === level} onClick={() => permit({ health: level })}>
            {health[level]}
          </button>)}
      </div>
      <small>{msg('«Повержен» видно всегда. «Лёжа» входит в состояния.')}</small>
      <button type="button" className="wide" ref={trigger} aria-haspopup="dialog" data-testid="reveal-texts"
        onClick={() => setWriting(true)}><Pencil />{draft ? msg('Продолжить черновик') : msg('Тексты карточки')}</button>
    </section>}
    {writing && <Modal title={msg('Карточка · ') + token.name} close={close}>
      <form className="reveal-form" onSubmit={event => { event.preventDefault(); save(); }}>
        <small>{msg('После сохранения открытые поля обновятся на ТВ и телефонах. Скрытые останутся у мастера.')}</small>
        {texts.map(({ key, label, limit }) => <div key={key}>
          <label>
            <span>{label}<small className={reveal[key] ? 'shared' : undefined}>
              {reveal[key] ? msg('Открыто') : msg('Только ГМ')}
            </small></span>
            <textarea data-testid={'reveal-input-' + key} maxLength={limit} rows={key === 'features' ? 4 : 2}
              value={values[key]} onChange={event => change(key, event.target.value)} />
          </label>
          {conflict && draft.before[key] !== saved[key] &&
            <div className="reveal-incoming">{msg('Сейчас в карточке — ')}{saved[key] || msg('поле пустое')}</div>}
        </div>)}
        {conflict && <div role="alert" data-testid="reveal-conflict">
          {msg('Карточка изменилась. Проверьте новые значения и видимость полей.')}
          <button type="button" onClick={merge} data-testid="reveal-merge">{msg('Оставить мои правки')}</button>
        </div>}
        <div className="reveal-submit">
          <button type="button" disabled={!draft} onClick={() => setDraft(undefined)} data-testid="reveal-reset">
            {conflict ? msg('Загрузить текущую версию') : msg('Отменить правки')}
          </button>
          <button type="submit" className="primary" disabled={disabled || !draft || conflict}
            data-testid="reveal-save">{msg('Сохранить')}</button>
        </div>
      </form>
    </Modal>}
  </div>;
}

export function RevealControls(props: Props) {
  return props.token.kind === 'mob' ? <Controls key={props.token.id} {...props} /> : null;
}
