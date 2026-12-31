/** Телефон в бою: «Подготовка» и её исполнение в чужой ход. Запуск: look-hand.ts. */
import { gather, heroOf, settle, tokenOf } from './battle-table.ts';
import { live } from './hero-live.ts';
import { dice } from './hero-live-dice.ts';
import { asked, at, button, cancel, home, main, mine, pageOf, shoot, state, strike, take, turnTo, yes } from './look-hand.ts';

const monk = heroOf('look-monk', 'Юн', [['monk', 'open-hand', 9]], { base: { str: 10, dex: 15, con: 14, int: 8, wis: 14, cha: 10 }, asi: { dex: 2, wis: 2 }, items: ['shortsword', 'dart'] });

await live(async stand => {
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: [[monk, at(3, 4)]], enemies: [['ogre', at(4, 4)]] });
  await shoot(f, 'ready', async t => {
    await home(t);
    await state(t, '01 карточка', async () => { await pageOf(t, 'com'); await take(t, 'Подготов'); });
    await state(t, '02 что готовлю', async () => { await yes(t); await t.page.waitForTimeout(700); });
    await state(t, '03 повод', () => main(t, 700));
    await state(t, '04 повод выбран', async () => { await button(t, 'Атакует').tap(); await t.page.waitForTimeout(250); });
    await state(t, '05 за кем следить', () => main(t, 700));
    await state(t, '06 подготовлено', () => main(t, 700));
    await settle(f);
    await state(t, '07 чужой ход, подготовлено', async () => { await turnTo(t, tokenOf(f, 'Огр').id); await t.page.waitForTimeout(500); });
    dice({ 20: [5, 15] });
    await state(t, '08 огр бьёт, исполнить?', async () => { await strike(t, tokenOf(f, 'Огр').id, mine(t).id); await asked(t); await t.page.waitForTimeout(500); });
    await state(t, '09 исполнено', () => main(t));
    await settle(f);
    await cancel(t);
    await t.page.waitForTimeout(3000);
    await turnTo(t, mine(t).id);
  });
}, { audit: false });
