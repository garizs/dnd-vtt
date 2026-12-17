import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const [command, ...args] = process.argv.slice(2);
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const fileKey = row => row.source.repo + '/' + row.source.file;
const location = row => `${fileKey(row)}:${row.source.line} ${row.field}`;
const ids = rows => sha(rows.map(row => row.id).sort().join('\n'));

function split(reportPath, directory, countArg = '5') {
  const report = json(reportPath);
  const count = Number(countArg);
  if (!Number.isInteger(count) || count < 1) throw Error('Количество частей должно быть положительным целым числом.');
  mkdirSync(directory, { recursive: true });
  const groups = new Map();
  for (const row of report.rows) {
    if (row.status !== 'осталось') continue;
    // A repeated label is read once. Computed values need their own scope and property.
    const simple = row.kind === 'текст' && !row.text.includes('{…}');
    const scope = simple ? '' : row.id.slice(0, row.id.lastIndexOf(':' + row.fingerprint));
    const id = sha([row.kind, scope, row.fingerprint].join('\t')).slice(0, 24);
    if (!groups.has(id)) groups.set(id, { id, kind: row.kind, text: row.text, rows: [] });
    groups.get(id).rows.push(row);
  }
  const ordered = [...groups.values()].sort((a, b) => {
    const lhs = a.rows[0].source, rhs = b.rows[0].source;
    return fileKey(a.rows[0]).localeCompare(fileKey(b.rows[0])) || lhs.line - rhs.line || a.id.localeCompare(b.id);
  });
  const batch = Math.ceil(ordered.length / count);
  const summary = {};
  for (let index = 0; index < count; index++) {
    const part = ordered.slice(index * batch, (index + 1) * batch);
    const name = `part-${index + 1}.tsv`;
    const lines = part.map(({ id, kind, text, rows }) => [id, kind, JSON.stringify(text), rows.map(location).join(' | ')].join('\t'));
    writeFileSync(join(directory, name), 'key\tkind\ttext\tfields\n' + lines.join('\n') + '\n');
    summary[name] = { decisions: part.length, fields: part.reduce((sum, group) => sum + group.rows.length, 0) };
    for (const group of part) group.part = index + 1;
  }
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ fieldDigest: ids(report.rows), summary, groups: ordered }, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
}

function context(manifestPath, id, sheetPath) {
  const group = json(manifestPath).groups.find(group => group.id === id);
  if (!group) throw Error('Ключ отсутствует в реестре: ' + id);
  const roots = { 'dnd-vtt': resolve(import.meta.dirname, '../..'), 'dnd-sheet': resolve(sheetPath) };
  for (const row of group.rows) {
    const { repo, file, line } = row.source;
    const code = readFileSync(join(roots[repo], file), 'utf8').split(/\r?\n/);
    console.log(location(row));
    for (let i = Math.max(0, line - 4); i < Math.min(code.length, line + 3); i++) console.log(`${i + 1}\t${code[i]}`);
  }
}

function merge(manifestPath, reportPath, inputPath, outputPath, ...replyPaths) {
  const manifest = json(manifestPath);
  const report = json(reportPath);
  if (manifest.fieldDigest !== ids(report.rows)) throw Error('Набор полей изменился. Используйте исходный отчёт, затем перепроверьте решения на текущем коде.');
  const groups = new Map(manifest.groups.map(group => [group.id, group]));
  const decisions = json(inputPath);
  const resolved = new Set();
  for (const reply of replyPaths) {
    const override = /^([A-Za-z0-9_.-]+)=(.*)$/.exec(reply);
    const file = override?.[2] ?? reply;
    const reviewer = override?.[1] ?? basename(file, '.tsv');
    const lines = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim() || line === 'key\tstatus\tbasis') continue;
      const [id, status, basis, extra] = line.split('\t');
      const group = groups.get(id);
      if (!group || !basis?.trim() || extra !== undefined || !['проверено', 'исключено'].includes(status)) {
        throw Error(`Неверное решение ${reviewer} для ключа ${id}`);
      }
      if (resolved.has(id)) throw Error('Ключ встречается в ответах несколько раз: ' + id);
      resolved.add(id);
      for (const row of group.rows) {
        if (Object.hasOwn(decisions, row.id)) throw Error('Поле уже сверено: ' + row.id);
        decisions[row.id] = { status, reviewer, basis };
      }
    }
  }
  mkdirSync(dirname(outputPath), { recursive: true });
  const lines = Object.entries(decisions).map(([key, value]) => '  ' + JSON.stringify(key) + ': ' + JSON.stringify(value));
  writeFileSync(outputPath, '{\n' + lines.join(',\n') + '\n}\n');
  console.log(JSON.stringify({ decided: resolved.size, remaining: groups.size - resolved.size }, null, 2));
}

function compact(reportPath, inputPath, outputPath) {
  const report = json(reportPath);
  const input = json(inputPath);
  const reasons = [];
  const reasonIndex = new Map();
  const fields = [];
  for (const row of report.rows) {
    const decision = input[row.id];
    if (!decision) continue;
    const key = JSON.stringify(decision);
    if (!reasonIndex.has(key)) {
      reasonIndex.set(key, reasons.length);
      reasons.push(decision);
    }
    fields.push([sha(row.id), reasonIndex.get(key)]);
  }
  fields.sort(([a], [b]) => a.localeCompare(b));
  const columns = fields.map(([id, reason]) => `    ["${id}",${reason}]`);
  const cited = reasons.map(reason => '    ' + JSON.stringify(reason));
  writeFileSync(outputPath, '{\n  "version": 1,\n  "reasons": [\n' + cited.join(',\n') + '\n  ]' +
    ',\n  "fields": [\n' + columns.join(',\n') + '\n  ]\n}\n');
  console.log(JSON.stringify({ fields: fields.length, retired: Object.keys(input).length - fields.length }, null, 2));
}

if (command === 'split' && args.length >= 2) split(...args);
else if (command === 'context' && args.length === 3) context(...args);
else if (command === 'merge' && args.length >= 5) merge(...args);
else if (command === 'compact' && args.length === 3) compact(...args);
else throw Error('interface-slices.mjs split <report.json> <directory> [count]\n' +
  'interface-slices.mjs context <manifest.json> <key> <dnd-sheet>\n' +
  'interface-slices.mjs merge <manifest.json> <report.json> <current-decisions.json> <output-decisions.json> [reviewer=]<filename.tsv>...\n' +
  'interface-slices.mjs compact <report.json> <full-decisions.json> <compact-decisions.json>');
