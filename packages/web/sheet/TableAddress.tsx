import { msg } from '../src/table/i18n.ts';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import jsQR from 'jsqr';
import { parseAddress } from '../../shared/src/table/address.ts';
import { testId } from '../../shared/src/table/test-ids.ts';
import './table-address.css';

type Props = {
  address: string;
  setAddress: (address: string) => void;
  setCode: (code: string) => void;
  disabled: boolean;
};

type Detector = { detect: (image: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
function detector() {
  const { BarcodeDetector } = window as Window & {
    BarcodeDetector?: new (options: { formats: string[] }) => Detector;
  };
  try { return BarcodeDetector && new BarcodeDetector({ formats: ['qr_code'] }); }
  catch { return; }
}

// All frames stay on this device. Limit canvas size and scan rate on small phones.
function reader() {
  const canvas = document.createElement('canvas');
  let native = detector();
  let attempts = 0;
  return async (video: HTMLVideoElement) => {
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    if (native && ++attempts % 4 !== 0) {
      try { return (await native.detect(video))[0]?.rawValue; }
      catch { native = undefined; }
    }
    const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(scale * video.videoWidth), height = Math.round(scale * video.videoHeight);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error();
    ctx.drawImage(video, 0, 0, width, height);
    return jsQR(ctx.getImageData(0, 0, width, height).data, width, height)?.data;
  };
}

const manual = msg('Введите адрес ПК и код вручную.');

export function TableAddress({ address, setAddress, setCode, disabled }: Props) {
  const hint = useId();
  const modal = useRef<HTMLDialogElement>(null);
  const camera = useRef<HTMLVideoElement>(null);
  const run = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState('');
  const [checked, setChecked] = useState(false);
  const invalid = checked && !!address && !parseAddress(address);
  const stop = () => run.current?.abort();
  useLayoutEffect(() => stop, [disabled]);

  function fill(value: string, scanned = false) {
    const parsed = parseAddress(value);
    setChecked(false);
    if (parsed?.code) {
      setAddress(parsed.origin);
      setCode(parsed.code);
      setNotice(msg('Сверьте адрес и код, затем нажмите «Подключиться».'));
    } else if (scanned) {
      setNotice(msg('Нужен QR приглашения на экране стола. ') + manual);
    } else {
      setNotice('');
      setAddress(value);
    }
  }

  async function scan() {
    const box = modal.current, video = camera.current;
    if (disabled || run.current || !box || !video) return;
    setChecked(false);
    if (!navigator.mediaDevices?.getUserMedia || !box.showModal) {
      setNotice(msg('Камера недоступна. ') + manual);
      return;
    }
    setNotice('');
    const controller = run.current = new AbortController();
    const { signal } = controller;
    let frame: number | undefined;
    let stream: MediaStream | undefined;
    function fail(message: string) {
      if (!signal.aborted) {
        controller.abort();
        setNotice(message + ' ' + manual);
      }
    }
    const timeout = window.setTimeout(() => fail(msg('Время сканирования истекло.')), 90_000);
    signal.addEventListener('abort', () => {
      run.current = null;
      window.clearTimeout(frame);
      window.clearTimeout(timeout);
      stream?.getTracks().forEach(track => track.stop());
      video.pause();
      video.srcObject = null;
      box.close();
    }, { once: true });
    window.addEventListener('pagehide', stop, { signal });
    window.addEventListener('keydown', event => {
      // The scanner is nested in the connection dialog. Escape closes only
      // the top layer, even if the browser dispatches cancel after keydown.
      if (event.key === 'Escape') event.preventDefault();
      if (event.key === 'Escape' || event.key === 'Control' || event.ctrlKey) stop();
    }, { signal });
    document.addEventListener('visibilitychange', stop, { signal });
    const panel = box.closest('details');
    panel?.addEventListener('toggle', () => { if (!panel.open) stop(); }, { signal });
    try {
      box.showModal();
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
      // The permission prompt can outlive this dialog or the entire sheet tab.
      if (signal.aborted) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => fail(msg('Камера отключена.')), { signal }));
      video.srcObject = stream;
      await video.play();
      const read = reader();
      const tick = async () => {
        if (signal.aborted) return;
        try {
          const value = await read(video);
          if (signal.aborted) return;
          if (value) {
            controller.abort();
            fill(value, true);
          } else frame = window.setTimeout(tick, 180);
        } catch { fail(msg('Не удалось прочитать QR.')); }
      };
      void tick();
    } catch (err) {
      fail(err instanceof DOMException && err.name === 'NotAllowedError'
        ? msg('Нет доступа к камере.') : msg('Не удалось запустить камеру.'));
    }
  }

  return <div className="table-address">
    <button type="button" data-testid={testId('sheet-scan')} disabled={disabled} onClick={scan} aria-haspopup="dialog">
      <ScanLine size={20} aria-hidden />{msg('Сканировать QR')}
    </button>
    <label>{msg('Адрес ПК мастера')}
      <input type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
        disabled={disabled} data-testid={testId('sheet-address')} placeholder="192.168.1.10:8080" value={address}
        aria-describedby={hint} aria-invalid={invalid} onBlur={() => setChecked(true)}
        onChange={e => fill(e.target.value)} />
    </label>
    <small id={hint} role="status" data-testid={testId('sheet-address-hint')}>
      {invalid ? msg('Проверьте адрес ПК или вставьте ссылку с экрана стола.') : notice || msg('Для порта 8080 достаточно ввести IP.')}
    </small>
    <dialog ref={modal} data-testid={testId('sheet-scan-dialog')} aria-label={msg("Сканирование QR")} onCancel={stop} onClose={e => { if (!e.currentTarget.open) stop(); }}>
      <h2>{msg('Наведите камеру на QR стола')}</h2>
      <video data-testid={testId('sheet-camera')} ref={camera} muted playsInline autoPlay />
      <button type="button" data-testid={testId('sheet-scan-stop')} onClick={stop}>{msg('Закрыть камеру')}</button>
    </dialog>
  </div>;
}
