import { msg } from './i18n.ts';
import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { KeyRound, RefreshCw, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { recoveryLifetime, type Token } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Editor.tsx';
import './recovery.css';

const text = {
  recover: msg('Вернуть героя'),
  transfer: msg('Передать героя'),
  transferTitle: msg('Передать героя на другой телефон'),
  phoneHint: msg('Сообщите код лично мастеру и дождитесь передачи героя. Оставьте это окно открытым.'),
  privateCode: msg('Код для мастера'),
  lifetime: msg('Код действует до 2 минут. Не показывайте его другим игрокам.'),
  requesting: msg('Получаем код…'),
  unavailable: msg('Код недоступен. Запросите новый, когда соединение восстановится.'),
  expired: msg('Время кода истекло. Запросите новый и сообщите его мастеру.'),
  newCode: msg('Получить новый код'),
  close: msg('Закрыть'),
  online: msg('Герой сейчас подключён с другого устройства.'),
  offline: msg('Герой сейчас не в сети.'),
  revoke: msg('Прежний телефон потеряет доступ. Позиция, ход и запас движения сохранятся.'),
  gmHint: msg('Игрок открывает ссылку или сканирует QR и нажимает «Вернуть героя». Введите код с его экрана.'),
  enterCode: msg('Код с нового телефона'),
};

type Props = { send: Send; disabled: boolean };
const validPin = (pin: string | undefined): pin is string => !!pin && /^\d{6}$/.test(pin);

export function RecoverPhone({ send, disabled, pin, error }: Props & { pin?: string; error?: string }) {
  const [open, setOpen] = useState(false);
  const [requested, setRequested] = useState(false);
  const [code, setCode] = useState<{ pin: string; deadline: number }>();
  const [expired, setExpired] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);

  // The connection clears pin on disconnect, on a new request, and on cancellation.
  useEffect(() => {
    setCode(validPin(pin) ? { pin, deadline: Date.now() + recoveryLifetime } : undefined);
    setExpired(false);
  }, [pin]);

  useEffect(() => {
    if (!code) return;
    const deadline = code.deadline;
    function expire() { setExpired(Date.now() >= deadline); }
    const timer = window.setTimeout(expire, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', expire);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', expire);
    };
  }, [code]);

  // Closing a dialog must also cancel a recover command whose acknowledgement is still in flight.
  useEffect(() => {
    if (!cancelPending || disabled) return;
    setCancelPending(false);
    send({ type: 'cancelRecovery' });
  }, [cancelPending, disabled, send]);

  function request() {
    if (disabled || cancelPending) return;
    setOpen(true);
    setRequested(true);
    setCode(undefined);
    setExpired(false);
    send({ type: 'recover' });
  }
  function close() {
    setOpen(false);
    setRequested(false);
    setCode(undefined);
    setExpired(false);
    if (disabled) setCancelPending(true);
    else send({ type: 'cancelRecovery' });
  }
  const visibleCode = code && code.pin === pin && !expired ? code.pin : undefined;
  return <div className="recovery-entry" data-recovery="phone">
    <button className="plain" type="button" disabled={disabled || cancelPending} onClick={request}>
      <Smartphone />{text.recover}</button>
    {open && <Modal title={text.recover} close={close}>
      <div className="recovery-phone">
        {error && visibleCode
          ? <p role="alert">{msg('Передача не удалась. Сверьте выбор с мастером. Если играли из листа, откройте QR-код стола и выберите «Продолжить по нику».')}</p>
          : <p>{text.phoneHint}</p>}
        {visibleCode ? <>
          <div className="recovery-code"><small>{text.privateCode}</small>
            <output aria-label={text.privateCode}>{visibleCode}</output></div>
          <p>{text.lifetime}</p>
        </> : <p role="status">{expired ? text.expired : disabled ? text.requesting : requested ? text.unavailable : ''}</p>}
        {!visibleCode && <button type="button" disabled={disabled || cancelPending} onClick={request}>
          <RefreshCw />{text.newCode}</button>}
        <button className="wide" type="button" onClick={close}>{text.close}</button>
      </div>
    </Modal>}
  </div>;
}

type TransferProps = Props & { hero: Token; online: boolean; error: string; playUrl?: string };
function TransferDialog({ hero, online, send, disabled, error, close, playUrl }: TransferProps & { close: () => void }) {
  const [pin, setPin] = useState('');
  const [qr, setQR] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // Native dialog focus is assigned by Modal.showModal() after the initial render.
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (playUrl) void QRCode.toDataURL(playUrl, { width: 320, margin: 3 }).then(setQR);
  }, [playUrl]);
  const [submitted, setSubmitted] = useState(false);
  const hintId = useId();
  function transfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !validPin(pin)) return;
    setSubmitted(true);
    send({ type: 'transfer', id: hero.id, pin }, close);
  }
  return <Modal title={text.transferTitle} close={close}>
    <form className="recovery-transfer" onSubmit={transfer}>
      <strong className="recovery-hero" style={{ color: hero.color }}>{hero.name}</strong>
      <p className={online ? 'connected' : undefined}>{online ? text.online : text.offline}</p>
      <p>{text.revoke}</p>
      <div className="recovery-link">
        {qr && <img src={qr} alt={msg("Страница входа игрока")} />}
        <div><p id={hintId}>{text.gmHint}</p><small>{playUrl}</small></div>
      </div>
      <label>{text.enterCode}
        <input name="pin" type="text" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} minLength={6} required ref={input}
          aria-describedby={hintId} placeholder="000000" disabled={disabled} value={pin}
          onPaste={event => {
            const digits = event.clipboardData.getData('text').replace(/\s/g, '');
            if (validPin(digits)) { event.preventDefault(); setPin(digits); }
          }}
          onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} />
      </label>
      {submitted && error && <small role="alert">{error}</small>}
      <button className="primary wide" type="submit" disabled={disabled || !validPin(pin)}>
        <Smartphone />{text.transfer}</button>
    </form>
  </Modal>;
}

export function TransferHero(props: TransferProps & { openRef?: Ref<HTMLButtonElement> }) {
  const { hero, disabled } = props;
  const [openId, setOpenId] = useState<string>();
  if (hero.kind !== 'hero') return null;
  return <>
    <button className="icon" type="button" title={text.transferTitle} aria-label={text.transferTitle}
      ref={props.openRef} data-recovery="transfer" disabled={disabled} onClick={() => setOpenId(hero.id)}><KeyRound /></button>
    {openId === hero.id && <TransferDialog key={hero.id} {...props} close={() => setOpenId(undefined)} />}
  </>;
}
