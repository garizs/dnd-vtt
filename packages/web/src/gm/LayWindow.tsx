import { Art } from '@garizs/dnd-ui/Art';
import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { NumericField, SearchField, SelectField } from '@garizs/dnd-ui/Fields';
import { Face } from '@garizs/dnd-ui/table/base';
import { Pick, Switch, TableWindow, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Ability } from '@garizs/dnd-core/mechanic';
import { coord } from '@vtt/shared/table/protocol.ts';
import { abilityShort } from '@vtt/shared/table/place-text.ts';
import { stateNames } from '@vtt/shared/table/reveal.ts';
import { onField, unitOf } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import type { Part } from './GmTurn.tsx';
import { alwaysHeld, chosen, found, highestSlot, isHeld, isTired, layCommand, layProblem, ownTerm, spellOf, tired, type Lay, type LaySpell } from './lay.ts';
import { sourcesOf, termNames } from './quick.ts';
import './gm-lay.css';

const states = [...stateNames.map(([state, name]) => ({ state: state as string, name })), { state: tired, name: msg('Истощение') }];
const abilities = Object.keys(abilityShort) as Ability[];
type Draft = Partial<Lay> & Pick<Lay, 'targets' | 'from' | 'hidden'>;
const isLay = (draft: Draft): draft is Lay => !!draft.what;

/** What the GM lays by hand on one or several figures: a state or what a spell leaves, by whom, for how long, with what save. */
export function LayWindow({ view, images, send, disabled, blocked, error, ids, onClose }: Part & { blocked?: string; error?: string; ids: readonly string[]; onClose(): void }): ReactNode {
  const [draft, set] = useState<Draft>({ targets: ids, from: null, hidden: false }), [asked, ask] = useState(false);
  // Whoever has left the table meanwhile is neither a target nor a source.
  const here = onField(view), live = (id: string) => here.some(t => t.id === id), now: Draft = { ...draft, targets: draft.targets.filter(live), from: draft.from && live(draft.from) ? draft.from : null };
  const lay = isLay(now) ? now : undefined, spell = lay && spellOf(lay), why = blocked ?? (lay ? layProblem(lay) : msg('Выберите состояние или заклинание'));
  const change = (next: Partial<Lay>) => { ask(false); set({ ...now, ...next }); };
  const first = useRef(ids).current, order = [...here].sort((a, b) => Number(first.includes(b.id)) - Number(first.includes(a.id)));
  function submit() {
    const command = lay && !why && !disabled && layCommand(lay);
    if (!command || typeof command === 'string') return;
    ask(true);
    send(command, onClose);
  }
  return <TableWindow open wide className="gm-lay-window" title={msg('Наложить')} data-part="lay-window" onClose={onClose}
    footer={<div className="gm-lay-foot">
      <p role={asked && error && !disabled ? 'alert' : 'status'}>{asked && disabled ? msg('Ждём ответа') : asked && error ? error : why}</p>
      <Button variant="primary" data-part="lay-send" disabled={disabled || !!why} onClick={submit}>{msg('Наложить')}</Button></div>}>
    <div className="gm-lay">
      <What value={now.what} onPick={what => change(chosen(what, now))} />
      <div className="gm-lay-how">
        {lay && <b className="gm-lay-name" data-part="lay-name"><Art art={spell?.art ?? 'condition:' + (lay.what as { state: string }).state} size={30} />{spell?.name ?? states.find(({ state }) => state === (lay.what as { state: string }).state)?.name}</b>}
        <section aria-label={msg('Цели')}><h3>{msg('Цели')}</h3>
          <div className="gm-lay-who" data-part="lay-targets">{order.map(token => {
            const on = now.targets.includes(token.id), unit = unitOf(view, token, images), about = [token.name, coord(token), token.hidden && msg('Скрыт')].filter(Boolean).join(' · ');
            return <ToolButton key={token.id} data-id={token.id} hint={about} label={about} pressed={on} onClick={() => change({ targets: on ? now.targets.filter(id => id !== token.id) : [...now.targets, token.id] })}>
              <Face unit={unit} size={28} /><span>{token.name}</span>{token.hidden && <Sign id="eye-off" size={14} />}</ToolButton>;
          })}</div></section>
        {lay && <>
          {isTired(lay) ? <section><h3>{msg('Ступень')}</h3><Segmented label={msg('Ступень')} data-part="lay-level" layout="separate" value={String(lay.level)} onChange={level => change({ level: +level })}
            options={[1, 2, 3, 4, 5, 6].map(n => ({ value: String(n), label: String(n) }))} /></section> : <>
            <div className="gm-lay-pair">
              {spell?.slot && <SelectField label={msg('Ячейка')} data-part="lay-slot" value={lay.slot} onValueChange={slot => change({ slot: +slot })}>
                {Array.from({ length: highestSlot - spell.level + 1 }, (_, i) => spell.level + i).map(n => <option key={n} value={n}>{msg`${n} круг`}</option>)}</SelectField>}
              {spell?.select && <SelectField label={spell.select.name} data-part="lay-choice" value={lay.choice} onValueChange={choice => change({ choice })}>
                {spell.select.options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</SelectField>}
              <SelectField label={msg('Источник')} data-part="lay-source" value={lay.from ?? ''} onValueChange={from => change({ from: from || null })}>
                <option value="">{msg('Нет')}</option>{sourcesOf(view).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</SelectField>
              <SelectField label={msg('Срок')} data-part="lay-term" value={lay.term} onValueChange={term => change({ term })}>
                {spell && <option value={ownTerm}>{msg('Как в заклинании')}</option>}{termNames.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</SelectField>
            </div>
            <Switch data-part="lay-held" on={isHeld(lay)} disabled={!lay.from || alwaysHeld(lay)} onChange={held => change({ held })}>
              {msg('Концентрация источника')}{!lay.from && <small>{msg('Нужен источник')}</small>}</Switch>
            <Save lay={lay} spell={spell} change={change} />
            <Switch data-part="lay-hidden" on={lay.hidden} onChange={hidden => change({ hidden })}>{msg('Скрыть от игроков')}</Switch>
          </>}
        </>}
      </div>
    </div>
  </TableWindow>;
}

function Save({ lay, spell, change }: { lay: Lay; spell?: LaySpell; change(next: Partial<Lay>): void }) {
  const retry = spell?.retry, { saving, ability, at, dc } = lay;
  const field = <NumericField label={msg('Сл')} data-part="lay-dc" autoComplete="off" maxLength={2} placeholder={retry && '—'} value={dc} onValueChange={dc => { if (/^\d*$/.test(dc)) change({ dc }); }} />;
  // The spell says itself what is thrown and when: only the number is missing.
  if (retry) return <div className="gm-lay-save" data-part="lay-save"><b>{msg`Повторный спасбросок ${abilityShort[retry.ability]}`}</b>{field}
    <small>{[retry.edge && (retry.edge === 'start' ? msg('Начало хода') : msg('Конец хода')), retry.hurt && msg('При получении урона')].filter(Boolean).join(' · ')}</small>
    {!dc && <small>{msg('Без Сл бросок пойдёт по листу источника. Нет листа — решите сами.')}</small>}</div>;
  return <>
    <Switch data-part="lay-saving" on={saving} onChange={saving => change({ saving })}>{msg('Повторный спасбросок')}</Switch>
    {saving && <div className="gm-lay-save" data-part="lay-save">
      <Segmented label={msg('Характеристика')} layout="separate" value={ability} onChange={ability => change({ ability })} options={abilities.map(value => ({ value, label: abilityShort[value] }))} />
      {field}
      <Segmented label={msg('Когда')} layout="separate" value={at} onChange={at => change({ at })} options={[{ value: 'turnStart', label: msg('Начало хода') }, { value: 'turnEnd', label: msg('Конец хода') }]} />
    </div>}
  </>;
}

/** The states first, then the spells of the book by circles. */
function What({ value, onPick }: { value?: Lay['what']; onPick(what: Lay['what']): void }) {
  const [list, setList] = useState<readonly LaySpell[]>(), [failed, setFailed] = useState(false), [attempt, again] = useState(0), [query, setQuery] = useState(''), [circle, setCircle] = useState<number | null>(null);
  // The window opens on its cross: whoever begins to type would close it with the first space.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => top.current?.querySelector('input')?.focus(), []);
  useEffect(() => {
    let live = true;
    setFailed(false);
    import('./lay-book.ts').then(({ laySpells }) => { if (live) setList(laySpells); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt]);
  const spells = useMemo(() => list && found(list, query).filter(({ level }) => circle === null || level === circle), [list, query, circle]);
  const marks = circle === null ? found(states, query) : [], state = value && 'state' in value ? value.state : undefined, spell = value && 'spell' in value ? value.spell.key : undefined;
  return <div className="gm-lay-what" data-part="lay-what">
    <div ref={top}><SearchField aria-label={msg('Поиск состояния или заклинания')} placeholder={msg('Название')} value={query} onValueChange={setQuery} /></div>
    <div className="tb-picks" role="group" aria-label={msg('Круг')}>
      <Pick data-id="all" on={circle === null} hint={msg('Все круги')} onClick={() => setCircle(null)}>{msg('Все')}</Pick>
      {Array.from({ length: highestSlot + 1 }, (_, i) => <Pick key={i} data-id={String(i)} on={circle === i} hint={i ? msg`${i} круг` : msg('Заговоры')} onClick={() => setCircle(circle === i ? null : i)}>{i}</Pick>)}
    </div>
    <div className="gm-lay-list">
      {marks.length > 0 && <ul aria-label={msg('Состояния')}>{marks.map(({ state: id, name }) => <li key={id}><Button data-id={id} pressed={state === id} onClick={() => onPick({ state: id })}>
        <Art art={'condition:' + id} size={30} /><span><b>{name}</b></span></Button></li>)}</ul>}
      {failed ? <div className="gm-lay-wait"><p role="alert">{msg('Каталог заклинаний не открылся.')}</p><Button variant="secondary" onClick={() => again(n => n + 1)}>{msg('Повторить')}</Button></div>
        : !spells ? <p className="gm-lay-wait" role="status">{msg('Открываем заклинания…')}</p>
          : spells.length ? <ul aria-label={msg('Заклинания')}>{spells.map(row => <li key={row.key}><Button data-id={row.key} pressed={spell === row.key} onClick={() => onPick({ spell: row })}>
            <Art art={row.art} size={30} /><span><b>{row.name}</b><small>{row.level ? msg`${row.level} круг` : msg('Заговор')}</small></span></Button></li>)}</ul>
            : !marks.length && <p className="gm-lay-wait" role="status">{msg('Ничего не нашлось')}</p>}
    </div>
  </div>;
}
