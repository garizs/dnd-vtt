/** ТВ на 1920×1080 и 3840×2160: то, чего нет в look-tv.ts. Края карты, полная очередь, ноль хитов, пропавший телефон, QR и паузы.
 *   node run/fight.mjs 1 look-tv-more "съёмка ТВ"      снимки в run/shots/m5/стало/тв-края */
import type { Command } from '@vtt/shared/table/protocol.ts';
import { bringHeroes, deed, gather, heroOf, settle, tokenOf } from './battle-table.ts';
import { find } from './find.ts';
import { curtain, endFight, live, makeCampaign, network, until } from './hero-live.ts';
import { dice as faces } from './hero-live-dice.ts';
import { add, at, clean, gm, mine, put, refresh, turnTo, type Take } from './look-hand.ts';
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
  const cam = studio('тв-края', 'стало'), tv = stand.tv.page, phone = [...f.phones.values()][0]!;
  const t: Take = { f, phone, page: phone.page, look: album('тв-пульт', 'было'), size: [844, 390] };
  const snap = (name: string, run: () => Promise<unknown> = async () => {}) => cam.state(tv, name, run, tvSizes);
  const step = async (what: string, run: () => Promise<unknown>) => { try { await run(); } catch (error) { console.log(`!! ${what}: ${(error as Error).message.split('\n')[0]}`); } };
  /** Прежний показ дочитан, внизу снова имя того, чей ход. */
  const quiet = () => tv.locator('[data-part=now]').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {});
  cam.fresh();
  await step('остальные герои', () => bringHeroes(f, [knight, priest]));
  await step('мобы', async () => { await add(t, 'goblin', at(9, 2)); await add(t, 'goblin', at(9, 7)); await add(t, 'bandit-captain', at(11, 4)); await add(t, 'priest', at(12, 6)); });
  const me = mine(t).id, ogre = tokenOf(f, 'Огр').id;


  await snap('21 удар сбил концентрацию', async () => {
    await quiet();
    await gm(t, async send => { await send({ type: 'effect', change: { kind: 'add', targets: [me], from: me, what: { known: 'bless' }, concentration: true } } as Command); });
    await refresh(t, ogre);
    faces({ 20: [18, 2] });
    await put(t, ogre, at(4, 4));
    await stand.gm.page.waitForTimeout(600);
    if (!await deed(f, { use: /палиц|дубин|булав/i, to: at(3, 4) })) throw Error('удар огра не прошёл: ' + f.gaps.at(-1));
    await settle(f);
    await until('бросок на концентрацию', () => tv.locator('[data-part=reason]').isVisible(), 9000);
  });
  await step('чистый герой', async () => { await quiet(); await clean(t, me); await turnTo(t, me); });
  await snap('22 фигуры в верхнем и нижнем ряду', async () => {
    await put(t, me, at(7, 0));
    await put(t, tokenOf(f, 'Гоблин').id, at(2, 9));
    await put(t, tokenOf(f, 'Юн').id, at(9, 0));
    await tv.waitForTimeout(1500);
  });
  await snap('23 двенадцать участников', async () => {
    for (const [x, y] of [[12, 1], [13, 2], [14, 4], [13, 7]] as const) await add(t, 'skeleton', at(x, y));
    await tv.waitForTimeout(1500);
  });
  await snap('24 ноль хитов, имя в 30 букв', async () => {
    await gm(t, async (send, view) => { const { healthRevision: revision = 0, health } = view().tokens.find(one => one.id === me)!; await send({ type: 'health', id: me, revision, change: { kind: 'damage', amount: health!.current + (health!.temp ?? 0) } } as Command); });
    await quiet();
    await tv.waitForTimeout(1500);
  });
  await step('герой встал', async () => { await gm(t, async (send, view) => { const { healthRevision: revision = 0 } = view().tokens.find(one => one.id === me)!; await send({ type: 'health', id: me, revision, change: { kind: 'heal', amount: 60 } } as Command); }); await settle(f); });
  await snap('25 телефон пропал', async () => {
    await network(phone, false);
    await until('ТВ сказал, кто пропал', () => find(tv, 'link-note').first().isVisible(), 25_000);
  });
  await step('телефон вернулся', () => network(phone, true));
  await step('бой отменён', async () => { await endFight(stand, 'plain'); });
  await snap('26 QR рядом с картой', async () => { await gm(t, async send => { await send({ type: 'qr', show: true } as Command); }); await tv.waitForTimeout(9000); });
  await snap('27 пауза с QR', async () => { await curtain(stand, true); await tv.waitForTimeout(1500); });
  await snap('28 открыта другая кампания', async () => {
    const address = tv.url();
    await curtain(stand, false).catch(() => {});
    await makeCampaign(stand, 'Другая');
    await tv.goto('about:blank');
    await tv.goto(address);
    await tv.locator('[data-part=pause] h1').waitFor({ timeout: 10_000 });
    await tv.waitForTimeout(500);
    console.log('середина слов: ' + JSON.stringify(await tv.locator('[data-part=pause]').evaluate(el => [el, el.firstElementChild!, el.querySelector('h1')!].map(node => { const { top, bottom } = node.getBoundingClientRect(); return [top, bottom, (top + bottom) / 2]; }))));
  });
  console.log('Снимки: ' + cam.folder + '\nНе снято:\n' + cam.lost());
}, { audit: false });
