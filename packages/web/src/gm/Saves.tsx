import { Button } from '@garizs/dnd-ui/Button';
import { Disclosure } from '@garizs/dnd-ui/Disclosure';
import { NumericField, TextField } from '@garizs/dnd-ui/Fields';
import { TableWindow, ToolButton, TwoStep } from '@garizs/dnd-ui/table/controls';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { SaveAction, SaveAnswer, SavePreview, SaveRow, SavesInfo } from '@vtt/shared/table/saves.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from '../table/i18n.ts';
import { act, daysOf, dayTitle, diskName, gameOf, heroChange, heroesOf, limitIn, limitText, lineOf, momentWord, readPreview, readSaves, readSteps, returnLines, sizeWord, wordsOf } from './saves.ts';
import './saves.css';

/** What the GM asks of the server, without the campaign. */
export type Deed = SaveAction extends infer A ? A extends SaveAction ? Omit<A, 'game'> : never : never;

/** The list of saves, as in a video game. It says and does nothing about the fight: saving works in anybody's turn. */
export function Saves({ view, disabled, onClose, at }: { view: View; disabled: boolean; onClose(): void; at?: 'second' }): ReactNode {
  const { saved } = view, game = gameOf(view);
  const [info, setInfo] = useState<SavesInfo>(), [lost, lose] = useState(''), [tries, retry] = useState(0);
  const [busy, work] = useState<string>(), [error, fail] = useState(''), [done, say] = useState('');
  const [asked, ask] = useState<{ preview: SavePreview; hero?: string }>();
  const reading = useRef(0), running = useRef(false), here = useRef(true), where = useRef<HTMLDetailsElement>(null);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // The table is on its way to another campaign: the list of this one would only be refused.
  const leaving = !!busy?.startsWith('apart');
  useEffect(() => {
    if (leaving) return;
    const cancel = new AbortController(), id = ++reading.current;
    readSaves(game, cancel.signal).then(info => { if (id === reading.current) { setInfo(info); lose(''); } },
      error => { if (id === reading.current && !cancel.signal.aborted) lose(wordsOf(error)); });
    return () => cancel.abort();
    // The connection is back: whatever could not be read before is read again.
  }, [game, saved?.n, tries, disabled, leaving]);

  /** One press, one request. What the last one has said stays till the answer: the rows below must not jump under the pointer. */
  async function once(key: string, run: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    work(key);
    try { await run(); } catch (error) { fail(wordsOf(error)); say(''); } finally { running.current = false; work(undefined); }
  }
  /** key names the button that waits. */
  const deed = (key: string, cmd: Deed, after: (answer: SaveAnswer) => void) => once(key, async () => {
    const answer = await act({ ...cmd, game } as SaveAction);
    if (!here.current) return;
    fail(''); say('');
    if (answer.info) { reading.current++; setInfo(answer.info); lose(''); } else retry(n => n + 1);
    after(answer);
  });
  const look = (row: SaveRow, hero?: string) => once((hero ?? 'return') + row.id, async () => {
    const preview = await readPreview(game, row.id);
    fail(''); say(''); ask({ preview, hero });
  });

  /** What is wrong with the second folder is put right at the very end of a long list. */
  const elsewhere = (words: string) => words === info?.second?.note && <ToolButton hint={msg('Открыть «Где хранятся»')} onClick={() => {
    where.current!.open = true;
    where.current!.querySelector<HTMLInputElement>(`[data-testid="${testId('saves-second')}"]`)!.focus();
  }}>{msg('Другая папка')}</ToolButton>;

  const today = info?.today ?? '', off = disabled || !!saved?.returning || !!busy, part = { busy, off };
  const close = () => { ask(undefined); fail(''); };
  /** Came in anew since: the sheet is the same, and the figure has another number. */
  const figureNow = (preview: SavePreview, hero: string) => preview.heroes.find(h => h.id === hero)?.now?.id ?? hero;
  const confirm = asked && { preview: asked.preview, today, busy: busy === 'confirm', error, onNo: close };
  return <>
    <TableWindow open className="gm-saves-window" title={msg('Сохранения')} data-testid={testId('saves-window')} onClose={onClose}>
      <div className="gm-saves-top">
        {saved?.bad && <p role="alert" data-tone="bad">{saved.bad}{elsewhere(saved.bad)}</p>}
        {saved?.note && <p role="alert" data-tone="note">{saved.note}{elsewhere(saved.note)}</p>}
        <SaveForm busy={busy === 'save'} off={!!saved?.returning || !!busy} onSave={(name, clear) => deed('save', { kind: 'save', ...name && { name } }, () => { clear(); say(msg('Сохранено')); })} />
        {error && !asked && error !== lost && error !== saved?.bad && <p role="alert" data-tone="bad">{error}</p>}
        {lost && <p role="alert" data-tone="bad">{lost}<ToolButton sign="refresh" hint={msg('Загрузить список ещё раз')} onClick={() => retry(n => n + 1)}>{msg('Повторить')}</ToolButton></p>}
        {info?.warning && <p role="status" data-tone="note">{info.warning}</p>}
        <p className="gm-saves-done" role="status" data-testid={testId('saves-status')}>{saved?.returning ? msg('Возвращаемся…') : done}</p>
      </div>
      {info ? <>
        <SaveList info={info} {...part} onReturn={row => look(row)} onHero={look}
          onApart={row => deed('apart' + row.id, { kind: 'apart', id: row.id }, onClose)}
          onDelete={row => deed('delete' + row.id, { kind: 'delete', id: row.id }, () => say(msg('Удалено')))} />
        <Steps game={game} today={today} {...part} onReturn={row => look(row)} />
        <Disclosure ref={where} className="gm-saves-more" indicator="chevron" open={at === 'second'}
          onToggle={e => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest' }); }} summary={msg('Где хранятся')}>
          <Storage info={info} {...part} focus={at === 'second'} onDeed={(key, cmd) => deed(key, cmd, () => say(msg('Готово')))} />
        </Disclosure>
      </> : !lost && <p className="gm-saves-empty">{msg('Загружаем список…')}</p>}
    </TableWindow>
    {confirm && (asked.hero
      ? <HeroDialog {...confirm} hero={asked.hero} onYes={() => deed('confirm', { kind: 'hero', id: asked.preview.row.id, hero: figureNow(asked.preview, asked.hero!) }, () => { close(); say(msg('Герой возвращён')); })} />
      : <ReturnDialog {...confirm} onYes={() => deed('confirm', { kind: 'return', id: asked.preview.row.id }, () => { close(); onClose(); })} />)}
  </>;
}

function SaveForm({ busy, off, onSave }: { busy: boolean; off: boolean; onSave(name: string, clear: () => void): void }) {
  const [name, write] = useState('');
  return <form className="gm-saves-now" onSubmit={event => { event.preventDefault(); if (!off) onSave(name.trim(), () => write('')); }}>
    <TextField data-testid={testId('saves-name')} aria-label={msg('Название, если нужно')} placeholder={msg('Название, если нужно')} maxLength={60} autoComplete="off" value={name} onValueChange={write} />
    <ToolButton type="submit" variant="primary" data-testid={testId('saves-now')} hint={msg('Сохранить игру сейчас. Можно и посреди чужого хода')} pending={busy} disabled={off}>{msg('Сохранить')}</ToolButton>
  </form>;
}

type RowPart = { /** The button that waits for its answer. */ busy?: string; off: boolean; onReturn(row: SaveRow): void };
type ListPart = RowPart & { onHero(row: SaveRow, hero: string): void; onApart(row: SaveRow): void; onDelete(row: SaveRow): void };

/** opened: the row whose three deeds are shown from the start. */
export function SaveList({ info, opened, ...part }: ListPart & { info: SavesInfo; opened?: string }): ReactNode {
  const [open, show] = useState(opened);
  if (!info.rows.length) return <p className="gm-saves-empty">{msg('Сохранений пока нет')}</p>;
  return <div className="gm-saves">{daysOf(info.rows, info.today).map(({ day, title, rows }) => <section key={day} aria-label={title}>
    <h3>{title}</h3>
    <ul role="list">{rows.map(row => {
      const heroes = heroesOf(row), on = open === row.id;
      return <li key={row.id} data-open={on || undefined}>
        <Button className="gm-saves-row" data-testid={testId('saves-row')} data-id={row.id} data-kind={row.kind} expanded={on} onClick={() => show(on ? undefined : row.id)}>
          <b>{lineOf(row)}</b>
          {heroes && <small>{heroes}</small>}
          {!!row.missing?.length && <small data-tone="note">{msg`Без карт: ${row.missing.join(', ')}`}</small>}
          {row.only && <small data-tone="note">{msg('Только во второй папке')}</small>}
        </Button>
        {on && <Deeds row={row} {...part} blocked={row.only && info.second?.state === 'lost' ? msg('Вторая папка недоступна') : undefined} />}
      </li>;
    })}</ul>
  </section>)}</div>;
}

function Deeds({ row, busy, off, blocked, onReturn, onHero, onApart, onDelete }: ListPart & { row: SaveRow; blocked?: string }) {
  // A hero without a sheet has no level here, and nothing of its own to return.
  const heroes = row.about?.heroes.filter(hero => hero.level) ?? [], name = lineOf(row), part = { disabled: off, blocked };
  return <div className="gm-saves-deeds" role="group" aria-label={name}>
    <ToolButton {...part} sign="undo" data-testid={testId('saves-return')} data-id={row.id} hint={msg('Сначала покажем, что изменится')}
      pending={busy === 'return' + row.id} onClick={() => onReturn(row)}>{msg('Вернуться сюда')}</ToolButton>
    <ToolButton {...part} sign="copy" data-testid={testId('saves-apart')} hint={msg('Нынешняя кампания останется в списке нетронутой')}
      pending={busy === 'apart' + row.id} onClick={() => onApart(row)}>{msg('Открыть отдельной кампанией')}</ToolButton>
    {row.kind === 'own' && <TwoStep {...part} sign="trash" data-testid={testId('saves-delete')} hint={msg('Удалить сохранение')} ask={msg`Нажмите ещё раз, чтобы удалить: ${row.name || name}`}
      pending={busy === 'delete' + row.id} onConfirm={() => onDelete(row)}>{msg('Удалить')}</TwoStep>}
    {heroes.length > 0 && <div role="group" aria-label={msg('Вернуть только героя')}>
      <span aria-hidden="true">{msg('Вернуть только героя')}</span>
      {heroes.map(hero => <ToolButton key={hero.id} {...part} sign="user" signSize={16} data-testid={testId('saves-hero')} data-id={hero.id}
        hint={msg`Вернуть только героя: ${hero.name}`} pending={busy === hero.id + row.id} onClick={() => onHero(row, hero.id)}>{hero.name}</ToolButton>)}
    </div>}
  </div>;
}

/** The last actions, folded. There are two hundred of them, so they are asked for only when unfolded. */
function Steps({ game, today, ...part }: RowPart & { game: string; today: string }) {
  const [rows, show] = useState<SaveRow[]>(), [lost, lose] = useState('');
  function open(on: boolean) {
    if (!on) return;
    lose('');
    readSteps(game).then(show, error => lose(wordsOf(error)));
  }
  return <Disclosure className="gm-saves-more" indicator="chevron" data-testid={testId('saves-steps')} summary={msg('Последние действия')} onOpenChange={open}>
    {lost ? <p role="alert" data-tone="bad">{lost}<ToolButton sign="refresh" hint={msg('Загрузить список ещё раз')} onClick={() => open(true)}>{msg('Повторить')}</ToolButton></p>
      : rows ? <StepList rows={rows} today={today} {...part} /> : <p className="gm-saves-empty">{msg('Загружаем список…')}</p>}
  </Disclosure>;
}

export function StepList({ rows, today, busy, off, onReturn }: RowPart & { rows: readonly SaveRow[]; today: string }): ReactNode {
  if (!rows.length) return <p className="gm-saves-empty">{msg('Действий пока нет')}</p>;
  return <div className="gm-saves">{daysOf(rows, today).map(({ day, title, rows }) => <section key={day} aria-label={title}>
    <h3>{title}</h3>
    <ul role="list">{rows.map(row => <li key={row.id} className="gm-saves-step">
      <span>{lineOf(row)}</span>
      <ToolButton sign="undo" signSize={16} data-testid={testId('saves-return')} data-id={row.id} hint={msg('Сначала покажем, что изменится')} disabled={off}
        pending={busy === 'return' + row.id} onClick={() => onReturn(row)}>{msg('Вернуться сюда')}</ToolButton>
    </li>)}</ul>
  </section>)}</div>;
}

const states = { ok: msg('Всё скопировано'), late: msg('Копируется'), lost: msg('Папка недоступна') };

/** How much room the saves take and where the second copy of them lies. */
export function Storage({ info, busy, off, focus, onDeed }: { info: SavesInfo; busy?: string; off: boolean; focus?: boolean; /** key names the button. */ onDeed(key: string, cmd: Deed): void }): ReactNode {
  const { second, disks, free } = info;
  const [limit, setLimit] = useState(limitText(info.limit)), [path, setPath] = useState('');
  useEffect(() => setPath(''), [second?.path]);
  const gb = limitIn(limit), to = path.trim(), last = second?.at !== undefined ? msg`, последняя копия: ${momentWord(second.at, info.today).toLowerCase()}` : '';
  return <div className="gm-saves-storage">
    <p>{msg`Занято ${sizeWord(info.bytes)}`}{free !== null && ', ' + msg`свободно на диске ${sizeWord(free)}`}</p>
    <form onSubmit={event => { event.preventDefault(); if (gb && !off) onDeed('limit', { kind: 'limit', gb }); }}>
      <NumericField label={msg('Предел, ГБ')} data-testid={testId('saves-limit')} autoComplete="off" maxLength={6} value={limit} onValueChange={setLimit}
        error={gb ? undefined : msg('От 1 до 1000 ГБ')} />
      <Button type="submit" disabled={off || !gb} pending={busy === 'limit'}>{msg('Изменить')}</Button>
    </form>
    <h4>{msg('Вторая папка')}</h4>
    {second ? <p data-tone={second.state === 'lost' ? 'bad' : undefined}><b>{second.path}</b> {second.state === 'late' && second.note ? msg('Скопировано не всё') : states[second.state]}{last}</p>
      : <p>{msg('Не выбрана. Сломается диск — пропадут и кампания, и её копии')}</p>}
    <small>{msg('Если папку синхронизирует облако, туда попадут герои и заметки игроков')}</small>
    {disks.length > 0 && <div className="gm-saves-disks" role="group" aria-label={msg('Хранить копии на диске')}>
      <span aria-hidden="true">{msg('Хранить на диске')}</span>
      {disks.map(({ path, free }) => <ToolButton key={path} data-id={path} hint={msg`Хранить копии на диске ${diskName(path)}`} disabled={off}
        pending={busy === 'disk' + path} onClick={() => onDeed('disk' + path, { kind: 'second', path })}>{msg`${diskName(path)} · свободно ${sizeWord(free)}`}</ToolButton>)}
    </div>}
    <form onSubmit={event => { event.preventDefault(); if (to && !off) onDeed('second', { kind: 'second', path: to }); }}>
      <TextField label={msg('Другая папка')} data-testid={testId('saves-second')} autoComplete="off" spellCheck={false} maxLength={1024} autoFocus={focus} value={path} onValueChange={setPath} />
      <Button type="submit" disabled={off || !to} pending={busy === 'second'}>{msg('Хранить здесь')}</Button>
    </form>
    {second && <Button data-id="none" disabled={off} pending={busy === 'none'} onClick={() => onDeed('none', { kind: 'second', path: null })}>{msg('Не хранить во второй папке')}</Button>}
  </div>;
}

type DialogProps = { preview: SavePreview; today: string; busy: boolean; error?: string; onYes(): void; onNo(): void };

/** What will change, before anything does. */
export function ReturnDialog({ preview, ...part }: DialogProps): ReactNode {
  return <Confirm title={msg('Вернуться сюда')} preview={preview} {...part} yes={msg('Вернуться')} note={msg('Передумаете — вернитесь на «Перед возвратом»')}>
    {returnLines(preview).map(line => <li key={line}>{line}</li>)}</Confirm>;
}

export function HeroDialog({ preview, hero, ...part }: DialogProps & { hero: string }): ReactNode {
  const { row, now, fight, heroes } = preview, name = row.about?.heroes.find(h => h.id === hero)?.name ?? '', change = heroes.find(h => h.id === hero);
  const title = msg('Вернуть только героя'), yes = msg('Вернуть'), note = msg('Это видно в журнале и отменяется');
  // The rest of the refusals only the table knows: they come as its answer.
  if (change && !change.now) return <Confirm title={title} preview={preview} {...part} yes={yes} blocked
    note={msg('Вместе со всей игрой его вернёт «Вернуться сюда»')}>
    <li>{msg`${name}: сейчас этого героя нет в игре, вернуть его отдельно нельзя`}</li></Confirm>;
  return <Confirm title={title} preview={preview} {...part} yes={yes} note={note}>
    <li>{msg`${name}: вернутся сборка, вещи, деньги и заклинания`}</li>
    {fight ? <li>{msg('Хиты, эффекты и место останутся нынешними')}</li> : change?.then && <>
      {(change.then.hp || change.then.dead) && <li>{heroChange({ ...change, name: msg('Хиты') })}</li>}
      <li>{row.about?.scene === now.scene ? msg('Эффекты и место тоже будут как тогда') : msg('Эффекты тоже будут как тогда, место останется нынешним')}</li></>}</Confirm>;
}

function Confirm({ title, preview: { row }, today, busy, error, yes, note, blocked, onYes, onNo, children }: Omit<DialogProps, 'preview'> & { title: string; preview: SavePreview; yes: string; note: string; blocked?: boolean; children: ReactNode }) {
  return <TableWindow open className="gm-saves-ask" title={title} subtitle={dayTitle(row.day, today) + ', ' + lineOf(row)} onClose={onNo} footer={<>
    <Button variant="primary" data-testid={testId('saves-confirm')} pending={busy} disabled={blocked} onClick={onYes}>{yes}</Button>
    <Button variant="secondary" disabled={busy} onClick={onNo}>{msg('Нет')}</Button></>}>
    {error && <p className="gm-saves-error" role="alert">{error}</p>}
    <ul className="gm-saves-changes" role="list">{children}</ul>
    <small className="gm-saves-note">{note}</small>
  </TableWindow>;
}
