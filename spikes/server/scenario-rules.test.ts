import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testIds } from '@vtt/shared/table/test-ids.ts';
import { attribute } from './find.ts';
import { classesIn, inspectScenario, sheetModule, shownTestIds, statesIn } from './scenario-rules.ts';

const root = resolve(import.meta.dirname, '../..');
/** Файлы репозитория под этой папкой, без установленных пакетов и сборок. */
function files(folder: string): string[] {
  return readdirSync(resolve(root, folder), { withFileTypes: true }).flatMap(entry => {
    const path = folder + '/' + entry.name;
    if (entry.isDirectory()) return /^(?:node_modules|dist.*|\..*)$/.test(entry.name) ? [] : files(path);
    return [path];
  });
}
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');
const packages = files('packages');
const styles = packages.filter(file => file.endsWith('.css')).map(read).join('\n');
const screens = packages.filter(file => /^packages\/(?:web|server\/src)\/.*\.tsx?$/.test(file) && !/\.test\./.test(file));
const uiClasses = new Set(classesIn(styles.replace(/\{[^{}]*\}/g, '{}').replace(/\/\*[^]*?\*\/|@import[^;]*;/g, '')));
// Сценарий — это всё, что водит браузер. Новый файл попадает сюда сам.
const scenarios = [...files('spikes/server'), ...files('tools'), ...packages.filter(file => /\/test\/|-e2e\./.test(file))]
  .filter(file => /\.(?:ts|tsx|mjs|js)$/.test(file) && !/\/scenario-rules\./.test(file));

const problems = (code: string) => inspectScenario('scenario.ts', code, uiClasses).map(finding => finding.problem);

describe('сценарии держатся за метки, а не за вид', () => {
  it('ни один не ищет класс, видимый текст и метку мимо списка', () => {
    const drivers = scenarios.filter(file => /from ['"]playwright['"]|\('playwright'\)|getByTestId/.test(read(file)));
    expect(drivers.length).toBeGreaterThan(45);
    const found = scenarios.flatMap(file => inspectScenario(file, read(file), uiClasses)
      .map(({ line, problem, code }) => `${file}:${line} ${problem} · ${code}`));
    expect(found).toEqual([]);
  });

  it('список меток совпадает с тем, что ставят экраны', () => {
    const shown = screens.map(file => ({ file, ...shownTestIds(file, read(file)) }));
    expect(shown.flatMap(({ file, raw }) => raw.map(finding => file + ':' + finding.line + ' ' + finding.code))).toEqual([]);
    const names = new Set(shown.flatMap(screen => screen.names));
    const stems = shown.flatMap(screen => screen.stems), tails = shown.flatMap(screen => screen.tails);
    expect(testIds.filter(id => !names.has(id) && !stems.some(stem => id.startsWith(stem)) && !tails.some(tail => id.endsWith(tail)))).toEqual([]);
    expect(new Set(testIds).size).toBe(testIds.length);
  });

  // Опечатка в состоянии не видна там, где сценарий ждёт, что элемента нет.
  it('каждое состояние меток действительно ставит экран', () => {
    // Фигуру, ленту хода и кнопки рисует библиотека компонентов: её метки тоже настоящие.
    const library = resolve(root, 'packages/web/node_modules/@garizs/dnd-ui/dist');
    const parts = readdirSync(library, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.js')).map(name => read(resolve(library, name)));
    const code = [...screens.map(read), ...parts].join('\n');
    const set = new Set([...code.matchAll(/\b(?:data|aria)-[a-z-]+/g)].map(match => match[0]));
    for (const [, key] of code.matchAll(/\.dataset\.(\w+)/g)) set.add(attribute(key!));
    const used = new Set(scenarios.flatMap(file => statesIn(file, read(file))));
    expect(used.size).toBeGreaterThan(5);
    expect([...used].filter(name => !set.has(name))).toEqual([]);
  });

  it('короткое имя состояния у фигуры читает как метку, незнакомое не прощает', () => {
    expect(statesIn('a.ts', "figure(field, { turn: true }); figure(field, { ghost: true }); find(page, 'next-field', { turn: true })"))
      .toEqual(['data-active', 'data-ghost', 'data-turn']);
  });
});

describe('проверка замечает', () => {
  it.each([
    [`page.locator('.board')`], [`page.locator('button.card').first()`], [`page.locator('details > .row.chosen')`],
    ['page.locator(`.piece[data-id="${id}"]`)'], [`page.locator('.piece[data-id="' + id + '"]')`], [`page.locator('[class*=piece]')`],
    [`page.locator('.terrain-ink .' + (open ? 'open' : 'closed'))`], [`page.frameLocator('.soundtrack iframe')`], [`page.waitForSelector('.crop canvas')`],
    [`page.locator('body').evaluate(body => body.querySelector('.tag'))`], [`box.closest('.scroller')`], [`document.getElementsByClassName('board')`],
    [`const row = '.unknown-to-styles'; page.locator(row)`], [`for (const marker of ['.board', '.scroller']) check(marker)`],
    [`page.waitForFunction('document.querySelector(".board")')`],
  ])('класс в %s', code => { expect(problems(code)).toContain('ищет CSS-класс'); });

  it('чтение класса внутри страницы', () => {
    expect(problems(`row.evaluate(el => el.classList.contains('chosen'))`)).toEqual(['читает CSS-класс']);
    expect(problems(`row.evaluate(el => el.className)`)).toEqual(['читает CSS-класс']);
  });

  it.each([
    [`page.getByText('Ваш ход')`], [`page.getByTitle('Мира · C5')`], [`page.getByLabel('Имя')`], [`page.getByPlaceholder('2к6 + 3')`],
    [`page.locator('label:has-text("Имя") + input')`], [`page.locator('[title^="Гоблин"]')`],
  ])('видимый текст в %s', code => {
    expect(problems(code)).toContain('ищет видимый текст');
    expect(inspectScenario(sheetModule, `page.getByText('Ваш ход')`)).toEqual([]);
  });

  it.each([
    [`page.getByTestId('next-field')`], [`page.getByTestId('health-' + key)`], ['page.getByTestId(`health-${key}`)'],
  ])('метку мимо списка в %s', code => { expect(problems(code)).toEqual(['метка мимо общего списка: нужен testId()']); });

  it('метку, которой нет', () => {
    for (const code of [`page.getByTestId(testId('next-feild'))`, `find(page, 'next-feild')`, `anyOf(page, 'next-field', 'next-feild')`, `css('next-feild')`]) {
      expect(problems(code)).toEqual(['такой метки в общем списке нет']);
    }
    expect(problems(`page.getByTestId(sheetId('hero-pages'))`)).toEqual(['такой метки у листа нет']);
    expect(problems(`page.locator('[data-testid=next-field]')`)).toEqual(['метка записана строкой: нужен find() или css()']);
    expect(shownTestIds('Screen.tsx', '<b data-testid="next-field" />').raw).toHaveLength(1);
  });

  it.each([
    [`page.getByTestId(testId('next-field')).filter({ hasText: 'K8' })`], [`find(page, 'next-field', { zoomed: false })`],
    [`page.getByTestId(testId('slots-count-1'))`], [`page.getByTestId(testId('mark-H4'))`], ['page.getByTestId(testId(`health-${key}`))'],
    [`page.getByRole('button', { name: 'Кубы' })`], [`page.locator('#combat-hp')`], [`page.locator('input[type=file]')`],
    [`page.locator('[data-height="-10.5"]')`], [`readFile('map.zip')`], [`import x from './find.ts'`], [`text.match(/.+/)`], [`say('Готово.gm')`], [`sessionStorage.getItem('rehearsal.gm')`],
  ])('и пропускает %s', code => { expect(problems(code)).toEqual([]); });
});
