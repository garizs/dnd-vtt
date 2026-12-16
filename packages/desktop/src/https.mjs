import { createPrivateKey, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { isIPv4 } from 'node:net';
import { join } from 'node:path';
import { parseAddress } from '@vtt/shared/table/address.ts';

/** Optional, administrator-provided local certificate. The application never
 * provisions DNS, contacts a CA, installs trust or downloads a private key. */
export function readHttps(home) {
  const dir = join(home, 'https');
  if (!existsSync(dir)) return;
  try {
    const { host, port = 8443 } = JSON.parse(readFileSync(join(dir, 'table.json'), 'utf8'));
    if (typeof host !== 'string' || !Number.isInteger(port) || port < 1 || port > 65535) throw Error();
    const endpoint = parseAddress('https://' + host + ':' + port);
    if (!endpoint || new URL(endpoint.origin).hostname !== host) throw Error();
    const cert = readFileSync(join(dir, 'fullchain.pem'));
    const key = readFileSync(join(dir, 'privkey.pem'));
    const leaf = new X509Certificate(cert);
    if (!(isIPv4(host) ? leaf.checkIP(host) : leaf.checkHost(host, { subject: 'never' }))) throw Error();
    if (Date.now() < leaf.validFromDate || Date.now() >= leaf.validToDate || !leaf.checkPrivateKey(createPrivateKey(key))) throw Error();
    return { origin: endpoint.origin, port, cert, key };
  } catch {
    throw Error('Проверьте https/table.json, имя узла, срок сертификата fullchain.pem и соответствие privkey.pem. Открытый сетевой доступ отключён.');
  }
}

/** Both listeners use exactly the same handlers, WebSocket server, seat
 * permissions, fog filter and SQLite writer. Plain HTTP stays loopback-only. */
export async function serveHttps(app, config) {
  const authority = new URL(config.origin).host;
  const tls = createServer({ cert: config.cert, key: config.key, minVersion: 'TLSv1.2' });
  tls.on('request', (req, res) => {
    if (req.headers.host !== authority) return res.writeHead(421).end();
    app.server.emit('request', req, res);
  });
  tls.on('upgrade', (req, socket, head) => {
    if (req.headers.host !== authority) return socket.destroy();
    app.server.emit('upgrade', req, socket, head);
  });
  await new Promise((resolve, reject) => {
    tls.once('error', reject);
    tls.listen(config.port, '0.0.0.0', () => {
      tls.off('error', reject);
      resolve();
    });
  });
  return tls;
}
