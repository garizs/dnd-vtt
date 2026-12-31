/** Телефон в бою: путь через огонь, закрытый уступ, крутой склон, лазание, край и падение, цель за укрытием. Запуск: look-hand.ts. */
import type { Command } from '@vtt/shared/table/protocol.ts';
import { gather, heroOf, settle, tokenOf, viewOf } from './battle-table.ts';
import { live } from './hero-live.ts';
import { battle } from './hud.ts';
import { add, at, cancel, clean, gm, heal, home, mine, pageOf, put, refresh, shoot, state, take, touch, travel } from './look-hand.ts';

const monk = heroOf('look-monk', 'Юн', [['monk', 'open-hand', 9]], { base: { str: 10, dex: 15, con: 14, int: 8, wis: 14, cha: 10 }, asi: { dex: 2, wis: 2 }, items: ['shortsword', 'dart'] });

await live(async stand => {
  // Наверху площадка в 10 футов с обрывом со всех сторон, слева горка с крутым склоном. Внизу полоса огня, перед дальним огром встаёт ещё один.
  const f = await gather(stand, { name: 'Перевал', cols: 14, rows: 9, heroes: [[monk, at(3, 4)]], enemies: [['ogre', at(9, 3)]],
    heights: [[[at(2, 1), at(5, 2)], 10], [[at(0, 4), at(0, 5)], 10, 'steep']], places: [['campfire', [at(0, 6), at(6, 6)]]] });
  await shoot(f, 'relief', async t => {
    const me = mine(t).id, ogre = tokenOf(f, 'Огр'), full = mine(t).health!.max!;
    await home(t);
    await state(t, '01 путь через огонь', () => touch(t, at(3, 7)));
    await cancel(t);
    await state(t, '02 уступ закрыт', () => touch(t, at(3, 2)));
    await t.page.waitForTimeout(2600);
    await state(t, '03 крутой склон', () => touch(t, at(0, 4)));
    await cancel(t);
    await put(t, me, at(3, 4));
    await refresh(t);
    await state(t, '04 общие действия', () => pageOf(t, 'com'));
    await state(t, '05 лезу на уступ', async () => { await travel(t, 'climb'); await t.page.waitForTimeout(300); await touch(t, at(3, 2)); });
    await cancel(t);
    await travel(t, 'walk');
    await refresh(t);
    await state(t, '06 наверху, край вниз', async () => { await put(t, me, at(3, 2)); await t.page.waitForTimeout(700); await touch(t, at(4, 3)); });
    await t.page.waitForTimeout(2600);
    await state(t, '07 упал', async () => {
      await put(t, me, at(3, 3));
      await gm(t, async (send, view) => { const { healthRevision: revision = 0 } = view().tokens.find(one => one.id === me)!; await send({ type: 'fall', id: me, revision, feet: 10, others: [] } as Command); });
      await t.page.waitForTimeout(900);
    });
    await settle(f);
    await clean(t, me);
    await heal(t, me, full);
    await put(t, me, at(3, 4));
    if (!viewOf(f).tokens.some(one => one.x === 6 && one.y === 3)) await add(t, 'ogre', at(6, 3));
    await state(t, '08 цель за укрытием', async () => { await pageOf(t, 'atk'); await take(t, 'Дротик'); await touch(t, at(ogre.x, ogre.y)); });
    await state(t, '09 от чего помеха', () => battle(t.page).locator('[data-part=aim] [data-roll-mode]').first().tap({ timeout: 2500 }));
    await cancel(t);
  });
}, { audit: false });
