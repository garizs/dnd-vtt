import { Button } from '@garizs/dnd-ui/Button';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { readiness } from './connection.ts';
import { msg } from './i18n.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import './readiness.css';

type Report = { files: number; problems: string[]; freeMiB: number | null; id: string };
type Timing = {
  status: 'running' | 'complete' | 'partial';
  sent: number; received: number; median: number | null; p95: number | null;
};
type Network = { page: boolean; socket: boolean; timing?: Timing };

function delay(ms: number) {
  return msg`${ms.toLocaleString('ru', { maximumFractionDigits: 1 })} мс`;
}

function TimingResult({ timing }: { timing?: Timing }) {
  return <section className="check-timing">
    <strong>{msg('Задержка WebSocket')}</strong>
    {timing ? <div data-testid={testId('rtt-result')} data-status={timing.status}>
      <span>{msg('Ответов ')}<span data-testid={testId('rtt-count')}>{msg`${timing.received} из 20`}</span></span>
      {timing.status === 'running' && <small>{msg`Идёт замер · запрос ${timing.sent} из 20`}</small>}
      {timing.median != null && timing.p95 != null &&
        <strong>{msg('Медиана ')}<span data-testid={testId('rtt-median')}>{delay(timing.median)}</span>
          {msg(' · 95-й процентиль ')}<span data-testid={testId('rtt-p95')}>{delay(timing.p95)}</span></strong>}
      {timing.status === 'partial' && <small className="check-partial">
        {msg('Не все ответы получены. Повторите замер на телефоне или откройте новый QR-код.')}
      </small>}
    </div> : <p>{msg('Для замера нажмите «Измерить задержку» на телефоне. Оставьте оба окна открытыми.')}</p>}
    <small>{msg('Только обмен сообщениями между ПК и телефоном. Время хода и отрисовки сюда не входит.')}</small>
  </section>;
}

export function Readiness({ playUrl }: { playUrl?: string }) {
  const [report, setReport] = useState<Report>();
  const [qr, setQR] = useState('');
  const [network, setNetwork] = useState<Network>({ page: false, socket: false });
  const [error, setError] = useState('');
  const [pass, repeat] = useState(0);
  const local = !playUrl || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(playUrl).hostname);
  useEffect(() => {
    let stopped = false;
    let timer: number;
    let probe: string | undefined;
    setError('');
    setReport(undefined);
    setQR('');
    setNetwork({ page: false, socket: false });
    async function check() {
      const info: Report = await readiness();
      probe = info.id;
      if (stopped) return release();
      setReport(info);
      if (!playUrl || local) return release();
      const data = await QRCode.toDataURL(new URL('/check/' + info.id, playUrl).href, { width: 360, margin: 3 });
      if (stopped) return;
      setQR(data);
      async function poll() {
        if (stopped) return;
        const result: Network = await readiness(info.id);
        if (stopped) return;
        setNetwork(result);
        // Timing is started or repeated on the phone. Never poll outside
        // this dialog or after the two-minute ticket has expired.
        timer = window.setTimeout(() => { void poll().catch(fail); }, result.timing?.status === 'running' ? 400 : 1500);
      }
      await poll();
    }
    function release() {
      stopped = true;
      clearTimeout(timer);
      if (probe) void readiness(probe, 'cancel').catch(() => {});
      probe = undefined;
    }
    function fail() {
      if (stopped) return;
      setError(msg('Проверка прервана или код устарел. Запустите её ещё раз.'));
      release();
    }
    window.addEventListener('pagehide', release);
    void check().catch(fail);
    return () => { window.removeEventListener('pagehide', release); release(); };
  }, [pass, playUrl, local]);
  const disk = report?.freeMiB;
  return <div className="check-table" data-testid={testId('readiness')}>
    <h3>{msg('Кампания на этом ПК')}</h3>
    {report ? <>
      {report.problems.length ? <div role="alert">{msg('Не найдены файлы')}
        <ul>{report.problems.map(label => <li key={label}>{label}</li>)}</ul></div>
        : <p>{report.files ? msg('Карты и изображения найдены · ') + report.files : msg('Внешних файлов у кампании нет')}</p>}
      {disk == null ? <p data-part="disk">{msg('Не удалось измерить свободное место.')}</p> :
        <p data-part="disk">{msg('Свободно ')}{disk > 1024
          ? msg`${(disk / 1024).toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ГиБ`
          : msg`${disk.toLocaleString('ru-RU')} МиБ`}
          {disk < 512 && <b>{msg(' · Мало места для карт и сохранений')}</b>}</p>}
    </> : !error && <p>{msg('Проверяем файлы…')}</p>}
    <h3>{msg('Связь с телефоном')}</h3>
    {local ? <p>{msg('Сейчас стол доступен только на этом ПК. Подключите ПК к домашней сети и перезапустите стол в сетевом режиме.')}</p>
      : network.socket ? <>
        <p role="status" data-testid={testId('link-ok')}>{msg('Страница открылась, связь для игры работает.')}</p>
        {(!error || (network.timing && network.timing.status !== 'running')) && <TimingResult timing={network.timing} />}
      </>
      : !error && <><p>{msg('Откройте этот QR с телефона в той же сети Wi-Fi. Проверка действует две минуты и не занимает место игрока.')}</p>
        {qr && <img src={qr} alt={msg("Проверить связь со столом")} data-testid={testId('readiness-qr')} />}
        {network.page ? <p role="status">{msg('Страница открылась. Ждём соединения для игры.')}</p>
          : <small>{msg('Если страница не открывается, сверьте Wi-Fi на обоих устройствах. Гостевая сеть может разделять участников.')}</small>}
      </>}
    {error && <p role="alert">{error}</p>}
    <Button variant="secondary" data-testid={testId('readiness-repeat')} onClick={() => repeat(pass + 1)}>{msg('Проверить ещё раз')}</Button>
  </div>;
}
