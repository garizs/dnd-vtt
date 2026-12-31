/** Телефон в бою: «Духовное оружие» стоит, его накладывают ещё раз; длинное имя умения и делёж лечения. Запуск: look-hand.ts. */
import { gather, heroOf, settle } from './battle-table.ts';
import { live } from './hero-live.ts';
import { at, cancel, clean, heal, home, mine, pageOf, refresh, shoot, state, take, touch, turnTo, yes } from './look-hand.ts';

const priest = heroOf('look-priest', 'Ольха', [['cleric', 'life', 6], ['druid', 'land', 5]], { base: { str: 10, dex: 12, con: 14, int: 8, wis: 15, cha: 10 }, asi: { wis: 2 }, items: ['mace', 'shield', 'chain-shirt', 'amulet'],
  spells: ['sacred-flame', 'healing-word', 'bless', 'spiritual-weapon', 'mass-healing-word', 'conjure-animals', 'produce-flame'] });

await live(async stand => {
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: [[priest, at(3, 4)]], enemies: [['ogre', at(6, 4)]] });
  await shoot(f, 'twice', async t => {
    const me = mine(t).id, full = mine(t).health!.max!;
    await home(t);
    await state(t, '01 длинное имя умения', async () => { await pageOf(t, 'atk'); await take(t, 'channel-divinity-preserve-life'); });
    await cancel(t);
    await state(t, '02 делёж лечения', async () => { await heal(t, me, 10); await take(t, 'channel-divinity-preserve-life'); await touch(t, at(3, 4)); });
    await cancel(t);
    await heal(t, me, full);
    await state(t, '03 прицел', async () => { await pageOf(t, '2'); await take(t, 'spiritual-weapon'); await touch(t, at(6, 4)); });
    await state(t, '04 наложено', async () => { await yes(t); await t.page.waitForTimeout(900); });
    await settle(f);
    await t.page.waitForTimeout(3000);
    await refresh(t);
    await turnTo(t, me);
    await state(t, '05 оружие стоит', () => pageOf(t, '2'));
    await state(t, '06 наложить заново', () => take(t, 'spiritual-weapon'));
    await cancel(t);
    await clean(t, me);
    await refresh(t);
  });
}, { audit: false });
