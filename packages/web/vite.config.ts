/// <reference types="vitest/config" />
import { resolve } from 'node:path';
import { uiArt } from '@garizs/dnd-ui/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // The server gives out the drawings of the sheet at this address. A build must not
  // carry a second copy, and the development server takes them from the package.
  plugins: [uiArt({ path: '/sheet/assets', emit: false })],
  build: {
    rolldownOptions: {
      input: { table: resolve(import.meta.dirname, 'table.html') },
      // The catalogue of spells changes seldom: a phone keeps it when only the program is new.
      output: { codeSplitting: { groups: [{ name: 'spells', test: /\/dnd-core\/dist\/data\/spells\// }] } },
    },
  },
  // As packages/server/vitest.config.ts does.
  test: { testTimeout: 60_000, hookTimeout: 60_000 },
});
