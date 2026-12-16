import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    rollupOptions: { input: { table: resolve(import.meta.dirname, 'table.html') } },
  },
});
