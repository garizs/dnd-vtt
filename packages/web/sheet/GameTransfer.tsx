import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, FileUp, Download } from 'lucide-react';
import { gameSave, gameFileSize, readGameFile, type GameFile } from '@sheet/table/transfer';
import type { Character } from '@sheet/rules/character';
import { exportFile } from '@sheet/state/download';
import type { SessionResult } from '@vtt/shared/table/protocol.ts';
import { msg } from '../src/table/i18n.ts';
import { downloadResult, resultFileName } from '../src/table/session-result.ts';

export function GameOffer({ code, preview, compact, request }: {
  code: string; preview: (game: GameFile) => void; compact: boolean; request: (borrow: boolean) => void;
}) {
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  async function choose(file: File) {
    setReading(true);
    setError('');
    try {
      if (file.size > gameFileSize) throw Error(msg('Размер файла героя превышает 1 МиБ.'));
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

  return <section className="game-offer" data-compact={compact}>
    <div className="game-header">
      <h2>{msg('Игровой стол')}</h2>
      {code && <strong aria-label={msg`Код стола ${code}`}>{code}</strong>}
    </div>
    {!compact && <p>{msg('Уже играли здесь? Продолжите по нику без файла. Для первого входа возьмите файл из личного листа или создайте героя ниже.')}</p>}
    {error && <p className="warn-box" role="alert">{error}</p>}
    <input hidden ref={picker} data-testid="game-file" type="file" accept=".json,application/json"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void choose(file);
      }} />
    <button type="button" className="primary" disabled={reading} data-testid="game-import"
      onClick={() => picker.current?.click()}>
      <FileUp aria-hidden size={18} />
      {reading ? msg('Читаем файл…') : msg('Выбрать файл героя')}
    </button>
    <button type="button" data-testid="game-return" disabled={reading} onClick={() => request(false)}>
      {msg('Продолжить по нику')}
    </button>
    <button type="button" data-testid="game-borrow" disabled={reading} onClick={() => request(true)}>
      {msg('Взять героя у мастера')}
    </button>
    <a data-testid="game-quick-join" href={code ? '/j/' + code : '/play'}>
      {msg('Быстрый вход без листа')} <ArrowRight aria-hidden size={16} />
    </a>
  </section>;
}

export function GameDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const box = dialog.current!;
    box.showModal();
    return () => box.close();
  }, []);
  return <dialog className="sheet-session-dialog" ref={dialog} aria-label={title}
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="session-heading">
      <h2>{title}</h2>
      <button className="ghost" aria-label={msg('Закрыть')} onClick={close}>✕</button>
    </div>
    {children}
  </dialog>;
}

export function GameResult({ result, character, nickname, exit }: {
  result?: SessionResult; character: Character; nickname?: string; exit: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState('');
  const data = result ?? character;
  const filename = resultFileName(data.name);
  const slots = data.slotsUsed.reduce((sum, n) => sum + n, data.pactUsed);
  const { current, temp } = data.hp;
  return open ? <GameDialog title={msg('Сессия завершена')} close={() => setOpen(false)}>
    <section className="session-card game-result" data-testid="game-result">
      <h3>{data.name}</h3>
      <p>{msg`Хиты ${current}`}{temp > 0 && msg` · временные ${temp}`}<br />
        {msg`Потрачено ячеек ${slots}`}<br />
        {data.money && msg`Золото ${data.money.gp} зм · Опыт ${data.xp}`}</p>
      {nickname && <p>{msg`В следующий раз откройте QR-код и укажите ник «${nickname}». Файл для этого не нужен.`}</p>}
      <p>{result
        ? msg('Чтобы обновить личный лист, скачайте файл и откройте его через «Вернуть итоги». Перед сохранением проверьте изменения.')
        : msg('Чтобы забрать нового героя домой, скачайте файл. В списке персонажей личного листа выберите «Вернуть итоги».')}</p>
      {error && <p role="alert">{error}</p>}
      <button className="primary" data-testid="game-result-download" onClick={async () => {
        try {
          if (result) downloadResult(result);
          else await exportFile(gameSave(character), filename);
          setAttempted(true);
          setError('');
        } catch { setError(msg('Не удалось сохранить файл. Повторите попытку или попросите итоги у мастера.')); }
      }}><Download size={18} aria-hidden />{attempted ? msg('Скачать ещё раз') : msg('Скачать итоги')}</button>
      {attempted && <p role="status" data-testid="game-result-filename">{msg`Имя файла итогов — ${filename}`}</p>}
      <button onClick={exit}>{msg('Выйти из-за стола')}</button>
      {result && <p>{msg('Если файл потеряется, мастер сможет выдать его снова.')}</p>}
    </section>
  </GameDialog> : <button className="primary game-result-reopen" onClick={() => setOpen(true)}>{msg('Открыть итоги сессии')}</button>;
}
