/** Касание карты открывает окно врага и дальше не идёт: кнопка окна, оказавшаяся под тем же пальцем, сама не нажимается.
 * Враг по очереди стоит под каждым из способов осмотра. Запуск: node run/fight.mjs 1 hero-live-tap "зачем" */
import { strict as assert } from 'node:assert';
import { gather, heroOf, tokenOf, viewOf } from './battle-table.ts';
import { enterMap, live, shot, tapCell, turnOf, turnPhone } from './hero-live.ts';
import { studyWindow } from './sheet-page.ts';
import { find } from './find.ts';

const mage = heroOf('look-warded', 'Лис', [['wizard', 'evocation', 9]], { base: { str: 8, dex: 14, con: 14, int: 15, wis: 10, cha: 10 }, asi: { int: 2, con: 2 }, items: ['dagger'], spells: ['fire-bolt', 'shield'] });

await live(async stand => {
  const f = await gather(stand, { name: 'Поляна', cols: 20, rows: 12, heroes: [[mage, { x: 15, y: 5 }]], enemies: [['ogre', { x: 17, y: 5 }]] });
  const phone = f.phones.get(mage.name)!, { page } = phone, window = studyWindow(page), foe = tokenOf(f, 'Огр');
  await turnOf(stand, mage);
  await turnPhone(phone, true);
  await enterMap(phone);
  const close = async () => { await window.getByRole('button', { name: 'Закрыть', exact: true }).last().tap(); await window.waitFor({ state: 'detached' }); };
  const world = find(page, 'next-field').locator('> div').first(), told = () => viewOf(f).log?.length ?? 0;
  const point = async () => { const box = (await world.boundingBox())!; return { x: box.x + (foe.x + 1) * box.width / 20, y: box.y + (foe.y + 1) * box.height / 12 }; };
  await tapCell(phone, foe);
  await window.waitFor();
  const places = await window.locator('[data-way]').evaluateAll(list => list.map(el => { const box = el.getBoundingClientRect(); return { name: el.getAttribute('aria-label')!, x: box.x + box.width / 2, y: box.y + box.height / 2 }; }));
  await close();
  const cdp = await page.context().newCDPSession(page), { width, height } = page.viewportSize()!, pressed: string[] = [], met: string[] = [];
  for (const place of places) {
    // Двумя пальцами карту двигают, пока враг не окажется там, где откроется кнопка.
    for (let n = 0; n < 6; n++) {
      const now = await point(), dx = place.x - now.x, dy = place.y - now.y;
      if (Math.hypot(dx, dy) < 6) break;
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', k?: number) => cdp.send('Input.dispatchTouchEvent', { type,
        touchPoints: k === undefined ? [] : [0, 60].map((at, id) => ({ id, x: width * .4 + at + Math.max(-200, Math.min(200, dx)) * k, y: height * .45 + Math.max(-110, Math.min(110, dy)) * k })) });
      await touch('touchStart', 0);
      for (let i = 1; i <= 8; i++) await touch('touchMove', i / 8);
      await touch('touchEnd');
      await page.waitForTimeout(250);
    }
    const now = await point(), on = await find(page, 'next-field').evaluate((el, at) => el.contains(el.ownerDocument.elementFromPoint(at.x, at.y)), now);
    console.log(`${place.name}: кнопка ${Math.round(place.x)}:${Math.round(place.y)}, враг ${Math.round(now.x)}:${Math.round(now.y)}${on ? '' : ', закрыт'}`);
    if (Math.hypot(now.x - place.x, now.y - place.y) > 20 || !on) continue;
    met.push(place.name);
    const before = told();
    await page.touchscreen.tap(now.x, now.y);
    await window.waitFor();
    await page.waitForTimeout(600);
    await shot(stand, phone, 'коснулся врага под кнопкой «' + place.name + '»');
    if (viewOf(f).prompts?.length || told() !== before) { pressed.push(place.name); break; }
    await close();
  }
  assert(met.length, 'Карта не довела врага ни до одной кнопки окна');
  assert.deepEqual(pressed, [], 'Касание врага само начало проверку');
}, { audit: false });
