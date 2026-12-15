import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const web = resolve(import.meta.dirname, 'web');

export default defineConfig({
  root: web,
  build: {
    outDir: resolve(import.meta.dirname, 'dist-web'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(web, 'index.html'),
        table: resolve(web, 'table.html'),
        pwa: resolve(web, 'pwa.html'),
        display: resolve(web, 'display.html'),
        tiles: resolve(web, 'tiles.html'),
        grid: resolve(web, 'grid.html'),
      },
    },
  },
  test: {
    root: import.meta.dirname,
    include: ['src/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
