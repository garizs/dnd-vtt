// Refresh the player-only module used by dnd-sheet's own Pages build.
// No other repository is required at the time the PWA is built or played.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { isolateBoardStyles } from '../../packages/web/sheet-styles.ts';

const root = resolve(import.meta.dirname, '../../packages/web');
const entry = join(import.meta.dirname, 'entry.ts');
const { build, normalizePath } = createRequire(join(root, 'package.json'))('vite');
const sheet = resolve(root, '../../../dnd-sheet');
const output = join(sheet, 'src/table/vtt');
const check = process.argv.includes('--check');
if (!existsSync(join(sheet, 'src/table/bridge.tsx'))) throw Error('Нужен соседний dnd-sheet с поддержкой стола.');

// Let the final build own React and all dependencies. In particular, the map
// and the sheet must use the same Zustand store and the same TableContext.
const shared = /^(?:@garizs\/dnd-core\/[\w-]+|@sheet\/[\w/-]+|react(?:\/jsx-runtime)?|react-dom|lucide-react|zod|jsqr)$/;
const result = await build({
  root, configFile: false, envDir: false, publicDir: false, logLevel: 'warn',
  define: { 'import.meta.env.VITE_STANDALONE_SHEET': JSON.stringify('true') },
  plugins: [isolateBoardStyles],
  build: {
    write: false, minify: false, cssMinify: false, target: 'es2022',
    lib: {
      entry, formats: ['es'],
      fileName: () => 'client.js', cssFileName: 'client',
    },
    rolldownOptions: { external: id => shared.test(id) },
  },
});
const assets = (Array.isArray(result) ? result : [result]).flatMap(x => x.output);
const client = assets.find(x => x.type === 'chunk' && x.fileName === 'client.js');
const css = assets.find(x => x.type === 'asset' && x.fileName === 'client.css');
if (assets.length !== 2 || !client || !css || !client.exports.includes('SessionProvider')) {
  throw Error('Проверьте состав модуля листа: ' + assets.map(x => x.fileName));
}
const base = normalizePath(resolve(root, '..')) + '/';
for (const file of client.moduleIds) {
  const id = normalizePath(file);
  if (id === normalizePath(entry)) continue;
  if (!id.startsWith(base) || id.slice(base.length) !== 'web/src/mode.ts' && !/^(?:web\/sheet|web\/src\/table|shared\/src\/table|shared\/src\/tiles)\/[\w-]+\.(?:tsx?|css(?:\?inline)?)$/.test(id.slice(base.length))
      || /\/(?:main|App)\.tsx$/.test(id)) {
    throw Error('Неожиданный модуль в автономном листе: ' + id);
  }
}
if (client.dynamicImports.length || client.imports.some(id => !shared.test(id))) {
  throw Error('Сверьте внешние зависимости с package.json листа.');
}
const generated = '/* Generated from dnd-vtt with node tools/sheet/export.mjs. */\n';
const files = {
  'client.js': generated + client.code,
  'client.css': generated + css.source.replace(/\/\*\$vite\$:\d+\*\/\s*$/, ''),
  'client.d.ts': generated +
    'import type { ReactNode } from "react";\n' +
    'export declare function SessionProvider(props: { children: ReactNode }): ReactNode;\n',
};
function save(name, text) {
  const path = join(output, name);
  const data = text.replaceAll('\r\n', '\n').trimEnd() + '\n';
  if (check) {
    if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== data) {
      throw Error('Устарел ' + name + '. Обновите через node tools/sheet/export.mjs.');
    }
  } else {
    mkdirSync(output, { recursive: true });
    writeFileSync(path, data);
  }
  return createHash('sha256').update(data).digest('hex');
}
const hashes = Object.entries(files).map(([name, data]) => save(name, data) + '  ' + name);
save('SHA256SUMS', hashes.join('\n'));
console.log(check ? 'Модуль листа совпадает с исходниками.' : 'Обновлён dnd-sheet/src/table/vtt.');
