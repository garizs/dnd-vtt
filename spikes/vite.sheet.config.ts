import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { build, defineConfig, normalizePath, type Plugin } from 'vite';

const root = resolve(import.meta.dirname, 'sheet');
const sheet = resolve(import.meta.dirname, '../../dnd-sheet');
const source = resolve(sheet, 'src');
const base = '/sheet/';
const table = normalizePath(resolve(import.meta.dirname, 'web/table')) + '/';

// The embedded board adds these styles via ?inline to its shadow root.
// Prevent the same rules from also styling the rest of the character sheet.
const isolateBoardStyles: Plugin = {
  name: 'isolate-board-styles',
  enforce: 'pre',
  transform(code, id) {
    if (!id.startsWith(table) || !id.endsWith('.tsx')) return;
    return code.replace(/^import\s+['"]\.\/(?:areas|fog|marks|tile-layer|initiative|opportunities)\.css['"];?$/gm, '');
  },
};

// A plain VTT checkout has neither the sibling project nor its generated books.
function missingInput() {
  const generated = [
    'backgrounds', 'classes', 'equipment', 'feats', 'features', 'guide', 'magicItems',
    'races', 'ref', 'spells', 'subclasses', 'subraces', 'traits',
  ];
  const inputs = [
    'src/table/bridge.tsx',
    'node_modules/vite-plugin-pwa/package.json',
    'node_modules/@vitejs/plugin-react/package.json',
    ...generated.map(name => `src/data/gen/${name}.json`),
  ];
  return inputs.find(file => !existsSync(resolve(sheet, file)));
}

if (import.meta.main) {
  const optional = process.argv.includes('--if-present');
  const missing = missingInput();
  if (missing) {
    const reason = `Не найден dnd-sheet/${missing}. Подготовьте соседний dnd-sheet с поддержкой стола и выполните там npm ci и npm run data.`;
    if (optional) {
      console.info(`Стенд без листа. ${reason}`);
    } else {
      console.error(reason);
      process.exitCode = 1;
    }
  } else if (optional) {
    await build({ configFile: import.meta.filename });
  }
}

export default defineConfig(() => {
  // Resolve the sheet's own build tools only when that checkout is present.
  const fromSheet = createRequire(resolve(sheet, 'package.json'));
  const react = fromSheet('@vitejs/plugin-react').default;
  const { VitePWA } = fromSheet('vite-plugin-pwa');
  return {
    root,
    base,
    publicDir: resolve(sheet, 'public'),
    resolve: {
      alias: {
        '@sheet': normalizePath(source),
        'workbox-window': normalizePath(dirname(fromSheet.resolve('workbox-window/package.json'))),
      },
      dedupe: ['react', 'react-dom'],
    },
    define: {
      __APP_BUILD__: JSON.stringify('VTT'),
      __APP_BUILT_AT__: JSON.stringify(new Date().toISOString()),
    },
    plugins: [
      isolateBoardStyles,
      react(),
      VitePWA({
        scope: base,
        registerType: 'prompt',
        includeAssets: ['icon.svg'],
        manifest: {
          name: 'Лист персонажа D&D 5e за столом',
          short_name: 'Лист 5e',
          description: 'Лист персонажа D&D 5e (2014) с подключением к столу',
          lang: 'ru',
          theme_color: '#1c1b22',
          background_color: '#1c1b22',
          display: 'standalone',
          start_url: base,
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // Precache the static sheet only. Never cache live table traffic or invitations.
          globPatterns: ['index.html', 'assets/*.{js,css,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          ignoreURLParametersMatching: [],
          // A QR link may have ?code=... . Serve the same cached shell without storing that URL.
          navigateFallback: 'index.html',
          navigateFallbackAllowlist: [/^\/sheet\/(?:index\.html)?(?:\?.*)?$/],
        },
      }),
    ],
    build: {
      outDir: resolve(import.meta.dirname, 'dist-web/sheet'),
      emptyOutDir: true,
      chunkSizeWarningLimit: 4000,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [{ name: 'catalog', test: /\/src\/data\/gen\/.*\.json$/ }],
          },
        },
      },
    },
  };
});
