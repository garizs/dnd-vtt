import { execFileSync } from 'node:child_process';
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import sheetConfig from '../../packages/web/vite.sheet.config.ts';

const web = resolve(import.meta.dirname, '../../packages/web');
const sheet = resolve(web, '../../../dnd-sheet');
const { build, normalizePath } = createRequire(join(web, 'package.json'))('vite');
const fromSheet = createRequire(join(sheet, 'package.json'));

// Never package dist/sheet, the developer's generated catalog or their public directory.
export async function publicSheet(work, builtAt) {
  const stage = join(work, 'sheet-src');
  const src = join(stage, 'src');
  execFileSync(process.execPath, [join(sheet, 'tools/build-data.mjs'), '--srd-only', join(src, 'data')], {
    cwd: sheet, stdio: 'inherit', windowsHide: true,
  });
  for (const file of ['icon.svg', 'icon-192.png', 'icon-512.png']) {
    cpSync(join(sheet, 'public', file), join(stage, 'public', file));
  }
  const excluded = new Set(['data/gen', 'data/acts', 'data/acts.ts', 'table/vtt'].map(p => join(sheet, 'src', p)));
  cpSync(join(sheet, 'src'), src, {
    recursive: true, filter: path => !excluded.has(path) && !path.includes('.test.'),
  });
  // A Windows checkout may have CRLF while git archive uses LF. CSS module
  // class names and the precache manifest depend on the raw file contents.
  for (const name of readdirSync(stage, { recursive: true })) {
    if (!/\.(css|svg)$/i.test(name)) continue;
    const file = join(stage, name);
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
  }
  const config = sheetConfig();
  config.define.__APP_BUILT_AT__ = JSON.stringify(builtAt);
  const outDir = join(work, 'public-sheet');
  config.resolve.alias['@sheet'] = normalizePath(src);
  // The staged SRD sources live outside node_modules lookup paths.
  config.resolve.alias['@garizs/dnd-core'] = normalizePath(join(sheet, 'node_modules/@garizs/dnd-core/dist'));
  for (const dep of ['zustand', '@tabler/icons-react', 'zod']) {
    config.resolve.alias[dep] = normalizePath(dirname(fromSheet.resolve(dep + '/package.json')));
  }
  await build({
    ...config, configFile: false, envDir: false, cacheDir: join(work, 'cache'),
    publicDir: join(stage, 'public'), build: { ...config.build, outDir },
  });
  return outDir;
}
