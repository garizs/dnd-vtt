import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sheetConfig from '../../spikes/vite.sheet.config.ts';

const spikes = resolve(import.meta.dirname, '../../spikes');
const sheet = resolve(spikes, '../../dnd-sheet');
const { build, normalizePath } = createRequire(join(spikes, 'package.json'))('vite');
const fromSheet = createRequire(join(sheet, 'package.json'));

// Never package dist-web/sheet, the developer's generated catalog or their public directory.
export async function publicSheet(work) {
  const stage = join(work, 'sheet-src');
  const src = join(stage, 'src');
  for (const file of [
    'tools/build-data.mjs', 'sources/srd/en', 'sources/srd/ru',
    'data/srd-errata.json', 'data/srd-patches.json', 'data/ru/parts',
    'public/icon.svg', 'public/icon-192.png', 'public/icon-512.png',
  ]) cpSync(join(sheet, file), join(stage, file), { recursive: true });
  cpSync(join(sheet, 'src'), src, {
    recursive: true,
    filter: path => !['gen', 'acts'].includes(basename(path)) && !path.includes('.test.'),
  });
  const generator = join(stage, 'tools/build-data.mjs');
  // Two extra PHB blocks are hard-coded even with data/books absent. Omit the blocks
  // as units, including references to the added features from the class tables.
  let script = readFileSync(generator, 'utf8');
  for (const [start, end] of [
    ['// PHB 2014, Life Domain', '// ---- Races ----'],
    ['// SRD class proficiency choices', '// ---- Equipment ----'],
  ]) {
    const a = script.indexOf(start), b = script.indexOf(end);
    if (a < 0 || b <= a) throw Error('Изменился генератор листа. Перепроверьте фильтр SRD.');
    script = script.slice(0, a) + script.slice(b);
  }
  writeFileSync(generator, script);
  execFileSync(process.execPath, [generator], { cwd: stage, stdio: 'inherit', windowsHide: true });

  const allowed = new Set();
  for (const category of ['spells', 'classes', 'subclasses', 'features', 'races', 'subraces', 'traits', 'feats', 'backgrounds']) {
    const rows = JSON.parse(readFileSync(join(src, 'data/gen', category + '.json')));
    if (!rows.length || rows.some(row => row.source !== 'srd')) throw Error('Проверьте SRD ' + category);
    const prefix = category === 'traits' ? 'trait:' : category === 'feats' ? 'feat:' : category === 'features' ? '' : null;
    if (prefix !== null) for (const row of rows) allowed.add(prefix + row.id);
  }
  const cards = {};
  for (const batch of ['core', 'classes-a', 'classes-b', 'feats-races']) {
    const mod = await import(pathToFileURL(join(sheet, 'src/data/acts', batch + '.ts')));
    for (const [key, value] of Object.entries(Object.values(mod)[0])) {
      if (key.startsWith('base:') || allowed.has(key)) cards[key] = value;
    }
  }
  if (!cards['martial-arts']) throw Error('Не собраны карточки действий.');
  writeFileSync(join(src, 'data/acts.ts'), 'export const ACTS = ' + JSON.stringify(cards));

  const config = sheetConfig();
  const outDir = join(work, 'public-sheet');
  config.resolve.alias['@sheet'] = normalizePath(src);
  for (const dep of ['zustand', '@tabler/icons-react']) {
    config.resolve.alias[dep] = normalizePath(dirname(fromSheet.resolve(dep + '/package.json')));
  }
  await build({
    ...config, configFile: false, envDir: false, cacheDir: join(work, 'cache'),
    publicDir: join(stage, 'public'), build: { ...config.build, outDir },
  });
  return outDir;
}
