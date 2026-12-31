/** Телефон в бою: удар монаха, «Шквал ударов» и крестик вместо второй атаки. Запуск: look-hand.ts. */
import { gather, heroOf, settle, tokenOf } from './battle-table.ts';
import { live } from './hero-live.ts';
import { dice } from './hero-live-dice.ts';
import { asked, at, heal, home, main, pageOf, refresh, shoot, state, take, tile, touch, yes } from './look-hand.ts';

const monk = heroOf('look-monk', 'Юн', [['monk', 'open-hand', 9]], { base: { str: 10, dex: 15, con: 14, int: 8, wis: 14, cha: 10 }, asi: { dex: 2, wis: 2 }, items: ['shortsword', 'dart'] });

await live(async stand => {
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: [[monk, at(3, 4)]], enemies: [['ogre', at(4, 4)]] });
  await shoot(f, 'flurry', async t => {
    const ogre = tokenOf(f, 'Огр');
    await home(t);
    await state(t, '01 до удара', () => pageOf(t, 'atk'));
    dice({ 20: [15] });
    await state(t, '02 после удара', async () => { await take(t, 'Короткий меч'); await touch(t, at(4, 4)); await yes(t); await t.page.waitForTimeout(900); });
    await settle(f);
    await t.page.waitForTimeout(3200);
    dice({ 20: [14, 13] });
    await state(t, '03 прицел шквала', async () => { await take(t, 'flurry-of-blows'); if (tile(t, 'flurry-of-blows')?.aim.kind === 'target') await touch(t, at(4, 4)); });
    await state(t, '04 шквал, первый вопрос', async () => { await yes(t); await asked(t); await t.page.waitForTimeout(500); });
    for (let n = 5; n < 10 && t.phone.ear.view!.prompts?.length; n++) await state(t, `0${n} дальше`, () => main(t));
    await settle(f);
    await t.page.waitForTimeout(3000);
    await heal(t, ogre.id, ogre.health!.max!);
    await refresh(t);
  });
}, { audit: false });
