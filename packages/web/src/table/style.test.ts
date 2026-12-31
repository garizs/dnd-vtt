import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

// Vitest replaces every imported .css with an empty string, ?raw included, so read the files themselves.
const read = (name: string) => readFileSync(resolve(import.meta.dirname, name), 'utf8');
const files = readdirSync(import.meta.dirname).filter(name => name.endsWith('.css'));
const css = read('style.css');
const rem = /\d*\.?\d+rem\b/;
// Words the component library uses too. A selector made only of them reaches every screen.
const common = new Set(['button', 'primary', 'plain', 'icon', 'danger', 'row', 'list', 'check', 'counter', 'actions', 'wide', 'spacer']);

/** Splits a selector list by commas outside brackets. */
function split(list: string) {
  const parts = [''];
  let depth = 0;
  for (const char of list) {
    if (char === '(' || char === '[') depth++;
    if (char === ')' || char === ']') depth--;
    if (char === ',' && !depth) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.map(part => part.trim());
}

/** Every rule with its selectors. Conditions like @media are opened, @keyframes and @font-face are not rules. */
function rules(source: string): { selectors: string[]; body: string }[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [];
  for (let from = 0; ;) {
    const open = text.indexOf('{', from);
    if (open < 0) return found;
    let close = open + 1;
    for (let depth = 1; depth; close++) {
      if (close >= text.length) throw Error('Нет закрывающей скобки: ' + text.slice(from, open));
      if (text[close] === '{') depth++;
      if (text[close] === '}') depth--;
    }
    const head = text.slice(from, open).replace(/^[\s\S]*;/, '').trim(), body = text.slice(open + 1, close - 1);
    if (/^@(media|supports|container|layer)\b/.test(head)) found.push(...rules(body));
    else if (!head.startsWith('@')) found.push({ selectors: split(head), body });
    from = close;
  }
}

const isGlobal = (selector: string) => !/^(:root|html|body)$/.test(selector) &&
  Array.from(selector.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g), match => match[1]!).every(name => common.has(name));

it('reads selectors inside conditions and lists', () => {
  const sample = '/* b {} */ @import "a.css"; a, i:not(.x, .y) { top: 0 } @media (width > 1px) { .z b { top: 0 } } @keyframes k { to { top: 0 } }';
  expect(rules(sample).map(rule => rule.selectors)).toEqual([['a', 'i:not(.x, .y)'], ['.z b']]);
  expect(['b', '.row .icon', 'label:not(.button,.check)', 'input[type=checkbox]', '.row .person', 'body'].map(isGlobal))
    .toEqual([true, true, true, true, false, false]);
});

it('has no global rules: every screen brings its own styles', () => {
  const folders = ['.', '../gm', '../prep', '../tv'];
  const loose = folders.flatMap(folder => readdirSync(resolve(import.meta.dirname, folder)).filter(name => name.endsWith('.css'))
    .flatMap(name => rules(read(folder + '/' + name)).flatMap(rule => rule.selectors).filter(isGlobal).map(selector => name + ': ' + selector)));
  expect(loose).toEqual([]);
});

it('leaves the root font size to the browser, components count in rem', () => {
  const root = rules(css).filter(rule => rule.selectors.includes(':root'));
  expect(root.length).toBeGreaterThan(0);
  for (const { body } of root) expect(body).not.toMatch(/(^|[\s;])font(-size)?\s*:/);
});

it('has no rem in the styles of the table, its text is 15 px and the root is 16', () => {
  expect(files.length).toBeGreaterThan(30);
  const lines = files.flatMap(name => read(name).split('\n')
    .flatMap((line, index) => rem.test(line) ? [`${name}:${index + 1}`] : []));
  expect(lines).toEqual([]);
});

it('puts the buttons of a hero under the name in a narrow window «Игроки»', () => {
  const narrow = Array.from(read('../gm/gm-players.css').matchAll(/@media \(max-width: 620px\) \{([\s\S]*?)\n\}/g), match => match[1]!).join('\n');
  const body = rules(narrow).filter(rule => rule.selectors.includes('.gm-player-acts')).map(rule => rule.body).join(';');
  // By themselves they take the last column. Left there, they take the width and the name shrinks to nothing.
  expect(body).toMatch(/grid-column: 1 \/ -1;/);
});
