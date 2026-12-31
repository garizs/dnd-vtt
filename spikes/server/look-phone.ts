/** Телефон в бою на 844×390 и 568×320 с замерами. Один герой за прогон.
 *   node run/fight.mjs 1 look-phone "съёмка было" -- маг      или -- воин
 * Для «стало» в конце добавить слово стало. */
import { clickCell, gather, heroOf, settle, tokenOf, viewOf } from './battle-table.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { gridOf } from './find.ts';
import { live, network, until } from './hero-live.ts';
import { dice as faces } from './hero-live-dice.ts';
import { battle } from './hud.ts';
import { at, type Take, mine, take, yes, cancel, close, home, touch, turnTo, refresh, lay, clean, heal, check, put } from './look-hand.ts';
import { album } from './look.ts';
import { dry, studio, type Size } from './look-shoot.ts';

const who = process.argv.includes('воин') ? 'воин' : 'маг', sizes: readonly Size[] = [[844, 390], [568, 320]];
const mage = heroOf('look-mage', 'Аделаида Златопольская-Воронцова', [['sorcerer', 'draconic', 9]], { base: { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 15 }, asi: { cha: 2, con: 2 }, items: ['dagger'],
  spells: ['fire-bolt', 'ray-of-frost', 'magic-missile', 'shield', 'scorching-ray', 'misty-step', 'fireball', 'haste', 'counterspell'] });
const knight = heroOf('look-knight', 'Юн', [['paladin', 'vengeance', 8]], { base: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 14 }, items: ['greatsword', 'chain-mail'], spells: ['bless', 'cure-wounds'] });

await live(async stand => {
  const hero = who === 'маг' ? mage : knight;
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: [[hero, at(3, 4)]], enemies: [['ogre', at(4, 4)]] });
  if (dry) return;
  const cam = studio('телефон-в-бою'), phone = [...f.phones.values()][0]!, page = phone.page;
  const t: Take = { f, phone, page, look: album('телефон-пульт', 'было'), size: [844, 390] };
  if (who === 'маг') cam.fresh();
  const me = mine(t).id, ogre = tokenOf(f, 'Огр').id, weapon = who === 'маг' ? 'fire-bolt' : 'Двуручный меч';
  const calm = async () => { await close(t); await cancel(t); };
  const only = process.argv.includes('реакция');
  const snap = async (name: string, run: () => Promise<unknown> = async () => {}) => { if (!only || name.startsWith('07')) await cam.state(page, `${who} ${name}`, run, sizes); };
  const step = async (what: string, run: () => Promise<unknown>) => { try { await run(); } catch (error) { console.log(`!! ${what}: ${(error as Error).message.split('\n')[0]}`); } };

  await step('мой ход', () => turnTo(t, me));
  await snap('01 свой ход', async () => { await calm(); await home(t); });
  await snap('02 карточка умения открыта', async () => { await calm(); await take(t, weapon); await battle(page).locator('[data-part=aim-title]').tap({ timeout: 4000 }); await page.waitForTimeout(400); });
  await snap('03 выбор цели', async () => { await calm(); await home(t); await take(t, weapon); await touch(t, at(4, 4)); });
  if (who === 'маг') await snap('04 своя область на карте', async () => { await calm(); await home(t); await take(t, 'fireball', 3); await touch(t, at(7, 4)); });
  await snap('05 вопрос, бросить кость', async () => { await calm(); if (!phone.ear.view!.prompts?.length) await check(t); await page.waitForTimeout(600); });
  await step('вопросы', () => settle(f));
  await snap('06 итог удара', async () => { await calm(); await turnTo(t, me); await home(t); faces({ 20: [18] }); await take(t, weapon); await touch(t, at(4, 4)); await yes(t); await page.waitForTimeout(1300); });
  await step('вопросы', async () => { await calm(); await settle(f); });
  await snap('10 ход моба', async () => { await calm(); await put(t, ogre, at(4, 4)); await refresh(t, ogre); await page.waitForTimeout(600); });
  await snap('07 ответ в чужой ход', async () => {
    if (!phone.ear.view!.prompts?.length) {
      if (who === 'маг') {
        faces({ 20: [15] });
        const club = viewOf(f).battle?.find(one => one.id === ogre)?.cards.find(one => /палиц|дубин|булав/i.test(one.name));
        if (!club) throw Error('Нет дубины у огра: ' + viewOf(f).battle?.find(one => one.id === ogre)?.cards.map(one => one.name).join(', '));
        await stand.gm.page.locator(`[data-part=bench] [data-id="${club.id}"]`).first().click({ timeout: 4000 });
        await clickCell(f, at(3, 4));
      } else {
        // Мастер тащит огра мышью по своему экрану, как за столом.
        const gmPage = stand.gm.page; await gmPage.keyboard.press('Escape');
        const box = (await gmPage.getByTestId(testId('next-field')).locator('> div').first().boundingBox())!, { cols, rows } = gridOf(viewOf(f)), o = viewOf(f).tokens.find(one => one.id === ogre)!;
        const px = (x: number, y: number) => [box.x + x * box.width / cols, box.y + y * box.height / rows] as const;
        await gmPage.mouse.move(...px(o.x + 1, o.y + 1)); await gmPage.mouse.down(); await gmPage.mouse.move(...px(9, 5), { steps: 8 }); await gmPage.mouse.up();
      }
    }
    await until('вопрос на телефоне', () => phone.ear.view!.prompts?.length, 6000);
    await page.waitForTimeout(700);
  });
  await step('вопросы', () => settle(f));
  await step('эффекты', async () => { await put(t, ogre, at(4, 4)); await turnTo(t, me); await lay(t, [me], { known: 'bless' }, { known: 'haste' }, { known: 'mage-armor' }, { known: 'shield-of-faith' }, { known: 'blur' }, { known: 'faerie-fire' }, { known: 'bane' }, { known: 'heroism' },
    { condition: 'poisoned' }, { condition: 'frightened' }, { condition: 'deafened' }, { condition: 'prone' }, { exhaustion: 2 }); });
  await snap('08 двенадцать эффектов', async () => { await calm(); await home(t); });
  await step('снять эффекты', () => clean(t, me));
  await snap('09 ноль хитов, спасбросок от смерти', async () => {
    await calm(); await heal(t, me, 0); await turnTo(t, ogre);
    if (viewOf(f).prompts?.length) await settle(f);
    await turnTo(t, me); await page.waitForTimeout(1200);
  });
  await step('вопросы', () => settle(f));
  await step('вылечить', async () => { await heal(t, me, 30); await turnTo(t, me); });
  await snap('11 нет связи', async () => { await calm(); if (phone.ear.sockets) await network(phone, false); await page.waitForTimeout(7000); });
  await step('связь', () => network(phone, true));
  console.log('Не снято:\n' + cam.lost());
}, { audit: false });
