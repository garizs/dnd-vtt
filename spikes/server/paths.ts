import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** Repository root `.data/` — git-ignored: certificates, DuckDNS token, tiles, reports. */
// A concurrent rehearsal should not overwrite screenshots from other runs.
// The development server never takes its data or certificate path from this option.
const testData = process.argv[1]?.endsWith('-e2e.ts') && process.env.VTT_TEST_DATA;
export const DATA = testData ? resolve(testData) : resolve(import.meta.dirname, '../../.data');
export const CERT_DIR = resolve(DATA, 'cert');
export const TILES_DIR = resolve(DATA, 'tiles');
export const REPORTS_DIR = resolve(DATA, 'reports');
export const WEB_DIST = process.env.VTT_WEB_DIST ? resolve(process.env.VTT_WEB_DIST) : resolve(import.meta.dirname, '../dist-web');

export function ensureDir(p: string): string {
  mkdirSync(p, { recursive: true });
  return p;
}

/** `--name value` / `--flag` command line parsing. */
export function args(argv = process.argv.slice(2)): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[a.slice(2)] = next;
      i++;
    } else out[a.slice(2)] = true;
  }
  return out;
}
