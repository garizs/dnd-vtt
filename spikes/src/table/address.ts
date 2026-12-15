export type TableEndpoint = { origin: string; code?: string };

function local(host: string) {
  if (host === 'localhost' || host === '127.0.0.1') return true;
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every(s => /^(?:0|[1-9]\d{0,2})$/.test(s) && Number(s) <= 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b! >= 16 && b! <= 31);
}

function domain(host: string) {
  const labels = host.split('.');
  return host.length <= 253 && labels.length > 1 && /^[a-z]/.test(labels.at(-1)!)
    && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

// Parse the exact spelling before URL normalisation. Browsers otherwise accept
// shorthand, octal IPv4, backslashes and paths such as /gm/../j/1234.
export function parseAddress(input: string): TableEndpoint | undefined {
  const value = input.trim();
  if (value.length > 512) return;
  const match = /^(?:(https?):\/\/)?([a-z0-9.-]+)(?::([1-9]\d{0,4}))?(.*)$/i.exec(value);
  if (!match) return;
  const scheme = match[1]?.toLowerCase();
  const host = match[2]!.toLowerCase();
  const port = match[3] ?? (scheme ? '' : '8080');
  if (Number(port) > 65535 || !(local(host) || (scheme === 'https' && domain(host)))) return;
  const path = /^(?:\/|\/j\/(\d{4})|\/sheet\/\?code=(\d{4}))?$/.exec(match[4]!);
  if (!path) return;
  const code = path[1] ?? path[2];
  try {
    const url = new URL((scheme ?? 'http') + '://' + host + (port ? ':' + port : ''));
    if (url.hostname !== host) return;
    return code ? { origin: url.origin, code } : { origin: url.origin };
  } catch { return; }
}
