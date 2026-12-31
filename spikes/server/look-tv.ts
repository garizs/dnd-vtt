/** ТВ на 1920×1080 и 3840×2160: состояния куска 08 подряд, с замерами.
 *   node run/fight.mjs 1 look-tv "съёмка ТВ"      снимки в run/shots/m5/стало/тв, края и паузы снимает look-tv-more.ts
 * В расстановке один герой и один враг, остальных приводит мастер по ходу, как в hero-live-screens.ts. */
import type { Command } from '@vtt/shared/table/protocol.ts';
import { bringHeroes, gather, heroOf, settle, tokenOf, viewOf, deed } from './battle-table.ts';
import { find } from './find.ts';
import { asGm, callToFight, curtain, drawnPicture, endFight, live, until } from './hero-live.ts';
import { dice as faces } from './hero-live-dice.ts';
import { battle } from './hud.ts';
import { at, type Take, mine, gm, take, yes, cancel, touch, turnTo, refresh, add, lay, clean, put } from './look-hand.ts';
import { album } from './look.ts';
import { dry, studio, tvSizes } from './look-shoot.ts';

const long = 'Аделаида Златопольская-Воронцова';
const mage = heroOf('look-mage', long, [['sorcerer', 'draconic', 9]], { base: { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 15 }, asi: { cha: 2, con: 2 }, items: ['dagger'],
  spells: ['fire-bolt', 'ray-of-frost', 'magic-missile', 'shield', 'scorching-ray', 'misty-step', 'fireball', 'haste', 'counterspell'] });
const knight = heroOf('look-knight', 'Юн', [['paladin', 'vengeance', 8]], { base: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 14 }, items: ['greatsword', 'chain-mail'], spells: ['bless', 'cure-wounds'] });
const priest = heroOf('look-priest', 'Отец Варфоломей', [['cleric', 'life', 7]], { base: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 10 }, items: ['mace', 'shield'], spells: ['bless', 'cure-wounds', 'spiritual-weapon'] });

await live(async stand => {
  const f = await gather(stand, { name: 'Старая соляная застава у брода', cols: 16, rows: 10, heroes: [[mage, at(3, 4)]], enemies: [['ogre', at(7, 4)]] });
  if (dry) return;
  const cam = studio('тв', 'стало'), tv = stand.tv.page, phone = [...f.phones.values()][0]!;
  const t: Take = { f, phone, page: phone.page, look: album('тв-пульт', 'было'), size: [844, 390] };
  const snap = (name: string, run: () => Promise<unknown> = async () => {}) => cam.state(tv, name, run, tvSizes);
  const step = async (what: string, run: () => Promise<unknown>) => { try { await run(); } catch (error) { console.log(`!! ${what}: ${(error as Error).message.split('\n')[0]}`); } };
  /** Прежний показ дочитан, внизу снова имя того, чей ход. */
  const quiet = () => tv.locator('[data-part=now]').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {});
  cam.fresh();
  await step('остальные герои', () => bringHeroes(f, [knight, priest]));
  await step('мобы', async () => { await add(t, 'goblin', at(9, 2)); await add(t, 'goblin', at(9, 7)); await add(t, 'bandit-captain', at(11, 4)); await add(t, 'priest', at(12, 6)); });
  const me = mine(t).id, ogre = tokenOf(f, 'Огр').id;

  await step('ход героя', () => turnTo(t, me));
  await snap('01 бой, ход героя с длинным именем', () => tv.waitForTimeout(1500));
  await snap('02 бой, герой целится', async () => { await take(t, 'fire-bolt'); await touch(t, at(7, 4)); });
  faces({ 20: [19] });
  await snap('03 бросок атаки', async () => { await yes(t); await tv.waitForTimeout(600); });
  await snap('04 итог удара', () => tv.waitForTimeout(1500));
  await step('вопросы', async () => { await cancel(t); await settle(f); });
  await snap('05 двенадцать эффектов', async () => {
    await lay(t, [me], { known: 'bless' }, { known: 'haste' }, { known: 'mage-armor' }, { known: 'shield-of-faith' }, { known: 'blur' }, { known: 'faerie-fire' }, { known: 'bane' }, { known: 'heroism' },
      { condition: 'poisoned' }, { condition: 'frightened' }, { condition: 'deafened' }, { condition: 'prone' }, { exhaustion: 2 });
    await tv.waitForTimeout(3000);
  });
  await step('снять эффекты', () => clean(t, me));
  await snap('06 после урона мастером 128 по герою', async () => {
    await gm(t, async (send, view) => { const { healthRevision: revision = 0 } = view().tokens.find(one => one.id === me)!; await send({ type: 'health', id: me, revision, change: { kind: 'set', current: 228, max: 250, temp: 0 } } as Command); });
    await gm(t, async (send, view) => { const { healthRevision: revision = 0 } = view().tokens.find(one => one.id === me)!; await send({ type: 'health', id: me, revision, change: { kind: 'damage', amount: 128 } } as Command); });
    await tv.waitForTimeout(150);
  });
  await step('ход огра', () => refresh(t, ogre));
  await snap('07 бой, ход моба', () => tv.waitForTimeout(3000));
  await snap('08 бой, удар моба', async () => {
    await put(t, ogre, at(4, 4));
    await stand.gm.page.waitForTimeout(600);
    faces({ 20: [18] });
    if (!await deed(f, { use: /палиц|дубин|булав/i, to: at(3, 4) })) throw Error('удар огра не прошёл: ' + f.gaps.at(-1));
  });
  await step('вопросы', () => settle(f));
  await step('ход героя', async () => { await turnTo(t, me); await quiet(); });
  await snap('09 ждём игрока, проверка', async () => {
    await gm(t, async send => { await send({ type: 'askCheck', ids: [me], skill: 'perception', dc: null, secret: false } as Command); });
    await until('вопрос на телефоне', () => phone.ear.view!.prompts?.length);
    await tv.waitForTimeout(800);
  });
  // Проверка по просьбе мастера видна мастеру и игроку, на ТВ её нет (battle-event.ts, private): снимать нечего.
  await step('вопросы', () => settle(f));
  await snap('11 нет связи', async () => { await tv.context().setOffline(true); await tv.waitForTimeout(12_000); });
  await step('связь вернулась', async () => { await tv.context().setOffline(false); await tv.waitForTimeout(3000); });
  await snap('12 показ картинки', async () => {
    const page = stand.gm.page;
    await page.locator('[data-part=show-menu]').click();
    await page.locator('[data-part=picture]').click();
    const box = page.getByRole('dialog').last();
    await box.locator('input[type=file]').setInputFiles({ name: 'Письмо.webp', mimeType: 'image/webp', buffer: await drawnPicture({ cols: 12, rows: 8 }) });
    await box.getByRole('textbox').first().fill('Письмо с печатью коменданта соляной заставы, найденное у брода');
    await find(box, 'presentation-submit').click({ timeout: 5000 });
    await until('картинка на ТВ', () => viewOf(f).presentation);
    await tv.waitForTimeout(1500);
  });
  await step('к карте', () => gm(t, async send => { await send({ type: 'present', image: null, caption: '' } as Command); }));
  await snap('13 занавес в бою', async () => { await curtain(stand, true); await tv.waitForTimeout(1500); });
  await step('занавес', () => curtain(stand, false));

  await snap('14 конец боя, победа', async () => { await endFight(stand, 'victory'); await tv.waitForTimeout(1200); });
  await snap('15 мирная карта после боя', () => tv.waitForTimeout(7000));
  await step('мастер ничего не держит', async () => { await stand.gm.page.keyboard.press('Escape'); await stand.gm.page.keyboard.press('Escape'); });
  await snap('16 отдых, мастер зовёт', async () => {
    await stand.gm.page.locator('[data-part=rest-open]').click({ timeout: 5000 });
    await stand.gm.page.locator('[data-part=rest-offer][data-id=short]').click();
    await until('отдых предложен', () => viewOf(f).rest);
    await tv.waitForTimeout(1500);
  });
  await snap('17 отдых идёт', async () => {
    for (const one of f.phones.values()) await one.page.locator('[data-part=rest-join]').tap({ timeout: 4000 }).catch(() => {});
    await gm(t, async () => {});
    const go = stand.gm.page.locator('[data-part=go], [data-part=rest] button[data-variant=primary]').first();
    if (stand.tv.ear.view?.rest?.phase !== 'rest' && await go.isVisible()) await go.click();
    await until('группа отдыхает', () => stand.tv.ear.view?.rest?.phase === 'rest', 6000);
    await tv.waitForTimeout(1500);
  });
  await snap('18 отдых окончен', async () => {
    for (const one of f.phones.values()) { const done = one.page.locator('[data-part=rest-done]'); if (await done.isVisible()) await done.tap(); }
    await until('отдых окончен', () => { const phase = stand.tv.ear.view?.rest?.phase; return !phase || phase === 'over'; }, 8000);
    await tv.waitForTimeout(800);
  });
  await snap('19 новый уровень', async () => {
    await stand.gm.page.keyboard.press('Escape');
    await stand.gm.page.locator('[data-part=level-open]').click({ timeout: 5000 });
    await stand.gm.page.locator('[data-part=level-all], [data-part=level-grant]').first().click({ timeout: 5000 });
    await tv.waitForTimeout(1500);
  });
  await step('закрыть окно уровня', () => stand.gm.page.keyboard.press('Escape'));
  await snap('20 сбор инициативы', async () => {
    await asGm(stand, async line => { for (const one of line.view.tokens.filter(one => one.kind !== 'hero')) if (one.defeated && one.health) await line.try({ type: 'health', id: one.id, revision: one.healthRevision ?? 0, change: { kind: 'heal', amount: 5 } } as Command); });
    await callToFight(stand, 'Старая соляная застава у брода');
    await tv.waitForTimeout(1500);
  });
  console.log('Снимки: ' + cam.folder + '\nНе снято:\n' + cam.lost());
}, { audit: false });
