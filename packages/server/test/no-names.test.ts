import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { creatures } from '@garizs/dnd-core/data/creatures';
import { library } from '@garizs/dnd-core/engine/library';
import { describe, expect, it } from 'vitest';

/* Договор 5 вехи 4. Отличия заклинаний, мобов и умений лежат в данных Core, код не называет их по имени.
 * Что называл раньше, записано в fixtures/names.json: файл, имя и сколько раз. Список только убывает: новое имя роняет проверку,
 * а убранное надо вычеркнуть. Записывать туда новое нельзя, для отличия заводят поле в записи. */
const root = join(import.meta.dirname, '../../../..');
const code = ['dnd-core/src', 'dnd-core/packages/ui/src', 'dnd-sheet/src', 'dnd-vtt/packages/shared/src', 'dnd-vtt/packages/server/src', 'dnd-vtt/packages/web/src', 'dnd-vtt/packages/web/sheet'];
/** Данные, их переводы и витрина с примерами: там имена и живут. */
const apart = new Set(['data', 'srd', 'library', 'node_modules', 'dist']);
/** Слова языка записей и обычные слова кода, которые совпали с именем заклинания. */
const words = new Set(['heal', 'fly', 'light', 'shield', 'message', 'command', 'darkvision', 'teleport', 'jump', 'blur', 'silence']);
/** На столе и «hex» — это запись байтов, «aid» — первая помощь, «friends» — союзники. */
const tableWords = new Set(['hex', 'aid', 'friends']);

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const child = join(dir, e.name);
  if (child === join(root, 'dnd-core/src/skills')) return sources(join(child, 'kit'));
  if (e.isDirectory()) return apart.has(e.name) ? [] : sources(child);
  return /\.tsx?$/.test(e.name) && !/\.(test|d|fixture)\./.test(e.name) ? [join(dir, e.name)] : [];
});
const read = (path: string): { id: string }[] => { const all: unknown = JSON.parse(readFileSync(path, 'utf8')); return Object.values(all as Record<string, { id: string }>); };
const features = join(root, 'dnd-sheet/src/data/gen/features.json');
// Однословные номера мобов совпадают с обычными словами, их здесь не ищем.
const spells = new Set(library().entries.filter(e => e.kind === 'spell').map(e => e.id));
const names = new Set([...spells, ...Object.keys(creatures).filter(id => id.includes('-')), ...existsSync(features) ? read(features).map(one => one.id) : []].filter(id => !words.has(id)));

/** Одинаковое слово бывает номером заклинания и термином словаря.
 * Убираем только объявление поля и обращение к конкретному типу, сохраняя проверку сравнений имён. */
function literals(file: string, code: string) {
  if (file === 'dnd-core/src/skills/kit/bestiary.ts')
    code = code.replace(/kind: "creature", id: "[a-z-]+", name: /g, '');
  if (file.startsWith('dnd-core/src/skills/kit/')) {
    code = code.replace(/multiattack: act\("multiattack",/g, '').replace(/kind: "subclass", id: "divination", of:/g, '')
      .replace(/divination: \{ kind: "subclass", id: "divination", name:/g, '')
      .replace(/"snow" \| "web" \| "tree"|"missReveals" \| "web" \| "climbCheck"|"spell" \| "sleep" \}/g, '')
      .replace(/"divination" \| "magicSleep"|"extremeCold" \| "divination" \| "suffocation"/g, '');
  }
  if (file.startsWith('dnd-core/src/engine/') || file.startsWith('dnd-core/src/skills/kit/')) {
    code = code.replace(/do:\s*"harm"(?=\s*[;,}])/g, '').replace(/\b[dp]\.do\s*===\s*"harm"/g, '')
      .replace(/case "harm":/g, '').replace(/case "harm": bendDamage\(/g, '')
      .replace(/"long" \| "dawn"|"longRest", "dawn", "night"|event\("dawn",|case "dawn":|(?:rest|t): "dawn"(?=\s*\})/g, '')
      .replace(/kind !== "dawn"/g, '').replace(/"shortRest" : "dawn", u\.id/g, '');
  }
  if (file === 'dnd-core/src/engine/gear.ts') code = code.replace(/cost\.renew === "dawn"/g, '');
  if (file === 'dnd-core/src/engine/heroMarks.ts') code = code.replace(/e\.rest !== 'dawn'/g, '');
  if (file === 'dnd-core/src/mechanic.ts') code = code.replace(/"dies" \| "vanish" \| "damaged"/g, '');
  if (file === 'dnd-vtt/packages/server/src/battle-state.ts')
    code = code.replace(/'short','long','dawn'/g, '');
  return Array.from(code.matchAll(/['"\x60]([a-z]+(?:-[a-z0-9]+)*)['"\x60]/g), m => m[1]!);
}

it('термин словаря не скрывает проверку по имени заклинания в условии', () => {
  const lines = 'case "harm": bendDamage(a, d); if (d.do === "harm") return; if (record.id === "harm" || spell.id === "dawn") return;';
  expect(literals('dnd-core/src/engine/steps.ts', lines)).toEqual(['harm', 'dawn']);
  expect(literals('dnd-core/src/engine/gear.ts', 'if (cost.renew === "dawn" && spell.id === "dawn")')).toEqual(['dawn']);
});

function found(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const path of code.map(dir => join(root, dir)).filter(existsSync).flatMap(sources).sort()) {
    const file = relative(root, path).replaceAll('\\', '/'), times = new Map<string, number>();
    // Обе таблицы состоят только из данных. Условий по именам быть не может и в них.
    const data = file === 'dnd-core/src/engine/heroData.ts' || file === 'dnd-core/src/mob-spell-cards.ts';
    const text = readFileSync(path, 'utf8');
    if (data) {
      expect(/\b(?:if|switch)\s*\(|\bcase\s+['"\x60]|[=!]==?/.test(text), file).toBe(false);
      continue;
    }
    for (const id of literals(file, text))
      if (names.has(id!) && !(file.startsWith('dnd-vtt/') && tableWords.has(id!))) times.set(id!, (times.get(id!) ?? 0) + 1);
    if (times.size) out[file] = [...times].map(([id, n]) => n > 1 ? id + '×' + n : id).sort();
  }
  return out;
}

// Публичная копия стола живёт без соседей: сторож работает там, где лежат все три части.
describe.skipIf(!existsSync(features))('сторож имён', () => {
  it('код вне данных Core не называет заклинания, мобов и умения, а прежние нарушения только убывают', () => {
    const now = found(), listed = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/names.json'), 'utf8')) as Record<string, string[]>;
    const only = (a: Record<string, string[]>, b: Record<string, string[]>) => Object.entries(a).flatMap(([file, ids]) => ids.filter(id => !b[file]?.includes(id)).map(id => file + ': ' + id));
    expect(only(now, listed), 'Новое имя в коде: отличие должно лежать в данных Core').toEqual([]);
    expect(only(listed, now), 'Имени больше нет: вычеркните его из fixtures/names.json').toEqual([]);
  });
  it('стол не называет ни заклинаний, ни мобов, и в список их внести нельзя', () => {
    const listed = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/names.json'), 'utf8')) as Record<string, string[]>;
    const ids = Object.entries(listed).flatMap(([file, ids]) => file.startsWith('dnd-vtt/') ? ids.map(id => id.split('×')[0]!) : []);
    expect(ids.filter(id => spells.has(id) || Object.hasOwn(creatures, id))).toEqual([]);
  });
});
