import { $ } from './common.ts';

interface Info {
  https: boolean;
  domain: string | null;
  staging: boolean;
  origin: string;
  lan: { ip: string; iface: string }[];
  tiles: string[];
}

(document.getElementById('qr-pwa') as HTMLImageElement).src = '/qr.svg?path=/pwa.html';
(document.getElementById('qr-tiles') as HTMLImageElement).src = '/qr.svg?path=/tiles.html';

const info = (await (await fetch('/api/info')).json()) as Info;
$('#info').innerHTML = info.https
  ? `<span class="ok">HTTPS</span> ${info.domain}${info.staging ? ' <span class="warn">(staging-сертификат)</span>' : ''} · ПК: ${info.lan.map((l) => l.ip).join(', ')}`
  : `<span class="warn">HTTP без сертификата</span> — PWA и Wake Lock на телефонах работать не будут. ПК: ${info.lan.map((l) => l.ip).join(', ')}`;
$('#tiles').textContent = info.tiles.length ? `карты: ${info.tiles.join(', ')}` : 'тайлов нет: pnpm --filter @vtt/spikes tiles --synthetic 8192';
