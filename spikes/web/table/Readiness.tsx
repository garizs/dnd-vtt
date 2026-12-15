import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { readiness } from './connection.ts';
import './readiness.css';

type Report = { files: number; problems: string[]; freeMiB: number | null; id: string };

export function Readiness({ playUrl }: { playUrl?: string }) {
  const [report, setReport] = useState<Report>();
  const [qr, setQR] = useState('');
  const [network, setNetwork] = useState({ page: false, socket: false });
  const [error, setError] = useState('');
  const [pass, repeat] = useState(0);
  const local = !playUrl || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(playUrl).hostname);
  useEffect(() => {
    let stopped = false;
    let timer: number;
    setError('');
    setReport(undefined);
    setQR('');
    setNetwork({ page: false, socket: false });
    async function check() {
      const info: Report = await readiness();
      if (stopped) return;
      setReport(info);
      if (!playUrl || local) return;
      const data = await QRCode.toDataURL(new URL('/check/' + info.id, playUrl).href, { width: 360, margin: 3 });
      if (stopped) return;
      setQR(data);
      async function poll() {
        if (stopped) return;
        const result = await readiness(info.id);
        if (stopped) return;
        setNetwork(result);
        if (!result.socket) timer = window.setTimeout(() => { void poll().catch(fail); }, 1500);
      }
      await poll();
    }
    function fail() { if (!stopped) setError('Проверка прервана или код устарел. Запустите её ещё раз.'); }
    void check().catch(fail);
    return () => { stopped = true; clearTimeout(timer); };
  }, [pass, playUrl, local]);
  const disk = report?.freeMiB;
  return <div className="check-table" data-testid="readiness">
    <h3>Кампания на этом ПК</h3>
    {report ? <>
      {report.problems.length ? <div role="alert">Не найдены файлы
        <ul>{report.problems.map(label => <li key={label}>{label}</li>)}</ul></div>
        : <p>{report.files ? 'Карты и изображения найдены · ' + report.files : 'Внешних файлов у кампании нет'}</p>}
      {disk == null ? <p>Не удалось измерить свободное место.</p> :
        <p>Свободно {disk > 1024 ? (disk / 1024).toFixed(1) + ' ГиБ' : disk + ' МиБ'}
          {disk < 512 && <b> · Мало места для карт и резервных копий</b>}</p>}
    </> : !error && <p>Проверяем файлы…</p>}
    <h3>Связь с телефоном</h3>
    {local ? <p>Сейчас стол доступен только на этом ПК. Подключите ПК к домашней сети и перезапустите стол в сетевом режиме.</p>
      : network.socket ? <p role="status" data-testid="link-ok">Страница открылась, связь для игры работает.</p>
      : !error && <><p>Откройте этот QR с телефона в той же сети Wi-Fi. Проверка действует две минуты и не занимает место игрока.</p>
        {qr && <img src={qr} alt="Проверить связь со столом" />}
        {network.page ? <p role="status">Страница открылась. Ждём соединения для игры.</p>
          : <small>Если страница не открывается, сверьте Wi-Fi на обоих устройствах. Гостевая сеть может разделять участников.</small>}
      </>}
    {error && <p role="alert">{error}</p>}
    <button className="wide" onClick={() => repeat(pass + 1)}>Проверить ещё раз</button>
  </div>;
}
