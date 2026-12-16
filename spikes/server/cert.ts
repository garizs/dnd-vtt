/**
 * Spike (а): HTTPS in the LAN via DuckDNS + Let's Encrypt DNS-01 (ТЗ, раздел 9 «HTTPS в домашней сети»).
 *
 *   pnpm --filter @vtt/spikes cert --domain <name> [--ip 192.168.x.y] [--staging] [--email you@example.com]
 *   pnpm --filter @vtt/spikes cert --domain <name> --update-ip     only move the A record to this PC's IP
 *
 * 1. Points the public A record <name>.duckdns.org to the PC's LAN IP.
 * 2. Gets a certificate for <name>.duckdns.org through a DNS-01 challenge (TXT record via the DuckDNS API).
 *    DuckDNS keeps ONE TXT value per domain, so a wildcard (needs two values at once) is not possible here;
 *    a bought domain with Cloudflare DNS can do *.domain later.
 * 3. Saves .data/cert/{fullchain.pem,privkey.pem,info.json}. The lab server picks them up.
 *
 * The DuckDNS token is read from the DUCKDNS_TOKEN variable or from .data/duckdns-token.txt
 * (git-ignored). Running this accepts the Let's Encrypt Subscriber Agreement.
 */
import { Resolver } from 'node:dns/promises';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as acme from 'acme-client';
import { args, CERT_DIR, DATA, ensureDir } from './paths.ts';
import { lanAddresses } from '@vtt/server/lan.ts';

const a = args();
const rawDomain = typeof a.domain === 'string' ? a.domain : '';
if (!rawDomain) {
  console.error('Нужен --domain <имя> (поддомен DuckDNS, например mytable или mytable.duckdns.org)');
  process.exit(1);
}
const sub = rawDomain.replace(/\.duckdns\.org$/i, '');
const fqdn = `${sub}.duckdns.org`;
const staging = a.staging === true;
const ip = typeof a.ip === 'string' ? a.ip : lanAddresses()[0]?.ip;
if (!ip) {
  console.error('Не нашёл LAN-адрес ПК, укажите --ip');
  process.exit(1);
}

const tokenFile = resolve(DATA, 'duckdns-token.txt');
const token = process.env.DUCKDNS_TOKEN ?? (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '');
if (!token) {
  console.error(`Нет токена DuckDNS: положите его в ${tokenFile} или в переменную DUCKDNS_TOKEN`);
  process.exit(1);
}

async function duck(params: Record<string, string>): Promise<string> {
  const q = new URLSearchParams({ domains: sub, token, ...params });
  const res = await fetch(`https://www.duckdns.org/update?${q}`);
  const text = (await res.text()).trim();
  if (!text.startsWith('OK')) throw new Error(`DuckDNS ответил: ${text.split('\n')[0]}`);
  return text;
}

const publicDns = new Resolver({ timeout: 4000, tries: 2 });
publicDns.setServers(['1.1.1.1', '8.8.8.8']);

async function waitFor(what: string, check: () => Promise<boolean>, seconds = 180): Promise<void> {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    try {
      if (await check()) return;
    } catch {
      /* not yet, or the public resolver is unreachable */
    }
    if (Date.now() > until) {
      console.warn(`  ! не дождался «${what}» через публичный DNS, продолжаю`);
      return;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

const t0 = Date.now();
console.log(`1/3  A-запись ${fqdn} → ${ip}`);
await duck({ ip });
await waitFor('A-запись', async () => (await publicDns.resolve4(fqdn)).includes(ip));
console.log(`     готово за ${((Date.now() - t0) / 1000).toFixed(0)} с`);
if (a['update-ip'] === true) {
  // New venue / new DHCP address: the certificate is for the name, only the A record changes.
  console.log('     --update-ip: сертификат не трогаю');
  process.exit(0);
}

console.log(`2/3  сертификат Let's Encrypt (${staging ? 'STAGING — браузеры ему не доверяют' : 'production'})`);
ensureDir(CERT_DIR);
const envName = staging ? 'staging' : 'production';
const accountKeyFile = resolve(DATA, `acme-account-${envName}.pem`);
const accountKey = existsSync(accountKeyFile) ? readFileSync(accountKeyFile) : await acme.crypto.createPrivateKey();
writeFileSync(accountKeyFile, accountKey);

const client = new acme.Client({
  directoryUrl: staging ? acme.directory.letsencrypt.staging : acme.directory.letsencrypt.production,
  accountKey,
});
const certKey = await acme.crypto.createPrivateEcdsaKey('P-256');
const [, csr] = await acme.crypto.createCsr({ altNames: [fqdn] }, certKey);

const t1 = Date.now();
const cert = await client.auto({
  csr,
  email: typeof a.email === 'string' ? a.email : undefined,
  termsOfServiceAgreed: true,
  challengePriority: ['dns-01'],
  skipChallengeVerification: true,
  challengeCreateFn: async (_authz, _challenge, keyAuthorization) => {
    console.log('     TXT _acme-challenge через DuckDNS…');
    await duck({ txt: keyAuthorization, verbose: 'true' });
    await waitFor('TXT-запись', async () =>
      (await publicDns.resolveTxt(`_acme-challenge.${fqdn}`)).some((r) => r.join('') === keyAuthorization),
    );
  },
  challengeRemoveFn: async () => {
    await duck({ txt: 'removed', clear: 'true' });
  },
});

const info = acme.crypto.readCertificateInfo(cert);
writeFileSync(resolve(CERT_DIR, 'fullchain.pem'), cert);
writeFileSync(resolve(CERT_DIR, 'privkey.pem'), certKey);
const meta = {
  domain: fqdn,
  ip,
  staging,
  issuer: info.issuer.commonName,
  notBefore: info.notBefore,
  notAfter: info.notAfter,
  issueSeconds: Math.round((Date.now() - t1) / 1000),
};
writeFileSync(resolve(CERT_DIR, 'info.json'), JSON.stringify(meta, null, 2));
console.log(`3/3  сохранено в .data/cert: ${meta.issuer}, действует до ${info.notAfter.toISOString().slice(0, 10)}, выпуск занял ${meta.issueSeconds} с`);
console.log(`     дальше: pnpm lab  →  https://${fqdn}/`);
