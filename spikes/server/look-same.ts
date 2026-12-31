/** Телефон и ТВ до и после чистки стилей: одни и те же состояния с заданными костями.
 *
 *   node run/fight.mjs N look-same "зачем" -- было [гость]    ТВ и телефон героя или гостя
 *   node run/fight.mjs N look-same "зачем" -- стало [гость]   то же и экран мастера: осмотр, правки, очередь, картинка
 *
 * Снимки в .work/look/экраны и .work/look/мастер. Сравнить без браузера: node spikes/server/look-same.ts сверить */
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import sharp from 'sharp';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { deed, gather, heroOf, say, settle, viewOf } from './battle-table.ts';
import { asGm, curtain, endFight, live, until } from './hero-live.ts';
import { album, type Size } from './look.ts';
import { chooseFigure } from './master.ts';

const at = (x: number, y: number): Cell => ({ x, y }), [mode = 'стало', who = 'герой'] = process.argv.slice(2);

/** Сколько точек пары отличается заметно. Число урона и время могут быть разными, места на экране — нет. */
async function compare() {
  const own = resolve(import.meta.dirname, '../../..'), cut = own.lastIndexOf('/.work/lanes/'), folder = join(cut < 0 ? own : own.slice(0, cut), '.work/look/экраны');
  for (const file of readdirSync(join(folder, 'стало')).filter(one => one.endsWith('.png')).sort()) {
    const pair = [join(folder, 'было', file), join(folder, 'стало', file)];
    if (!existsSync(pair[0]!)) { console.log('нет пары', file); continue; }
    const [a, b] = await Promise.all(pair.map(one => sharp(one).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
    if (a!.data.length !== b!.data.length) { console.log('другой размер', file); continue; }
    let other = 0, left = Infinity, top = Infinity, right = 0, bottom = 0;
    for (let i = 0; i < a!.data.length; i += 3) if (Math.abs(a!.data[i]! - b!.data[i]!) + Math.abs(a!.data[i + 1]! - b!.data[i + 1]!) + Math.abs(a!.data[i + 2]! - b!.data[i + 2]!) > 48) {
      const n = i / 3, x = n % a!.info.width, y = Math.floor(n / a!.info.width);
      other++; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    console.log(`${(other / (a!.data.length / 3) * 100).toFixed(2).padStart(6)} %  ${file}${other ? `  место ${left},${top} – ${right},${bottom}` : ''}`);
  }
}

async function shoot() {
  const mage = heroOf('same-mage', 'Мира', [['wizard', 'evocation', 5]], { base: { str: 8, dex: 14, con: 14, int: 15, wis: 12, cha: 10 }, asi: { int: 2 }, items: ['dagger'], spells: ['fire-bolt', 'fireball', 'shield', 'misty-step'] });
  await live(async stand => {
    const look = album('экраны', mode), size: Size = [844, 390], big: Size = [1920, 1080];
    const f = await gather(stand, { name: 'Двор', cols: 14, rows: 9, ...(who === 'гость' ? { heroes: [], guests: [['Рем', at(4, 4)]] } : { heroes: [[mage, at(3, 4)]] }), enemies: [['ogre', at(5, 4)]] });
    const me = who === 'гость' ? 'Рем' : 'Мира', hand = f.phones.get(me)!.page, { page } = stand.gm;
    const take = async (state: string, screens: [string, Page, Size][] = [[who === 'гость' ? 'тв с гостем' : 'тв', stand.tv.page, big], [who, hand, size]]) => {
      for (const [name, on, box] of screens) {
        await look.at(on, box);
        await look.snap(on, `${name}, ${state}`).catch(error => say(f, `!! ${name}, ${state}: ${(error as Error).message.split('\n')[0]}`));
      }
    };
    const turnTo = async (name: string) => {
      for (let n = 0; n < 6 && viewOf(f).tokens.find(t => t.id === viewOf(f).turn)?.name !== name; n++) {
        await settle(f);
        const was = viewOf(f).initiative!.revision;
        await asGm(stand, line => line.send({ type: 'advance', id: line.view.turn!, revision: line.view.initiative!.revision }));
        await until('ход перешёл', () => viewOf(f).initiative!.revision !== was);
      }
    };
    await turnTo(me);
    await take('01 свой ход');
    if (who !== 'гость') {
      await deed(f, { use: 'fire-bolt', to: at(5, 4), d20: [15] });
      await take('02 попал');
    }
    const ogre = viewOf(f).tokens.find(t => t.kind === 'mob')!.name;
    await turnTo(ogre);
    await take('04 ход врага');
    if (mode === 'стало') await master(f);
    await curtain(stand, true);
    await take('05 заставка');
    await curtain(stand, false);
    await endFight(stand);
    await take('06 конец боя');
    await stand.tv.page.waitForTimeout(6000);
    await take('07 между боями');

    async function master(at: typeof f) {
      const gm = album('мастер', who), wide: Size = [1600, 900];
      const state = async (name: string, run: () => Promise<unknown>) => {
        await run().catch(error => say(at, `!! мастер, ${name}: ${(error as Error).message.split('\n')[0]}`));
        await gm.snap(page, name);
      };
      const card = async (name: string) => { await (await chooseFigure(stand, name)).getByRole('button', { name: 'Карточка' }).click(); };
      const close = async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); };
      await gm.at(page, wide);
      await state('01 бой', close);
      await state('02 правки героя', () => chooseFigure(stand, me));
      await close();
      await state('03 осмотр героя', () => card(me));
      await state('04 настроить героя', () => page.locator('[data-part=tune-open]').click());
      await close();
      await state('06 осмотр моба', () => card(ogre));
      await close();
      await state('07 число в очереди', async () => {
        const seat = page.locator('[data-part=queue] li').filter({ has: page.locator('[data-part=initiative]') }).first();
        await seat.hover();
        await seat.locator('[data-part=initiative]').click();
      });
      await close();
      await state('08 картинка', async () => { await page.locator('[data-part=show-menu]').click(); await page.locator('[data-part=picture]').click(); });
      await close();
      await state('09 хиты из журнала', async () => {
        await page.locator('[data-part=last]').click();
        await page.locator('[data-part=entry]').getByRole('button', { name: ogre }).first().click();
      });
      await close();
      await gm.at(page, [1366, 768]);
      await state('10 бой', close);
      await gm.at(page, wide);
    }
  });
}
await (mode === 'сверить' ? compare() : shoot());
