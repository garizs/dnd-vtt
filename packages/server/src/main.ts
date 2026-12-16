import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app.ts';
import { lanAddresses } from './lan.ts';

const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Некорректный порт.');
const root = resolve(import.meta.dirname, '../../web/dist');
const data = resolve(import.meta.dirname, '../../../.data');
mkdirSync(data, { recursive: true });
const address = process.argv.includes('--lan') ? lanAddresses()[0]?.ip : undefined;
const host = await createApp({ db: resolve(data, 'product.sqlite'), port, address, root });
console.log('Ссылка мастера для этого компьютера на 90 секунд', host.launch());
console.log('Для новой ссылки нажмите M и Enter. Завершение через Ctrl+C.');
process.stdin.setEncoding('utf8');
process.stdin.on('data', line => {
  if (String(line).trim().toLowerCase() === 'm') console.log(host.launch());
});
async function stop() {
  process.stdin.pause();
  await host.app.close();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
