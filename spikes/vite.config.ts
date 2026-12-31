import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const web = resolve(import.meta.dirname, 'web'), table = resolve(import.meta.dirname, '../packages/web'), out = resolve(import.meta.dirname, 'dist-web');

export default defineConfig({
  root: web,
  plugins: [{
    name: 'use-production-table',
    apply: 'build',
    closeBundle() {
      cpSync(resolve(table, 'dist'), out, { recursive: true });
    },
  }],
  build: {
    outDir: out,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(web, 'index.html'),
        pwa: resolve(web, 'pwa.html'),
        display: resolve(web, 'display.html'),
        tiles: resolve(web, 'tiles.html'),
        grid: resolve(web, 'grid.html'),
      },
    },
  },
  test: {
    root: import.meta.dirname,
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
