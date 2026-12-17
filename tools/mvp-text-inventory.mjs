import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

function compare(beforePath, afterPath) {
  function records(path) {
    const rows = JSON.parse(readFileSync(path, 'utf8')).coverage;
    const occurrences = new Map();
    return new Map(rows.map(row => {
      const id = [row.mode, row.category, row.id, row.field].join('\t');
      // Line shifts should not invalidate already reviewed interface text.
      const key = row.category === 'interface' ? id + '\t' + row.fingerprint : id;
      const occurrence = (occurrences.get(key) ?? 0) + 1;
      occurrences.set(key, occurrence);
      return [key + '\t' + occurrence, row];
    }));
  }
  const before = records(beforePath), after = records(afterPath);
  const changed = [], added = [], removed = [];
  for (const [key, row] of after) {
    const previous = before.get(key);
    if (!previous) added.push(row);
    else if (previous.fingerprint !== row.fingerprint || previous.kind !== row.kind) changed.push({ previous, row });
  }
  for (const [key, row] of before) if (!after.has(key)) removed.push(row);
  return { changed, added, removed, unchanged: after.size - changed.length - added.length };
}

if (process.argv[2] === '--compare') {
  const [, , , before, after] = process.argv;
  console.log(JSON.stringify(compare(before, after), null, 2));
  process.exit(0);
}

const [sheetArg, exportArg, bestiaryArg, outputArg] = process.argv.slice(2);
if (!outputArg) throw Error('node tools/mvp-text-inventory.mjs <sheet> <srd-export> <bestiary.tsv> <output.json>');
const vtt = resolve(import.meta.dirname, '..');
const sheet = resolve(sheetArg), game = resolve(exportArg);
const { parseSync } = createRequire(join(vtt, 'packages/web/package.json'))('vite');
const coverage = [];
const cyr = /\p{Script=Cyrillic}/u;
const latin = /[A-Za-z]/;
const syntax = /\{[^}]+\}|\b\d*d\d+\b|\b(?:SRD 5\.1|CC BY 4\.0)\b/gi;
const proseLeaf = /^(name|desc|flavor|age|alignment|sizeDesc|languageDesc|size|cast|range|dur|mat|higher|comp|prereqText|rarityName|instr|short|tagline|about|roles|term|label|text|summary|area|duration|when|note|effect|value)$/;
const pathKey = (key, path) => path ? path + '.' + key : String(key);
const sha = value => createHash('sha256').update(value).digest('hex');
const fromRoot = (root, file) => relative(root, file).split(sep).join('/');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

const catalogSources = new Map();
const overlayFamilies = {
  class: 'classes', subclass: 'subclasses', race: 'races', subrace: 'subraces', trait: 'traits',
  feat: 'feats', background: 'backgrounds', proficiency: 'ref.proficiencies',
  property: 'ref.weaponProps', category: 'ref.categories',
};
for (const name of readdirSync(join(sheet, 'data/ru/parts')).sort()) {
  const file = 'data/ru/parts/' + name;
  const [slice] = name.split('.');
  if (!name.endsWith('.json')) continue;
  for (const [key, row] of Object.entries(readJson(join(sheet, file)))) {
    const [prefix, id = key] = key.split(':');
    const category = overlayFamilies[prefix] ?? (
      slice.startsWith('spells-') ? 'spells' : slice.startsWith('features-') ? 'features' :
        slice.startsWith('magic-items-') ? 'magicItems' : slice === 'equipment' ? 'equipment' : undefined
    );
    if (!category) continue;
    catalogSources.set(category + '\t' + id, {
      authorFile: file,
      enFile: 'sources/slices/' + slice + '.json',
      enKey: key,
      page: row._src,
      descriptionPage: row._desc_src,
    });
  }
}
for (const name of readdirSync(join(sheet, 'data/books'), { recursive: true }).sort()) {
  if (!name.endsWith('.json')) continue;
  const file = 'data/books/' + name.split(sep).join('/');
  function rows(category, entries) {
    for (const row of entries) {
      if (row.id) catalogSources.set(category + '\t' + row.id, { authorFile: file, page: row.source ?? row.src });
      if (Array.isArray(row.features)) rows('features', row.features);
    }
  }
  for (const [category, entries] of Object.entries(readJson(join(sheet, file)))) {
    if (Array.isArray(entries)) rows(category, entries);
  }
}
for (const name of readdirSync(join(sheet, 'data/guide')).sort()) {
  if (!name.endsWith('.json')) continue;
  const file = 'data/guide/' + name;
  for (const id of Object.keys(readJson(join(sheet, file)))) {
    catalogSources.set('guide.' + name.split(/[.-]/)[0] + '\t' + id, { authorFile: file });
  }
}
for (const [category, en] of Object.entries({
  conditions: 'Conditions', languages: 'Languages', skills: 'Skills', alignments: 'Alignments',
})) {
  const file = 'sources/srd/ru/5e-SRD-' + en + '.json';
  for (const row of readJson(join(sheet, file))) {
    catalogSources.set('ref.' + category + '\t' + row.index, {
      authorFile: file, enFile: 'sources/srd/en/5e-SRD-' + en + '.json', enKey: row.index,
    });
  }
}
function add(mode, category, id, field, value, source, kind, index = undefined) {
  const body = value.replace(syntax, '').trim();
  const state = kind === 'machine' || kind === 'search' ? 'technical' :
    !value.trim() ? 'empty' : latin.test(body) ? 'latin-candidate' : 'review';
  coverage.push({ mode, category, id, field, index, source, kind, state, fingerprint: sha(value), value });
}
function fields(mode, category, id, row, file) {
  const provenance = catalogSources.get(category + '\t' + id) ??
    (category === 'guide.glossary' ? { authorFile: 'data/guide/glossary.md' } : undefined);
  const source = { file, edition: row?.source ?? row?.src ?? null, untranslated: row?.tr === false, ...provenance };
  function walk(value, path, leaf) {
    if (typeof value === 'string') {
      const machine = /^effects\.\d+\.(?:when|range|value)$|^weapon\.range$/.test(path);
      const kind = path === 'en' ? 'search' : machine ? 'machine' :
        (category === 'ref.categories' || proseLeaf.test(leaf) || cyr.test(value)) ? 'text' : 'machine';
      add(mode, category, id, path || '(value)', value, source, kind);
    } else if (Array.isArray(value)) {
      value.forEach((child, index) => walk(child, pathKey(index, path), leaf));
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) walk(child, pathKey(key, path), key);
    } else if (value === null && proseLeaf.test(leaf)) {
      add(mode, category, id, path, '', source, 'optional');
    }
  }
  walk(row, '', '');
}
function entries(value) {
  return Array.isArray(value) ? value.map((row, i) => [row.id ?? row.term ?? String(i), row]) : Object.entries(value);
}
function data(mode, root, dir, acts, actsSource) {
  for (const file of readdirSync(join(dir, 'gen')).filter(file => file.endsWith('.json'))) {
    const category = file.slice(0, -5);
    const path = join(dir, 'gen', file);
    const input = JSON.parse(readFileSync(path, 'utf8'));
    const groups = category === 'ref' || category === 'guide' ? Object.entries(input) : [['', input]];
    for (const [group, rows] of groups) {
      const full = group ? category + '.' + group : category;
      for (const [id, row] of entries(rows)) fields(mode, full, id, row, fromRoot(root, path));
    }
  }
  for (const [owner, rows] of Object.entries(acts)) {
    for (const [i, row] of (Array.isArray(rows) ? rows : [rows]).entries()) {
      fields(mode, 'actions', owner + '#' + i, row, actsSource);
    }
  }
}
const actsIndex = pathToFileURL(join(sheet, 'src/data/acts/index.ts')).href;
const hook = registerHooks({
  resolve(specifier, context, next) {
    return next(context.parentURL === actsIndex && specifier.startsWith('./') ? specifier + '.ts' : specifier, context);
  },
});
const { ACTS } = await import(actsIndex);
hook.deregister();
data('personal', sheet, join(sheet, 'src/data'), ACTS, 'src/data/acts');
data('game', game, game, JSON.parse(readFileSync(join(game, 'acts.ts'), 'utf8').replace(/^export const ACTS = /, '')), 'acts.ts');

for (const line of readFileSync(bestiaryArg, 'utf8').trimEnd().split(/\r?\n/).slice(1)) {
  const [id, page, number, segment, english, russian] = line.split('\t');
  add('gm', 'bestiary', id, 'text.' + number, russian,
    { file: 'packages/server/src/srd/localized.ts', edition: 'SRD 5.1', page: Number(page), segment, english }, 'text');
}
const htmlAttr = new Set(['title', 'placeholder', 'alt', 'aria-label', 'aria-description', 'aria-valuetext']);
function ui(mode, root, folder) {
  const dir = join(root, folder);
  if (!existsSync(dir)) throw Error('Нет каталога ' + dir);
  for (const name of readdirSync(dir, { recursive: true }).sort()) {
    if (folder === 'packages/server/src' && /^srd[\\/]/.test(name)) continue;
    if (folder === 'packages/server/src/srd' && name !== 'dossier.ts') continue;
    if (!/\.tsx?$/.test(name) || /(?:\.test\.|\.d\.ts$|[\\/]gen[\\/])/.test(name)) continue;
    const file = join(dir, name), id = fromRoot(root, file);
    const code = readFileSync(file, 'utf8');
    const { program, errors } = parseSync(id, code);
    if (errors.length) throw Error(id + ' ' + errors[0].message);
    const offsets = [];
    for (const match of code.matchAll(/\n/g)) offsets.push(match.index);
    function walk(node, parent) {
      if (!node || typeof node !== 'object') return;
      const value = node.type === 'Literal' || node.type === 'JSXText' ? node.value :
        node.type === 'TemplateLiteral' ? node.quasis.map(q => q.value.cooked).join('{…}') : undefined;
      const translated = (parent?.type === 'CallExpression' && parent.callee.name === 'msg' && node === parent.arguments[0]) ||
        (parent?.type === 'TaggedTemplateExpression' && parent.tag.name === 'msg' && node === parent.quasi);
      const visible = node.type === 'JSXText' || (parent?.type === 'JSXAttribute' && htmlAttr.has(parent.name.name)) ||
        (parent?.type === 'NewExpression' && parent.callee.name === 'Error') ||
        (parent?.type === 'CallExpression' && ['Error', 'alert', 'confirm'].includes(parent.callee.name));
      if (typeof value === 'string' && value.trim() && (translated || visible || cyr.test(value))) {
        const line = offsets.findIndex(offset => offset >= node.start) + 1 || offsets.length + 1;
        add(mode, 'interface', id, node.type, value.trim(), { file: id, line }, 'text', node.start);
      }
      for (const child of Object.values(node)) {
        if (Array.isArray(child)) child.forEach(item => walk(item, node));
        else walk(child, node);
      }
    }
    walk(program);
  }
}
ui('sheet-common', sheet, 'src');
for (const folder of ['packages/web/src', 'packages/web/sheet', 'packages/shared/src', 'packages/desktop/src']) ui('vtt', vtt, folder);
ui('vtt-server', vtt, 'packages/server/src');
ui('vtt-public-dossier', vtt, 'packages/server/src/srd');
const { russianCards } = await import('../packages/server/src/srd/localized.ts');
const { monsters } = await import('../packages/server/src/srd/monsters.ts');
const { monsterNames, monsterTypes } = await import('../packages/server/src/srd/russian.ts');
for (const monster of monsters) {
  const source = { file: 'packages/server/src/srd/russian.ts', edition: 'SRD 5.1', page: monster.page };
  add('gm', 'bestiary', monster.id, 'summary.name', monsterNames[monster.name] ?? '', source, 'text');
  add('gm', 'bestiary', monster.id, 'summary.type', monsterTypes[monster.type] ?? '', source, 'text');
  add('gm', 'bestiary', monster.id, 'summary.english', monster.name, source, 'search');
  monster.attacks.forEach((attack, index) => add('gm', 'bestiary', monster.id, 'attacks.' + index + '.name',
    russianCards[monster.id].attacks[index] ?? '',
    { ...source, file: 'packages/server/src/srd/localized.ts', english: attack.name }, 'text'));
}
const summary = {};
for (const { mode, category, state } of coverage) {
  const entry = (summary[mode] ??= {})[category] ??= {};
  entry[state] = (entry[state] ?? 0) + 1;
}
writeFileSync(outputArg, JSON.stringify({ coverage, summary }, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
