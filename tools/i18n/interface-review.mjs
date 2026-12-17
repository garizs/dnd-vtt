import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const [sheetArg, outputArg, decisionsArg, strict] = process.argv.slice(2);
if (!outputArg || (strict && strict !== '--strict')) {
  throw Error('node tools/i18n/interface-review.mjs <dnd-sheet> <report.json> [decisions.json] [--strict]');
}
const vtt = resolve(import.meta.dirname, '../..');
const sheet = resolve(sheetArg);
const { parseSync } = createRequire(join(vtt, 'packages/web/package.json'))('vite');
const personal = 'личный лист';
const player = 'игровой лист';
const gm = 'мастер';
const display = 'ТВ';
const table = [player, gm, display];
const rows = [];
const files = [];
const seen = new Map();
const decisionFile = decisionsArg ? JSON.parse(readFileSync(decisionsArg, 'utf8')) : {};
const compactDecisions = decisionFile.version === 1;
const decisions = compactDecisions
  ? Object.fromEntries(decisionFile.fields.map(([id, reason]) => [id, decisionFile.reasons[reason]])) : decisionFile;
const attributes = new Set(['alt', 'title', 'placeholder', 'aria-label', 'aria-description', 'aria-valuetext',
  'label', 'description', 'caption', 'data-hint', 'hint', 'summary', 'empty', 'status', 'error', 'message', 'support']);
const nonTextAttr = /^(?:altKey|aria-(?:hidden|live|expanded|current|selected|controls|pressed|describedby|haspopup|invalid)|className|data-(?!hint$).+|id|role|name|type|key|href|src|srcSet|viewBox|fill|stroke|d|transform|pattern|autoComplete|autoCapitalize|inputMode|accept|lang|htmlFor|target|rel|on[A-Z].+)$/;
const cyrillic = /\p{Script=Cyrillic}/u;
const containsLetter = /\p{L}/u;
const technical = /^(?:\.?\.?\/\S+|(?:#|\.)[A-Za-z0-9_.-]+|[\w.+*-]+\/[\w.+*-]+|[\w.%+~-]+\.[a-z]+|https?:\/\/\S+)$/i;
const sql = /^(?:SELECT|CREATE TABLE|PRAGMA|SAVEPOINT|RELEASE|ROLLBACK|DELETE FROM|INSERT (?:OR IGNORE )?INTO|UPDATE \w+ SET|BEGIN IMMEDIATE)\b/;
const words = /\b[A-Za-z][A-Za-z'-]*\b/g;
const hash = text => createHash('sha256').update(text).digest('hex');
const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

function roles(repo, file, section) {
  if (repo === 'dnd-sheet') return [personal, player];
  if (file.startsWith('packages/web/sheet/')) return [player];
  if (/^tools\/windows\/showcase\.(?:mjs|html)$/.test(file)) return ['показ 1.0'];
  if (file.startsWith('packages/desktop/') || file.startsWith('tools/windows/')) return [gm];
  if (/\/Display[A-Z][\w-]*\.[tj]sx?$/.test(file) || (file.endsWith('/App.tsx') && section === 'Display')) return [display];
  if (/\/(?:About|Bestiary|Broadcast|Campaigns|CampaignBackups|Calibration|CreatureFields|Library|MapTools|MapUpload|Relief|Soundtrack|Terrain)\.[tj]sx?$/.test(file) ||
    (file.endsWith('/App.tsx') && section === 'Master')) return [gm];
  return table;
}

function add(source, section, field, value, offset, kind, basis) {
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return;
  const fingerprint = hash(text);
  const key = `${source.repo}/${source.file}#${section}.${field}`;
  const signature = `${key}:${fingerprint}`;
  const occurrence = (seen.get(signature) ?? 0) + 1;
  seen.set(signature, occurrence);
  const id = `${signature}:${occurrence}`;
  const decision = decisions[compactDecisions ? hash(id) : id];
  if (decision && (!['проверено', 'исключено'].includes(decision.status) || !decision.reviewer || !decision.basis)) {
    throw Error('Неполное решение для ' + id);
  }
  const line = (source.fullCode ?? source.code).slice(0, (source.offset ?? 0) + offset).split('\n').length;
  const latin = [...new Set(text.match(words) ?? [])];
  rows.push({ id, field, source: { repo: source.repo, file: source.file, line }, roles: roles(source.repo, source.file, section), kind,
    fingerprint, ...(kind !== 'техническое' && { text, latin }),
    status: decision?.status ?? (basis ? 'исключено' : 'осталось'),
    reviewer: decision?.reviewer ?? (basis ? 'правило инвентаризации' : null), basis: decision?.basis ?? basis ?? null });
}

function scanCode(source) {
  const { program, errors } = parseSync(source.parserName ?? source.file, source.code);
  if (errors.length) throw Error(source.file + ': ' + errors[0].message);
  function visit(node, parents, section) {
    if (!node || typeof node !== 'object' || !node.type) return;
    const [parent] = parents;
    if (node.type === 'FunctionDeclaration' || node.type === 'VariableDeclarator' || node.type === 'ClassDeclaration') {
      if (node.id?.name) section = node.id.name;
    }
    const context = parents.slice(0, parents.findIndex(p => /^JSX(?:Element|Fragment)$/.test(p.type)) + 1 || parents.length);
    const attribute = context.find(p => p.type === 'JSXAttribute')?.name.name;
    const prop = context.find(p => p.type === 'Property' && p.key?.type === 'Identifier')?.key.name;
    const callable = context.find(p => /^(?:Call|New)Expression$/.test(p.type))?.callee;
    const call = callable?.name ?? callable?.property?.name;
    const visibleAttr = attributes.has(attribute);
    const structuralAttr = attribute && nonTextAttr.test(attribute) &&
      (parent?.type === 'JSXAttribute' || (parent?.type === 'JSXExpressionContainer' && parents[1]?.type === 'JSXAttribute'));
    const text = node.type === 'TemplateLiteral' ? node.quasis.map(q => q.value.cooked ?? q.value.raw).join('{…}')
      : node.type === 'Literal' || node.type === 'JSXText' ? node.value : undefined;
    const field = attribute ?? (node.type === 'JSXText' ? 'jsx' : prop ?? call ?? node.type);

    if (typeof text === 'string' && text.trim()) {
      const technicalContext = structuralAttr || parent?.type === 'ImportDeclaration' || parent?.type === 'ExportNamedDeclaration' ||
        parent?.type === 'ExportAllDeclaration' || parent?.type === 'TSLiteralType' || parent?.type === 'SwitchCase' ||
        (parent?.type === 'BinaryExpression' && ['===', '!==', '==', '!=', 'in'].includes(parent.operator)) ||
        (parent?.type === 'MemberExpression' && parent.property === node) ||
        ['literal', 'enum', 'querySelector', 'querySelectorAll', 'addEventListener', 'removeEventListener', 'createElement', 'setAttribute'].includes(call) ||
        (parent?.type === 'Property' && parent.key === node && !parent.computed);
      const message = ['msg', 'Error', 'alert', 'confirm', 'warn', 'setError', 'setProblem', 'setFailure'].includes(call) ||
        parent?.tag?.name === 'msg' || ['message', 'title', 'label', 'text', 'description', 'placeholder', 'short_name'].includes(prop);
      if (/^<!doctype html>/i.test(text) && node.type === 'TemplateLiteral') {
        scanHtml({ ...source, fullCode: source.code, offset: node.start + 1, code: source.code.slice(node.start + 1, node.end - 1) });
      } else if (technicalContext || (technical.test(text) && !cyrillic.test(text) && !visibleAttr)) {
        add(source, section, field, text, node.start, 'техническое', 'Синтаксис, селектор, путь, идентификатор или атрибут разметки.');
      } else if (!message && (sql.test(text) || text === 'use strict')) {
        add(source, section, field, text, node.start, 'техническое', 'Команда SQLite или директива JavaScript.');
      } else if (message || visibleAttr || node.type === 'JSXText' || cyrillic.test(text) ||
        parent?.left?.property?.name === 'textContent') {
        add(source, section, field, text, node.start, 'текст');
      } else if (containsLetter.test(text) && !/^\s*$/.test(text)) {
        add(source, section, field, text, node.start, 'латиница');
      }
    }
    if (node.type === 'JSXExpressionContainer' && (!attribute || visibleAttr) && node.expression) {
      const expr = node.expression;
      const code = source.code.slice(expr.start, expr.end);
      if (code && !/<[A-Za-z>]|<\//.test(code) && !['JSXEmptyExpression', 'Literal', 'TemplateLiteral'].includes(expr.type) &&
        !(expr.callee?.name === 'msg' || expr.tag?.name === 'msg')) {
        add(source, section, attribute ?? 'jsx', code, node.start, 'динамика');
      }
    }
    if (node.type === 'MemberExpression' && ['message', 'statusText', 'validationMessage'].includes(node.property?.name)) {
      add(source, section, node.property.name, source.code.slice(node.start, node.end), node.start, 'ошибка или сообщение');
    }

    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(item => visit(item, [node, ...parents], section));
      else visit(child, [node, ...parents], section);
    }
  }
  visit(program, [], 'module');
}

function scanHtml(source) {
  for (const match of source.code.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (!match[1].trim()) continue;
    // The show generator substitutes the verified capture data into this slot.
    const script = match[1].replace('/* assembled */', '{}'.padEnd('/* assembled */'.length));
    scanCode({ ...source, parserName: 'embedded.js', fullCode: source.fullCode ?? source.code,
      offset: (source.offset ?? 0) + match.index + match[0].indexOf('>') + 1, code: script });
  }
  const html = source.code.replace(/<!--[\s\S]*?-->|<(?:style|script)\b[^>]*>[\s\S]*?<\/(?:style|script)>/gi,
    match => match.replace(/[^\n]/g, ' '));
  for (const match of html.matchAll(/<[^>]+>|([^<]+)/g)) {
    if (match[1]?.trim()) add(source, 'html', 'text', match[1], match.index, 'текст');
    if (match[1]) continue;
    for (const attr of match[0].matchAll(/([\w-]+)=["']([^"']*)["']/g)) {
      if (attributes.has(attr[1]) || (attr[1] === 'content' && /description|application-name/.test(match[0]))) {
        add(source, 'html', attr[1], attr[2], match.index, 'текст');
      }
    }
  }
}

function selected(repo, file) {
  if (/\.(?:test|d)\.tsx?$|(?:e2e|\.test)\.mjs$|^packages\/desktop\/src\/verify\.mjs$/.test(file)) return false;
  if (repo === 'dnd-sheet') return /^(?:index\.html|vite\.config\.ts)$/.test(file) ||
    /^src\/(?!data\/(?:gen|acts)\/|table\/vtt\/).+\.(?:[tj]sx?|css)$/.test(file);
  return /^(?:packages\/(?:web\/(?:src|sheet)\/|server\/src\/(?!srd\/)|shared\/src\/|desktop\/src\/).+\.(?:[tj]sx?|[cm]js|css)|packages\/web\/(?:sheet\/index\.html|table\.html|vite\.sheet\.config\.ts)|packages\/server\/src\/srd\/dossier\.ts|tools\/windows\/(?:Запуск\.txt|showcase\.(?:mjs|html)))$/.test(file);
}

for (const [repo, root] of [['dnd-vtt', vtt], ['dnd-sheet', sheet]]) {
  for (const file of git(root, '-c', 'core.quotepath=false', 'ls-files', '-z').split('\0').sort()) {
    if (!selected(repo, file) || !existsSync(join(root, file))) continue;
    const code = readFileSync(join(root, file), 'utf8');
    const source = { repo, file, code };
    if (file.endsWith('.html')) scanHtml(source);
    else if (file.endsWith('.css')) {
      for (const match of code.matchAll(/\bcontent\s*:\s*(["'])(.*?)\1/g)) add(source, 'css', 'content', match[2], match.index, 'текст');
    }
    else if (file.endsWith('.txt')) {
      for (const match of code.matchAll(/[^\r\n]+/g)) add(source, 'guide', 'line', match[0], match.index, 'текст');
    } else scanCode(source);
    files.push({ repo, file, hash: hash(code) });
  }
}
const summary = {};
const byKind = {};
const totals = () => ({ 'проверено': 0, 'исключено': 0, 'осталось': 0 });
for (const row of rows) {
  for (const domain of ['всего', ...row.roles]) (summary[domain] ??= totals())[row.status]++;
  (byKind[row.kind] ??= totals())[row.status]++;
}
const ids = new Set(rows.map(row => compactDecisions ? hash(row.id) : row.id));
const staleDecisions = Object.keys(decisions).filter(id => !ids.has(id));
const revisions = { 'dnd-vtt': git(vtt, 'rev-parse', 'HEAD'), 'dnd-sheet': git(sheet, 'rev-parse', 'HEAD') };
writeFileSync(outputArg, JSON.stringify({ revisions, files, summary, byKind, staleDecisions, rows }, null, 2) + '\n');
console.log(JSON.stringify({ summary, byKind, staleDecisions: staleDecisions.length }, null, 2));
if (staleDecisions.length || (strict && summary['всего']?.['осталось'])) process.exitCode = 1;
