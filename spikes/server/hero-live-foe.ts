/** Телефон в бою: враг бьёт героя, вопрос о реакции, спасбросок концентрации. Запуск: look-hand.ts. */
import type { Command } from '@vtt/shared/table/protocol.ts';
import { gather, heroOf, ownDice, settle, tokenOf } from './battle-table.ts';
import { live } from './hero-live.ts';
import { battle } from './hud.ts';
import { dice } from './hero-live-dice.ts';
import { asked, at, clean, gm, heal, home, mine, refresh, shoot, state, strike, turnTo } from './look-hand.ts';

const mage = heroOf('look-warded', 'Лис', [['wizard', 'evocation', 9]], { base: { str: 8, dex: 14, con: 14, int: 15, wis: 10, cha: 10 }, asi: { int: 2, con: 2 }, items: ['dagger'], spells: ['fire-bolt', 'shield', 'haste', 'misty-step'] });

await live(async stand => {
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: [[mage, at(3, 4)]], enemies: [['ogre', at(4, 4)]] });
  await ownDice(f, mage.name, 'self');
  await shoot(f, 'foe', async t => {
    const me = mine(t).id, ogre = tokenOf(f, 'Огр').id, full = mine(t).health!.max!;
    await home(t);
    await gm(t, async send => { await send({ type: 'effect', change: { kind: 'add', targets: [me], from: me, what: { known: 'haste' }, concentration: true } } as Command); });
    await state(t, '01 чужой ход', () => turnTo(t, ogre));
    dice({ 20: [14, 15] });
    await state(t, '02 враг попал, вопрос', async () => { await strike(t, ogre, me); await asked(t); await t.page.waitForTimeout(500); });
    await state(t, '03 принял удар, концентрация', async () => { await battle(t.page).locator('[data-cancel]').first().tap(); await t.page.waitForTimeout(900); });
    await state(t, '04 бросок концентрации', async () => { await t.page.getByRole('button', { name: 'Кинет стол' }).tap({ timeout: 3000 }); await t.page.waitForTimeout(900); });
    await settle(f);
    await state(t, '08 после удара', () => t.page.waitForTimeout(700));
    await t.page.waitForTimeout(3000);
    await clean(t, me);
    await heal(t, me, full);
    await refresh(t);
  });
}, { audit: false });
