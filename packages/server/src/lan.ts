import { networkInterfaces } from 'node:os';

const VIRTUAL = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|Tailscale|ZeroTier|Radmin|Hamachi|docker|^br-[0-9a-f]{12}$|vpn|tap|tun|wg/i;

function isPrivate(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** Private IPv4 addresses of physical adapters, 192.168.* first. */
export function lanAddresses(interfaces = networkInterfaces()): { ip: string; iface: string }[] {
  const out: { ip: string; iface: string }[] = [];
  for (const [iface, list] of Object.entries(interfaces)) {
    if (VIRTUAL.test(iface)) continue;
    for (const n of list ?? []) {
      if (n.family === 'IPv4' && !n.internal && isPrivate(n.address) && !out.some(a => a.ip === n.address)) {
        out.push({ ip: n.address, iface });
      }
    }
  }
  const rank = (ip: string) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
  return out.sort((x, y) => rank(x.ip) - rank(y.ip));
}
