// Build and audit the player-only import graph. Ship typed source so that
// Sheet checks the exact host contract while building both variants.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { createRequire } from 'node:module';
import { isolateBoardStyles } from '../../packages/web/sheet-styles.ts';
import { tableCore } from '../pins.mjs';

const root = resolve(import.meta.dirname, '../../packages/web');
const entry = join(import.meta.dirname, 'entry.ts');
const { build, normalizePath } = createRequire(join(root, 'package.json'))('vite');
const output = resolve(root, '../../dist/player');
const repo = resolve(root, '../..');

// Let the final build own React and all dependencies. In particular, the map
// and the sheet must use the same Zustand store and the same TableContext.
const shared = /^(?:@garizs\/dnd-(?:core|ui)(?:\/[\w-]+)+|@garizs\/dnd-ui\/[\w-]+\.css|@garizs\/sheet-host|react(?:\/jsx-runtime)?|react-dom|lucide-react|zod|jsqr)$/;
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
  if (!id.startsWith(base) || id.slice(base.length) !== 'web/src/mode.ts' && !/^(?:web\/sheet|web\/src\/table|shared\/src\/table|shared\/src\/tiles)\/[\w-]+\.(?:tsx?|webp|css(?:\?inline)?)$/.test(id.slice(base.length))
      || /\/(?:main|App)\.tsx$/.test(id)) {
    throw Error('Неожиданный модуль в автономном листе: ' + id);
  }
}
if (client.dynamicImports.length || client.imports.some(id => !shared.test(id))) {
  throw Error('Сверьте внешние зависимости с package.json листа.');
}

rmSync(output, { recursive: true, force: true });
const save = (path, body) => {
  mkdirSync(dirname(join(output, path)), { recursive: true });
  writeFileSync(join(output, path), typeof body === 'string' ? body.replaceAll('\r\n', '\n') : body);
};
const pending = new Set([entry, join(import.meta.dirname, 'protocol.ts')]);
const external = new Set();
for (const file of pending) {
  const path = normalizePath(relative(repo, file));
  if (!/^(?:packages\/shared\/src\/grid\/(?:detect|filename)\.ts|tools\/sheet\/(?:entry|protocol)\.ts|packages\/web\/src\/mode\.ts|packages\/(?:web\/sheet|web\/src\/table|shared\/src\/table|shared\/src\/tiles)\/[\w-]+\.(?:tsx?|webp|css))$/.test(path)
      || /\/(?:main|App)\.tsx$/.test(path)) throw Error('Unexpected player dependency ' + path);
  // A picture goes as it is, the build of the sheet gives it an address.
  if (path.endsWith('.webp')) {
    save(path, readFileSync(file));
    continue;
  }
  const raw = readFileSync(file, 'utf8');
  const code = isolateBoardStyles.transform(raw, normalizePath(file)) ?? raw;
  const body = code.replace(/((?:\bfrom|(?<!['"])\bimport|@import)\s*\(?\s*['"])([@a-zA-Z0-9_./?-]+)(['"])/g, (all, start, id, end) => {
    if (!id.startsWith('.') && !id.startsWith('@vtt/shared/')) {
      if (!shared.test(id)) throw Error('Unexpected external ' + path + ' ' + id);
      external.add(id);
      return all;
    }
    const target = id.startsWith('@vtt/shared/') ? resolve(repo, 'packages/shared/src', id.slice(12))
      : resolve(dirname(file), id);
    pending.add(target.replace(/\?inline$/, ''));
    const ref = normalizePath(relative(dirname(file), target));
    return start + (ref.startsWith('.') ? ref : './' + ref) + end;
  });
  save(path, body);
}
for (const id of client.moduleIds) {
  if (!pending.has(resolve(id.replace(/\?inline$/, '')))) throw Error('Missing dependency ' + id);
}
const core = tableCore();
const installed = (at, name) => JSON.parse(readFileSync(join(repo, 'packages', at, 'node_modules/@garizs', name, 'package.json'), 'utf8')).version;
save('package.json', JSON.stringify({
  name: '@garizs/dnd-vtt-client', version: '1.2.0', private: true, type: 'module',
  exports: { '.': './tools/sheet/entry.ts', './protocol': './tools/sheet/protocol.ts' },
  peerDependencies: { '@garizs/dnd-core': installed('shared', 'dnd-core'), '@garizs/dnd-ui': installed('web', 'dnd-ui'), react: '^19', 'react-dom': '^19', 'lucide-react': '1.91.0', jsqr: '1.4.0', zod: '4.6.7' },
  core,
}, null, 2) + '\n');
console.log('Player files:', pending.size, 'External modules:', [...external].sort().join(', '));
