// Как браузерным сценариям можно искать элементы. Сценарий переживает новый экран, если держится
// за метку или роль, а не за класс и подпись. Разбирается исходный текст, браузер не нужен.
import { parseSync } from 'vite';
import { testIds } from '@vtt/shared/table/test-ids.ts';
import { attribute, field } from './find.ts';
import { sheetIds } from './sheet-page.ts';

export type Finding = { line: number; problem: string; code: string };
type Node = { type: string; start: number; end: number; [key: string]: unknown };

/** Вызовы, где первый аргумент — селектор. */
const selectorCalls = new Set(['locator', 'frameLocator', 'waitForSelector', '$', '$$', '$eval', '$$eval',
  'querySelector', 'querySelectorAll', 'closest', 'matches']);
const textCalls = new Set(['getByText', 'getByTitle', 'getByPlaceholder', 'getByLabel', 'getByAltText']);
/** Помощники из find.ts, которым метку дают именем: сколько их после области поиска. */
const labelled = new Map([['find', 1], ['shows', 1], ['anyOf', Infinity]]);
/** Единственное место, где лист из соседнего репозитория ищут по его собственному тексту. */
export const sheetModule = 'spikes/server/sheet-page.ts';
/** Здесь селектор метки собирается, остальным он приходит готовым. */
const labelModule = 'spikes/server/find.ts';
/** Начало строки, которая похожа на селектор, а не на имя файла или предложение. */
const selectorStart = /^(?:a|article|aside|b|body|button|canvas|details|dialog|div|footer|form|g|h[1-6]|header|html|i|iframe|img|input|label|li|main|nav|ol|p|path|rect|section|select|small|span|strong|summary|svg|table|tbody|td|th|tr|ul|video)?[.#[*:]/;

const numbered = /^(?:slots-(?:count|limit|restore|spend)|creature-(?:hit|damage)|terrain-radius|calibration-scale)-\d+$|^mark-[A-Z]+\d+$/;
const own = new Set<string>(testIds);
const sheet = new Set<string>(sheetIds);
function knownTestId(name: string) { return own.has(name) || numbered.test(name); }

/** Классы в селекторе. Содержимое кавычек и скобок атрибутов не в счёт: там бывают точки. */
export function classesIn(selector: string): string[] {
  const bare = selector.replace(/"[^"]*"|'[^']*'/g, '').replace(/\[[^\]]*\]?/g, '[]').replace(/\d+\.\d+/g, '0');
  return Array.from(bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g), m => m[1]!);
}

function isNode(value: unknown): value is Node {
  return !!value && typeof value === 'object' && typeof (value as Node).type === 'string';
}
function children(node: Node): Node[] {
  return Object.values(node).flatMap(value => Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []);
}
function* walk(node: Node): Generator<Node> {
  yield node;
  for (const child of children(node)) yield* walk(child);
}
function property(node: unknown): string | undefined {
  if (!isNode(node) || node.type !== 'MemberExpression') return undefined;
  const { property: key, computed } = node as unknown as { property: Node; computed: boolean };
  if (!computed && key.type === 'Identifier') return key.name as string;
  return typeof key.value === 'string' ? key.value : undefined;
}
/** Текст узла, если это строка или кусок шаблона. */
function said(node: Node): string | undefined {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateElement') return (node.value as { cooked?: string }).cooked ?? undefined;
  return undefined;
}

/** uiClasses — классы нынешнего интерфейса: по ним узнаётся селектор, который лежит в переменной или массиве. */
export function inspectScenario(file: string, code: string, uiClasses: ReadonlySet<string> = new Set()): Finding[] {
  const { program, errors } = parseSync(file, code);
  if (errors.length) throw Error(file + ': ' + errors[0]!.message);
  const found = new Map<string, Finding>();
  const report = (node: Node, problem: string) => found.set(node.start + problem, {
    line: code.slice(0, node.start).split('\n').length, problem, code: code.slice(node.start, node.end).slice(0, 100),
  });
  const nodes = [...walk(program as unknown as Node)];

  function selector(node: Node, sure: boolean) {
    for (const part of walk(node)) {
      const text = said(part);
      if (text === undefined) continue;
      const classes = classesIn(text);
      // Вне вызова строка похожа на селектор, если начинается как он и класс из неё есть в стилях стола.
      const loose = selectorStart.test(text) && !/[;{}\n]|=>|&&/.test(text) && classes.some(name => uiClasses.has(name));
      if (sure ? classes.length : loose) report(part, 'ищет CSS-класс');
      if (/\[class\b/.test(text)) report(part, 'ищет CSS-класс');
      if (sure && file !== sheetModule && /\[title\b|:(?:has-text|text(?:-is|-matches)?)\(|^\s*text=/.test(text)) {
        report(part, 'ищет видимый текст');
      }
    }
  }
  // Селектор мог попасть в вызов через переменную того же файла.
  const names = new Set<string>();
  for (const node of nodes) {
    if (node.type !== 'CallExpression') continue;
    const name = property(node.callee) ?? '', args = node.arguments as Node[];
    if (selectorCalls.has(name) && args[0]) {
      selector(args[0], true);
      for (const part of walk(args[0])) if (part.type === 'Identifier') names.add(part.name as string);
    }
  }
  for (const node of nodes) {
    const text = said(node);
    if (text !== undefined) {
      selector(node, false);
      if (/\[data-testid/.test(text) && file !== labelModule) report(node, 'метка записана строкой: нужен find() или css()');
      // Проверка, которая уходит в страницу строкой: 'document.querySelector(".board")'.
      for (const [, , inside] of text.matchAll(/(?:querySelector(?:All)?|closest|matches)\(\s*(["'`])(.*?)\1/g)) {
        if (classesIn(inside!).length) report(node, 'ищет CSS-класс');
      }
      if (/\.classList\b|getElementsByClassName/.test(text)) report(node, 'читает CSS-класс');
    }
    if (node.type === 'VariableDeclarator' && isNode(node.id) && names.has(node.id.name as string) && isNode(node.init)
      && !/Function|Call|Await/.test(node.init.type)) selector(node.init, true);
    const key = property(node);
    if (key === 'classList' || key === 'className') report(node, 'читает CSS-класс');
    if (node.type !== 'CallExpression') continue;
    const callee = node.callee as Node, args = node.arguments as Node[];
    const method = property(callee), plain = callee.type === 'Identifier' ? callee.name as string : undefined;
    if (method === 'getElementsByClassName') report(node, 'ищет CSS-класс');
    if (method && textCalls.has(method) && file !== sheetModule) report(node, 'ищет видимый текст');
    if (method === 'getByTestId' && args[0] && ['Literal', 'TemplateLiteral', 'BinaryExpression'].includes(args[0].type)) {
      report(args[0], 'метка мимо общего списка: нужен testId()');
    }
    if (plain === 'sheetId' && args[0] && !sheet.has(said(args[0]) ?? 'hero-save')) report(args[0], 'такой метки у листа нет');
    const taken = plain === 'testId' || plain === 'css' ? [args[0]]
      : plain && labelled.has(plain) ? args.slice(1, 1 + labelled.get(plain)!) : [];
    for (const arg of taken) if (arg && said(arg) !== undefined && !knownTestId(said(arg)!)) report(arg, 'такой метки в общем списке нет');
  }
  return [...found.values()].sort((a, b) => a.line - b.line);
}

/** Состояния, по которым сценарий отбирает метки: find(page, 'next-field', { zoomed: true }) → data-zoomed. */
export function statesIn(file: string, code: string): string[] {
  const { program } = parseSync(file, code);
  return [...walk(program as unknown as Node)].flatMap(node => {
    const callee = node.callee as Node | undefined;
    if (node.type !== 'CallExpression' || !['find', 'css', 'figure'].includes(callee!.name as string)) return [];
    return (node.arguments as Node[]).filter(arg => arg.type === 'ObjectExpression')
      .flatMap(arg => (arg.properties as Node[]).map(entry => entry.key as Node | undefined))
      .flatMap(key => {
        if (!key) return [];
        const name = (key.name ?? key.value) as string;
        // У фигуры свои короткие имена: «turn» это data-active.
        return [callee!.name === 'figure' && name in field ? field[name as keyof typeof field] : attribute(name)];
      });
  });
}

/** Метки, которые ставит экран: целиком, началом (конец подставляется) или концом (подставляется начало). */
export function shownTestIds(file: string, code: string): { names: string[]; stems: string[]; tails: string[]; raw: Finding[] } {
  const { program, errors } = parseSync(file, code);
  if (errors.length) throw Error(file + ': ' + errors[0]!.message);
  const names: string[] = [], stems: string[] = [], tails: string[] = [], raw: Finding[] = [];
  for (const node of walk(program as unknown as Node)) {
    if (node.type === 'JSXAttribute' && (node.name as Node).name === 'data-testid' && isNode(node.value) && node.value.type === 'Literal') {
      raw.push({ line: code.slice(0, node.start).split('\n').length, problem: 'метка мимо общего списка: нужен testId()', code: code.slice(node.start, node.end) });
    }
    if (node.type !== 'CallExpression' || (node.callee as Node).name !== 'testId') continue;
    const label = (node.arguments as Node[])[0]!;
    const literals = [...walk(label)].flatMap(part => part.type === 'Literal' && said(part) || []);
    if (label.type !== 'TemplateLiteral') { names.push(...literals); continue; }
    const quasis = (label.quasis as Node[]).map(part => said(part)!);
    if (quasis[0]) stems.push(quasis[0]);
    else if (quasis.at(-1)) tails.push(quasis.at(-1)!);
    else tails.push(...literals.map(text => quasis.at(-2)! + text));
  }
  return { names, stems, tails, raw };
}
