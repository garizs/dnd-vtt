import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { hasGameSheet } from './Entry.tsx';
import { ru } from './ru.ts';

export function Invite({ url }: { url: string }) {
  const [qr, setQR] = useState('');
  useEffect(() => {
    let current = true;
    void hasGameSheet().then(available => {
      const target = available ? new URL('/sheet/?code=' + url.slice(-4), url).href : url;
      // Twice the size it has in the window of the GM, so it stays sharp across half the height of the TV.
      return QRCode.toDataURL(target, { width: 840, margin: 3 });
    }).then(value => { if (current) setQR(value); });
    return () => { current = false; };
  }, [url]);
  return <div className="invitation" data-testid={testId('invite')}>
    <h2>{ru.invitation}</h2>
    {url.includes('//localhost:') ? <p>{ru.noNetwork}</p> :
      <>{qr && <img src={qr} alt={ru.qr} data-testid={testId('invite-qr')} />}<p>{ru.qr}</p></>}
    <strong data-testid={testId('invite-code')}>{url.slice(-4)}</strong><small data-testid={testId('invite-address')}>{new URL(url).origin}</small>
  </div>;
}
