import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizePath, type Plugin } from 'vite';

const table = normalizePath(resolve(import.meta.dirname, 'web/table')) + '/';
const css = readFileSync(resolve(import.meta.dirname, 'sheet/TableMap.css'), 'utf8');
const shadowStyles = new Set(Array.from(css.matchAll(/@import ['"]\.\.\/web\/table\/([\w-]+\.css)['"]/g), m => m[1]));

// Both builds render the map in a shadow root. Drop its duplicate global
// imports while keeping styles for controls outside the map (e.g. initiative).
export const isolateBoardStyles: Plugin = {
  name: 'isolate-board-styles',
  enforce: 'pre',
  transform(code, id) {
    if (!id.startsWith(table) || !id.endsWith('.tsx')) return;
    return code.replace(/^import\s+['"]\.\/([\w-]+\.css)['"];?$/gm,
      (line, name: string) => shadowStyles.has(name) ? '' : line);
  },
};
