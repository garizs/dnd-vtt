/** Снимки для «Руководства ГМа» и «Показа» и учебная кампания «Дорога в Фандалин», всё с нынешних экранов.
 *
 *   node run/fight.mjs N guide-live "зачем"                  удар, поляна, существо, картинка; карту рисует стенд
 *   node run/fight.mjs N guide-live "зачем" -- карта.png     своя иллюстрация 3:2, она и уйдёт в учебную кампанию
 *   node run/fight.mjs N guide-live "зачем" --финал -- глаза  кто что видит через дверь, двое героев
 *
 * Складывает в .work/guide-shots: guide, terrain и eyes. Эту папку вместе со снимками night, journey, nickname
 * и backup-screen берут tools/windows/gm-kit.mjs и showcase.mjs. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { edgeKey, heightKey, type Relief } from '@vtt/shared/table/relief.ts';
import type { Cell, View } from '@vtt/shared/table/protocol.ts';
import { find } from './find.ts';
import { asGm, curtain, drawnMap, endFight, live, makeCampaign, until, type Stand } from './hero-live.ts';
import { gather, heroOf, rounds, viewOf } from './battle-table.ts';
import { chooseFigure, openCampaigns } from './master.ts';
import { clickAt, closePrep, edgeAlong, leadTo, newScene, openScene, putMob, take } from './prep-hand-live.ts';

const out = resolve(import.meta.dirname, '../../../.work/guide-shots'), cols = 24, rows = 16, name = 'Дорога в Фандалин';
const at = (x: number, y: number): Cell => ({ x, y }), part = (page: Page, one: string) => page.locator(`[data-part=${one}]`);
async function snap(page: Page, file: string) {
  await page.waitForFunction(`!document.querySelector('[data-gliding]') && [...document.images].every(i => i.complete)`, undefined, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(250);
  const path = join(out, file + '.png');
  mkdirSync(join(path, '..'), { recursive: true });
  await page.screenshot({ path, animations: 'disabled' });
}

/** Поляна над дорогой: в каждом столбце первая клетка и линия под последней. С леса склон, к дороге уступ. */
const left = 4, meadow = [[4, 6], [4, 6], [3, 7], [3, 7], [3, 8], [3, 8], [3, 8], [2, 8], [2, 8], [1, 9], [1, 9], [2, 8], [2, 8], [2, 8], [3, 7], [4, 7], [4, 7]] as const;
const road = at(12, 10), goal = at(12, 6), forest = 12;
function hill(): Relief {
  const heights: Relief['heights'] = {}, edges: Relief['edges'] = {}, on = (p: Cell) => heightKey(p) in heights;
  meadow.forEach(([top, bottom], i) => { for (let y = top; y < bottom; y++) heights[heightKey(at(i + left, y))] = 10; });
  meadow.forEach(([top, bottom], i) => {
    const x = i + left;
    if (x === forest) edges[edgeKey(at(x, top - 1), at(x, top))!] = 'gentle';
    edges[edgeKey(at(x, bottom - 1), at(x, bottom))!] = 'ledge';
    for (const [a, b] of [[at(x - 1, bottom - 1), at(x, bottom - 1)], [at(x, bottom - 1), at(x + 1, bottom - 1)]] as const) if (on(a) !== on(b)) edges[edgeKey(a, b)!] = 'ledge';
  });
  return { heights, edges };
}

/** «Проверить путь» пробной фигурой. Длину пишет сам экран. */
async function way(stand: Stand, from: Cell, to: Cell): Promise<number> {
  const editor = find(stand.gm.page, 'prep-editor'), panel = part(stand.gm.page, 'height');
  await take(stand, 'height');
  const on = panel.locator('[data-part=check-on]');
  if (await on.getAttribute('aria-pressed') !== 'true') await on.click();
  await clickAt(stand.gm, editor, from);
  await clickAt(stand.gm, editor, to);
  const said = panel.locator('[data-part=way]');
  await said.locator('b').waitFor();
  return Number(await said.getAttribute('data-cost'));
}
async function lay(stand: Stand, relief: Relief) {
  await asGm(stand, line => line.send({ type: 'terrain', revision: line.view.terrainRevision!, mapRevision: line.view.mapRevision!, change: { kind: 'relief', relief } }));
  await until('поляна на карте', () => stand.gm.ear.view!.terrain?.relief?.heights[heightKey(goal)] === 10);
}
/** Архив без людей и фигур: у каждого, кто его откроет, своя партия. */
async function pack(stand: Stand): Promise<Buffer> {
  const { page } = stand.gm;
  await openCampaigns(stand);
  const coming = page.waitForEvent('download');
  await find(page, 'campaign-export').click();
  const zip = readFileSync(await (await coming).path());
  assert(!zip.includes(stand.key), 'В архиве ключ мастера');
  await page.keyboard.press('Escape');
  return zip;
}

const [which] = process.argv.slice(2), own = which && which !== 'глаза' ? readFileSync(resolve(which)) : undefined;
const mira = heroOf('guide-mira', 'Мира', [['wizard', 'evocation', 5]], { base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, asi: { int: 2 }, items: ['quarterstaff'], spells: ['fire-bolt', 'fireball', 'shield'] });
const ivar = heroOf('guide-ivar', 'Ивар', [['fighter', 'champion', 5]], { base: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, asi: { str: 2 }, items: ['longsword', 'chain-mail', 'shield'] });

/** Кто что видит через дверь: двое игроков, ТВ и мастер. Героев двое, поэтому часть идёт в конце вехи с пометкой --финал. */
const eyes = () => live(async stand => {
  const { gm: { page, ear } } = stand, view = (): View => ear.view!;
  const f = await gather(stand, { name: 'Зал за дверью', cols: 14, rows: 9, heroes: [[mira, at(3, 4)], [ivar, at(3, 1)]], enemies: [['bandit', at(10, 4)], ['wolf', at(11, 5)]],
    walls: [[at(7, 0), at(7, 4)], [at(7, 5), at(7, 9)]] });
  const change = (change: object) => asGm(stand, line => line.send({ type: 'terrain', revision: line.view.terrainRevision!, mapRevision: line.view.mapRevision!, change } as never));
  await change({ kind: 'draw', points: [at(7, 4), at(7, 5)], material: 'door', closed: true });
  const door = view().terrain!.walls.findIndex(one => one.kind === 'door');
  const open = (closed: boolean) => change({ kind: 'edit', index: door, material: 'door', closed });
  const put = async (who: string, to: Cell) => {
    const { id, x, y } = view().tokens.find(one => one.name === who)!;
    await asGm(stand, line => line.send({ type: 'move', id, turn: line.view.turn ?? null, from: at(x, y), at: to, override: true } as never));
  };
  const all = async (stage: string) => {
    for (const [role, screen] of [['mira', f.phones.get('Мира')!.page], ['ivar', f.phones.get('Ивар')!.page], ['tv', stand.tv.page], ['gm', page]] as const) await snap(screen, `eyes/${stage}-${role}`);
  };
  await all('01-closed');
  await open(false);
  await all('02-open');
  await put('Ивар', at(4, 4));
  await all('03-both');
  await open(true);
  await all('04-closed');
  await endFight(stand);
});

const lessons = () => live(async stand => {
  const { gm, tv } = stand, { page } = gm, view = (): View => gm.ear.view!;

  // ── Удар на ТВ и строка журнала ──
  const f = await gather(stand, { name: 'Зал', cols: 14, rows: 9, heroes: [[ivar, at(4, 4)]], enemies: [['bandit', at(5, 4)]] });
  const foe = viewOf(f).tokens.find(one => one.kind === 'mob')!.name;
  await rounds(f, 1, { Ивар: [[{ use: 'Длинный меч', to: at(5, 4), d20: [15] }]], [foe]: [[]] }, async (_, { name }) => {
    if (name !== ivar.name) return;
    await stand.tv.page.locator('[data-part=now]').waitFor();
    await snap(stand.tv.page, 'guide/attack');
    await part(page, 'last').click();
    await page.locator('[data-part=entry]').first().waitFor();
    await snap(page, 'guide/journal');
  });
  await endFight(stand);

  // ── Поляна: карта, сетка, высоты, лестница ──
  await makeCampaign(stand, name);
  const drawn = JSON.parse((await drawnMap({ cols, rows })).toString()) as { image: string }, bytes = own ?? Buffer.from(drawn.image, 'base64');
  const { width = 0, height = 0 } = await sharp(bytes).metadata();
  assert(Math.abs(width / height - cols / rows) < .02, 'Для поляны нужна карта 3:2');
  await newScene(stand, name, { name: `${name} ${cols}x${rows}.png`, mimeType: 'image/png', buffer: await sharp(bytes).png().toBuffer() });
  assert.deepEqual([view().grid?.cols, view().grid?.rows], [cols, rows], 'Сетка поляны');
  await take(stand, 'grid');
  await snap(page, 'guide/grid');
  await lay(stand, hill());
  await take(stand, 'height');
  await snap(page, 'terrain/height');
  const summary = [{ name: 'route', cost: await way(stand, road, goal) }];
  await snap(page, 'terrain/route');
  summary.push({ name: 'forest', cost: await way(stand, at(forest, 1), goal) });
  await snap(page, 'terrain/forest');
  await closePrep(stand);
  await leadTo(stand, name, 'show');
  await curtain(stand, false);
  mkdirSync(join(out, 'terrain'), { recursive: true });
  writeFileSync(join(out, 'terrain/clearing.zip'), await pack(stand));
  await openScene(stand, name);
  const south = meadow[road.x - left]![1];
  await edgeAlong(stand, [at(road.x, south), at(road.x + 1, south)], 'stairs');
  summary.push({ name: 'stairs', cost: await way(stand, road, goal) });
  await snap(page, 'terrain/stairs');
  assert(summary[2]!.cost < summary[0]!.cost, 'Лестница не сократила путь');

  // ── Существо, экран между боями, картинка ──
  await putMob(stand, 'goblin', at(9, 5));
  await closePrep(stand);
  await snap(page, 'guide/table');
  const goblin = view().tokens[0]!.name;
  await (await chooseFigure(stand, goblin)).getByRole('button', { name: 'Карточка' }).click();
  await snap(page, 'guide/goblin');
  await page.keyboard.press('Escape');
  await part(page, 'show-menu').click();
  await part(page, 'picture').click();
  const window = page.getByRole('dialog').last();
  await window.locator('input[type=file]').setInputFiles({ name: 'Письмо.png', mimeType: 'image/png', buffer: await letter() });
  await window.getByRole('textbox').first().fill('Письмо с печатью');
  await window.getByRole('button', { name: 'Показать на ТВ' }).last().click();
  await until('картинка на ТВ', () => view().presentation);
  await snap(tv.page, 'guide/picture');

  writeFileSync(join(out, 'terrain/clearing.json'), JSON.stringify({ name, cols, rows, own: !!own, raised: Object.keys(hill().heights).length, summary }, null, 2));
  console.log('Снимки руководства: ' + out, summary);
});
await (which === 'глаза' ? eyes() : lessons());

/** Раздатка рисуется здесь: чужих картинок в репозитории нет. */
function letter() {
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="640"><rect width="900" height="640" fill="#cdb98e"/><rect x="24" y="24" width="852" height="592" fill="none" stroke="#8a6c3c" stroke-width="4"/>
    ${[...Array(9)].map((_, i) => `<path d="M90 ${110 + i * 44}q${180 + i * 9} -14 ${360 + i % 3 * 60} 0t${250 - i % 4 * 50} 2" fill="none" stroke="#4b3a22" stroke-width="5" stroke-linecap="round"/>`).join('')}
    <circle cx="730" cy="520" r="52" fill="#8d2b24"/><circle cx="730" cy="520" r="34" fill="none" stroke="#c9574c" stroke-width="5"/></svg>`)).png().toBuffer();
}
