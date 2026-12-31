/** Телефон в бою глазами: один герой, один враг, состояния снимаются на трёх размерах. Рядом стоят только фигуры, которые ставит мастер, они не ходят.
 *
 *   node run/fight.mjs N screens "зачем" -- маг было        прицелы, длинное имя, двенадцать эффектов, окна, нет связи
 *   node run/fight.mjs N screens "зачем" -- воин стало      попадание с приёмами, вопросы, лежащий, опасный путь, ноль хитов
 *   node run/fight.mjs N screens "зачем" -- гость стало     гость без листа
 *   третье слово — ширина одного размера: 844, 740 или 568. Снимки в .work/look/телефон-<кто>, смотреть через look.ts
 */
import { writeFileSync } from 'node:fs';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { gather, heroOf, ownDice, say, settle, tokenOf, viewOf } from './battle-table.ts';
import { live, network } from './hero-live.ts';
import { dice as faces } from './hero-live-dice.ts';
import { battle } from './hud.ts';
import { css } from './find.ts';
import { heroBadge } from './sheet-page.ts';
import { album, phoneSizes } from './look.ts';
import { at, type Take, state, mine, gm, take, yes, cancel, pageOf, home, touch, turnTo, refresh, add, lay, clean, heal, close, button, check, other } from './look-hand.ts';

const [who = 'маг', label = 'стало', width] = process.argv.slice(2);
const sizes = phoneSizes.filter(([w]) => !width || String(w) === width);

const long = 'Аделаида Златопольская-Воронцова';
const mage = heroOf('look-mage', long, [['sorcerer', 'draconic', 9]], { base: { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 15 }, asi: { cha: 2, con: 2 }, items: ['dagger'],
  choices: { 'metamagic-1': ['metamagic-distant-spell', 'metamagic-heightened-spell'] },
  spells: ['fire-bolt', 'ray-of-frost', 'magic-missile', 'shield', 'scorching-ray', 'misty-step', 'fireball', 'haste', 'counterspell', 'lightning-bolt', 'wall-of-fire', 'hold-monster'] });
const knight = heroOf('look-knight', 'Юн', [['paladin', 'vengeance', 8], ['fighter', 'battle-master', 4]], { base: { str: 15, dex: 10, con: 14, int: 8, wis: 10, cha: 14 }, asi: { str: 2, cha: 2 }, items: ['greatsword', 'chain-mail', 'javelin'],
  choices: { 'paladin-fighting-style': ['fighting-style-great-weapon-fighting'], 'battle-master-maneuvers': ['maneuver-trip-attack', 'maneuver-menacing-attack', 'maneuver-pushing-attack'] },
  spells: ['bless', 'shield-of-faith', 'thunderous-smite', 'cure-wounds'] });

async function magic(t: Take) {
  const me = mine(t).id, ogre = tokenOf(t.f, 'Огр').id;
  await turnTo(t, me);
  await home(t);
  await state(t, '01 свой ход, атаки', () => pageOf(t, 'atk'));
  await state(t, '02 свой ход, общие', () => pageOf(t, 'com'));
  await state(t, '03 свой ход, второй круг', () => pageOf(t, '2'));
  await state(t, '04 отказ с причиной', async () => { await pageOf(t, 'atk'); await battle(t.page).locator('[data-hand] [data-key][aria-disabled=true]').first().tap({ timeout: 2500, force: true }); });
  await pageOf(t, 'atk');
  await t.page.waitForTimeout(2600);
  await state(t, '05 прицел, цель не выбрана', () => take(t, 'fire-bolt'));
  await state(t, '06 прицел, цель выбрана', () => touch(t, at(6, 3)));
  await state(t, '07 прицел, почему помеха', async () => { await battle(t.page).locator('[data-part=aim] [data-roll-mode]').tap(); });
  await cancel(t);
  await state(t, '08 область без места', () => take(t, 'fireball', 3));
  await state(t, '09 область на месте', () => touch(t, at(6, 4)));
  await state(t, '10 область, круг выше', async () => { await battle(t.page).locator('[data-upcast]').tap(); await t.page.waitForTimeout(400); });
  await cancel(t);
  await home(t);
  await state(t, '11 три луча в разных рядах', async () => { await take(t, 'scorching-ray', 2); for (const to of [at(6, 3), at(5, 6), at(8, 1)]) await touch(t, to); });
  await cancel(t);
  await home(t);
  await state(t, '12 на союзника', async () => { await take(t, 'haste', 3); await touch(t, at(4, 4)); });
  await cancel(t);
  await state(t, '13 стена', async () => { await take(t, 'wall-of-fire', 4); await touch(t, at(5, 4)); });
  await cancel(t);
  await state(t, '14 линия', async () => { await take(t, 'lightning-bolt', 3); await touch(t, at(6, 4)); });
  await cancel(t);
  await state(t, '15 карточка умения', async () => { await take(t, 'fireball', 3); await battle(t.page).locator('[data-part=aim-title]').tap(); await t.page.waitForTimeout(300); });
  await close(t);
  await cancel(t);
  await state(t, '16 окно героя', async () => { await heroBadge(battle(t.page)).first().tap(); await t.page.waitForTimeout(300); });
  await close(t);
  await state(t, '17 осмотр врага', async () => { await home(t); await touch(t, at(6, 3)); await t.page.waitForTimeout(300); });
  await close(t);

  await lay(t, [me], { known: 'bless' }, { known: 'haste' }, { known: 'mage-armor' }, { known: 'shield-of-faith' }, { known: 'blur' }, { known: 'faerie-fire' }, { known: 'bane' }, { known: 'heroism' },
    { condition: 'poisoned' }, { condition: 'frightened' }, { condition: 'deafened' }, { condition: 'prone' }, { exhaustion: 2 });
  await state(t, '18 двенадцать эффектов', () => home(t));
  await state(t, '19 что на мне', async () => { await battle(t.page).getByTestId(testId('own-effects')).tap(); await t.page.waitForTimeout(300); });
  await close(t);
  await state(t, '20 прицел с помехой', async () => { await take(t, 'fire-bolt'); await touch(t, at(6, 3)); await battle(t.page).locator('[data-part=aim] [data-roll-mode]').tap(); });
  await cancel(t);
  await clean(t, me);

  await state(t, '21 нет связи', async () => { await network(t.phone, false); await t.page.waitForTimeout(6500); });
  await state(t, '22 нет связи, касание', async () => { await battle(t.page).locator('[data-hand] [data-key]').first().tap({ timeout: 2500, force: true }); });
  await network(t.phone, true);
  await t.page.waitForTimeout(500);

  await state(t, '23 чужой ход', () => refresh(t, ogre));
  await turnTo(t, me);
  await other(t);
  await state(t, '27 левша, свой ход', () => home(t));
  await state(t, '28 левша, прицел', async () => { await take(t, 'fireball', 3); await touch(t, at(6, 4)); });
  await cancel(t);
  await other(t);
  faces({ 20: [18] });
  await state(t, '24 бросок атаки', async () => { await take(t, 'fire-bolt'); await touch(t, at(6, 3)); await yes(t); await t.page.waitForTimeout(700); });
  await t.page.waitForTimeout(3500);
  await settle(t.f);
  await refresh(t);
  await heal(t, ogre, viewOf(t.f).tokens.find(one => one.id === ogre)!.health!.max!);
}

async function fight(t: Take) {
  const me = mine(t).id, ogre = tokenOf(t.f, 'Огр').id, full = viewOf(t.f).tokens.find(one => one.id === me)!.health!.max!;
  await turnTo(t, me);
  await home(t);
  await state(t, '01 свой ход', () => pageOf(t, 'atk'));
  await state(t, '02 общие', () => pageOf(t, 'com'));
  await state(t, '03 наложение рук', async () => { await heal(t, me, full - 20); await take(t, 'lay-on-hands'); await touch(t, at(4, 4)).catch(() => {}); });
  await cancel(t);
  await state(t, '04 толчок', async () => { await take(t, 'shove'); await touch(t, at(5, 4)); });
  await cancel(t);
  faces({ 20: [19] });
  await state(t, '05 после попадания', async () => { await take(t, 'Двуручный меч'); await touch(t, at(5, 4)); await yes(t); await t.page.waitForTimeout(900); });
  await t.page.waitForTimeout(3600);
  await state(t, '06 после попадания, бросок погас', async () => {});
  await settle(t.f);
  await state(t, '07 удар потрачен', async () => { const off = button(t, 'Закрыть'); if (await off.isVisible()) await off.tap(); });
  await state(t, '08 уйти от врага', async () => { await touch(t, at(3, 2)); });
  await cancel(t);
  await lay(t, [me], { condition: 'prone' });
  await state(t, '09 лежит', () => home(t));
  await lay(t, [me], { condition: 'paralyzed' });
  await state(t, '10 лежит и парализован', () => home(t));
  await state(t, '11 нельзя встать', async () => { await battle(t.page).locator('[data-look] button, [data-part=stand]').first().tap({ timeout: 2000, force: true }); });
  await clean(t, me);
  await state(t, '12 преимущество и помеха, метки', async () => { await lay(t, [me], { condition: 'poisoned' }, { known: 'bless' }, { known: 'faerie-fire' }); await lay(t, [ogre], { condition: 'restrained' }); await refresh(t); await take(t, 'Двуручный меч'); await touch(t, at(5, 4)); await battle(t.page).locator('[data-part=aim] [data-roll-mode]').tap(); });
  await cancel(t);
  await clean(t, me);
  await clean(t, ogre);
  const token = () => viewOf(t.f).tokens.find(one => one.id === me)!;
  await state(t, '13 проверка мастера', () => check(t));
  await state(t, '14 бросок проверки', async () => { await battle(t.page).locator('[data-main]').tap(); await t.page.waitForTimeout(800); });
  await t.page.waitForTimeout(3000);
  await settle(t.f);
  await clean(t, me);
  await ownDice(t.f, 'Юн', 'hand');
  await state(t, '16 свои кубики', () => check(t));
  await settle(t.f);
  await t.page.waitForTimeout(500);
  await ownDice(t.f, 'Юн', 'table');
  await settle(t.f);
  await turnTo(t, me);
  await t.page.waitForTimeout(1500);

  await heal(t, me, 0);
  await state(t, '17 ноль хитов, мой ход', async () => { await t.page.waitForTimeout(500); });
  await state(t, '18 ноль хитов, чужой ход', () => refresh(t, ogre));
  await turnTo(t, me);
  if (viewOf(t.f).prompts?.length) await settle(t.f);
  await heal(t, me, full);
  await t.page.waitForTimeout(400);
  await refresh(t);
}

async function visitor(t: Take) {
  const me = mine(t).id, ogre = tokenOf(t.f, 'Огр').id;
  await turnTo(t, me);
  await home(t);
  await state(t, '01 свой ход', async () => {});
  await state(t, '02 действие', async () => { await battle(t.page).locator('[data-main]').first().tap(); });
  await cancel(t);
  await state(t, '04 хиты', async () => { await heroBadge(battle(t.page)).first().tap(); await t.page.waitForTimeout(400); });
  await close(t);
  await state(t, '05 кубики и облик', async () => { await t.page.getByTestId(testId('guest-tools')).tap(); await t.page.waitForTimeout(400); });
  await close(t);
  await gm(t, async (send, view) => { const { healthRevision: revision = 0 } = view().tokens.find(one => one.id === me)!; await send({ type: 'health', id: me, revision, change: { kind: 'set', current: 24, max: 24, temp: 0 } } as Command); });
  await state(t, '09 хиты есть', async () => { await heroBadge(battle(t.page)).first().tap(); await t.page.waitForTimeout(400); });
  await close(t);
  await heal(t, me, 0);
  await state(t, '10 ноль хитов', async () => {});
  await state(t, '11 ноль хитов, окно', async () => { await heroBadge(battle(t.page)).first().tap(); await t.page.waitForTimeout(400); });
  await close(t);
  await heal(t, me, 24);
  await state(t, '06 чужой ход', () => refresh(t, ogre));
  await state(t, '07 проверка', () => check(t));
  await state(t, '08 бросок', async () => { await battle(t.page).locator('[data-main]').tap(); await t.page.waitForTimeout(800); });
  await t.page.waitForTimeout(3000);
  await gm(t, async send => { await send({ type: 'curtain', closed: true } as Command); });
  await state(t, '12 занавес, вопрос', () => check(t));
  await state(t, '13 занавес, ответ', async () => { await t.page.locator('[data-part=question-sign], ' + css('prompt') + ' button').first().tap({ timeout: 3000 }); await t.page.waitForTimeout(500); });
  await gm(t, async send => { await send({ type: 'curtain', closed: false } as Command); });
  await settle(t.f);
  await turnTo(t, me);
  await t.page.waitForTimeout(3000);
}

await live(async stand => {
  const guest = who === 'гость', hero = who === 'маг' ? mage : knight, start = who === 'маг' ? at(2, 4) : at(4, 4);
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: guest ? [] : [[hero, start]], guests: guest ? [['Рем', start]] : [], enemies: [['ogre', who === 'маг' ? at(6, 3) : at(5, 4)]] });
  const phone = [...f.phones.values()][0]!, look = album('телефон-' + who, label), t: Take = { f, phone, page: phone.page, look, size: sizes[0]! };
  look.fresh();
  if (who === 'маг') { await add(t, 'goblin', at(5, 6)); await add(t, 'bandit-captain', at(8, 1)); await add(t, 'priest', at(4, 4)); await add(t, 'goblin', at(8, 3)); }
  await turnTo(t, mine(t).id);
  writeFileSync(look.folder + '/карточки.json', JSON.stringify(phone.ear.view!.battle, null, 1));
  for (const size of sizes) {
    t.size = size;
    await look.at(phone.page, size);
    await (who === 'маг' ? magic : guest ? visitor : fight)(t);
  }
  say(f, 'Снимки: ' + look.folder);
}, { audit: false });
