// Inspect source before JSX compilation. The same pass extracts the translation
// template and enforces that newly introduced Russian strings are localizable.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const web = join(root, 'packages/web');
const { parseSync } = createRequire(join(web, 'package.json'))('vite');
const messages = new Set();
const failures = [];

function inspect(path) {
  const file = relative(root, path).replaceAll('\\', '/');
  const code = readFileSync(path, 'utf8');
  const { program, errors } = parseSync(file, code);
  if (errors.length) throw Error('Не удалось разобрать ' + file + '\n' + errors[0].message);
  const line = node => file + ':' + (code.slice(0, node.start).split('\n').length);
  function walk(node, parent) {
    if (!node || typeof node !== 'object') return;
    const key = node.type === 'Literal' || node.type === 'JSXText' ? node.value :
      node.type === 'TemplateLiteral' ? node.quasis.map(q => q.value.cooked).reduce((s, part, i) =>
        s + '{' + (i - 1) + '}' + part) : undefined;
    if (typeof key === 'string') {
      const translated = (parent.type === 'CallExpression' && parent.callee.name === 'msg' && node === parent.arguments[0]) ||
        (parent.type === 'TaggedTemplateExpression' && parent.tag.name === 'msg' && node === parent.quasi);
      if (translated) messages.add(key);
      else if (/[А-Яа-яЁё]/.test(key) && !code.slice(0, node.start).trimEnd().endsWith('/* i18n-data */')) {
        failures.push(line(node) + ' ' + JSON.stringify(key.slice(0, 80)));
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) for (const item of child) walk(item, node);
      else walk(child, node);
    }
  }
  walk(program);
}

for (const folder of ['src', 'sheet']) {
  const base = resolve(web, folder);
  for (const file of readdirSync(base, { recursive: true })) {
    if (/\.(?:ts|tsx)$/.test(file) && !/\.(?:test|d)\.tsx?$/.test(file)) inspect(join(base, file));
  }
}
if (failures.length) {
  console.error('Строки интерфейса вне msg()\n' + failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Проверены строки стола и модуля листа. Уникальных сообщений ' + messages.size);
  if (process.argv.includes('--extract')) {
    mkdirSync(join(root, '.data'), { recursive: true });
    const template = Object.fromEntries([...messages].sort().map(key => [key, key]));
    writeFileSync(join(root, '.data/messages.ru.json'), JSON.stringify(template, null, 2) + '\n');
  }
}
