import { resolve } from 'node:path';
import { normalizePath, type Plugin } from 'vite';

const table = normalizePath(resolve(import.meta.dirname, 'src/table')) + '/';
/** The styles of the page of the table: of the GM, of the TV and of a guest without a sheet. */
const board = new Set(['style', 'fog', 'marks', 'tile-layer', 'signals', 'terrain', 'relief-ink'].map(name => name + '.css'));

// A phone with a sheet never opens that board, but shares modules with it. Its global rules must not reach the sheet:
// the battle screen brings its own.
export const isolateBoardStyles: Plugin = {
  name: 'isolate-board-styles',
  enforce: 'pre',
  transform(code, id) {
    if (!id.startsWith(table) || !id.endsWith('.tsx')) return;
    return code.replace(/^import\s+['"]\.\/([\w-]+\.css)['"];?$/gm,
      (line, name: string) => board.has(name) ? '' : line);
  },
};
