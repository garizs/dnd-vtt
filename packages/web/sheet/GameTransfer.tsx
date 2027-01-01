import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { useModal } from '@garizs/dnd-ui/Sheet';
import { gameFileSize, readGameFile, type GameFile } from '@garizs/sheet-host';
import { useRef, useState, type ReactNode } from 'react';
import { Armchair, FileUp, Undo2, UserCheck, UserPlus, Zap } from 'lucide-react';
import { testId } from '../../shared/src/table/test-ids.ts';
import { msg } from '../src/table/i18n.ts';
import { savedSeats } from '../src/table/saved-seats.ts';
import { WayRow } from '../src/table/WayRow.tsx';

export function GameOffer({ code, preview, compact, request, join, create }: {
  code: string; preview: (game: GameFile) => void; compact: boolean; request: (borrow: boolean) => void;
  /** A hero of this phone is on the screen: he goes to the table himself. */
  join?: () => void;
  /** A new hero, made step by step on this phone. */
  create?: () => void;
}) {
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  // Whoever has played from this phone comes back, everybody else is here for the first time.
  const [nick] = useState(() => savedSeats()[0]?.nickname);

  async function choose(file: File) {
    setReading(true);
    setError('');
    try {
      if (file.size > gameFileSize) throw Error(msg('Размер файла героя превышает 2 МиБ.'));
      const text = await file.text().catch(() => { throw Error(msg('Файл недоступен. Сохраните его на телефоне и повторите выбор.')); });
      // A delayed read must not open a preview after leaving the list or
      // reconnecting to a previously approved seat.
      if (picker.current) preview(readGameFile(text));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  }

  const back = <WayRow icon={<Undo2 aria-hidden />} main={!join && !!nick} data-testid={testId('game-return')} disabled={reading} onClick={() => request(false)}
    title={msg('Вернуться к герою')} note={nick ? msg`По нику «${nick}» или имени героя` : msg('По нику или имени героя')} />;
  return <section className="game-offer" data-testid={testId('game-offer')} data-compact={compact}>
    <div className="game-header">
      <h2>{msg('Вход за стол')}</h2>
      {code && <strong data-testid={testId('game-code')} aria-label={msg`Код стола ${code}`}>{code}</strong>}
    </div>
    {error && <p className="warn-box" role="alert">{error}</p>}
    <input hidden ref={picker} data-testid={testId('game-file')} type="file" accept=".json,application/json"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void choose(file);
      }} />
    {join && <WayRow icon={<Armchair aria-hidden />} main data-testid={testId('game-join')} onClick={join} title={msg('За стол с этим героем')} note={msg('Лист останется открыт, а ходить и бросать можно с телефона')} />}
    {!compact && <h3>{msg('Уже играю')}</h3>}
    {back}
    {!compact && <h3>{msg('Впервые здесь')}</h3>}
    <WayRow icon={<FileUp aria-hidden />} main={!join && !nick} disabled={reading} data-testid={testId('game-import')} onClick={() => picker.current?.click()}
      title={reading ? msg('Читаем файл…') : msg('Герой из файла')} note={msg('В личном листе: меню героя, «Сохранить в файл»')} />
    <WayRow icon={<Zap aria-hidden />} data-testid={testId('game-quick-join')} href={code ? '/j/' + code : '/play'}
      title={msg('Быстрый герой')} note={msg('Только имя, лист на бумаге')} />
    <WayRow icon={<UserCheck aria-hidden />} data-testid={testId('game-borrow')} disabled={reading} onClick={() => request(true)}
      title={msg('Взять свободного героя')} note={msg('Готовый, за него никто не играет')} />
    {create && <WayRow icon={<UserPlus aria-hidden />} data-testid={testId('game-create')} onClick={create}
      title={msg('Создать героя с листом')} note={msg('По шагам, числа считаются сами')} />}
  </section>;
}

export function GameDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useModal(dialog, close);
  return <dialog className="sheet-session-dialog" ref={dialog} aria-label={title}
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="session-heading">
      <h2>{title}</h2>
      <button className="ghost" data-testid={testId('dialog-close')} aria-label={msg('Закрыть')} onClick={close}><SystemSymbol id="system:close"/></button>
    </div>
    {children}
  </dialog>;
}
