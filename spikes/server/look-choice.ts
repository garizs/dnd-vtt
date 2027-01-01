/** Стол в пяти местах, где кнопка обязана говорить правду. Плут против своего моба или паладин:
 *   способ действия с ценой, свёрнутый и списком; рисунок своего действия на панели хода моба; ноль хитов в свой ход;
 *   концентрация под «Благословением» своими кубиками; второй долгий отдых за сутки.
 *   node run/fight.mjs 1 look-choice "зачем" -- плут      первые три места
 *   node run/fight.mjs 1 look-choice "зачем" -- паладин   остальные два.      Снимки в .work/look/выбор */
import type { Command } from '@vtt/shared/table/protocol.ts';
import { choose, gather, heroOf, ownDice, rest, settle, tokenOf, viewOf } from './battle-table.ts';
import { asGm, endFight, enterMap, live, until } from './hero-live.ts';
import { at, cancel, heal, home, refresh, state, take, touch, turnTo, type Take } from './look-hand.ts';
import { album, phoneSizes } from './look.ts';
import { dry } from './look-shoot.ts';
import { whisper } from './sim-heroes.ts';
import { pocked } from './sim-mobs.ts';

const thief = whisper(4), knight = heroOf('choice-knight', 'Юн', [['paladin', 'vengeance', 5]], { base: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 14 }, items: ['greatsword', 'chain-mail'], spells: ['bless', 'cure-wounds'] });

await live(async stand => {
  const first = !process.argv.includes('паладин'), one = first ? thief : knight;
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: [[one, at(3, 4)]], own: [pocked],
    // Своего моба сверка без браузера не знает: он берётся из конструктора, а не из бестиария.
    enemies: dry ? [] : [[pocked.name, at(9, 4)]], doors: [[[at(6, 3), at(6, 4)]]] });
  const { page: table } = stand.gm, phone = f.phones.get(one.name)!, { page } = phone;
  if (!dry) {
    const look = album('выбор', first ? 'плут' : 'паладин'), me = tokenOf(f, one.name).id, foe = tokenOf(f, pocked.name).id, t: Take = { f, phone, page, look, size: phoneSizes[0]! };
    look.fresh();
    const gmShot = async (name: string, run: () => Promise<unknown>) => { await look.at(table, [1366, 768]); await state({ ...t, page: table, size: [1366, 768] }, name, run); await look.at(page, phoneSizes[0]!); };
    if (first) {
      await turnTo(t, me);
      await take(t, 'mage-hand'); await touch(t, at(6, 5)); await page.locator('[data-main][data-yes]').tap(); await settle(f);
      await until('рука на поле', () => viewOf(f).field?.length);
      await state(t, '1 бой, обе руки на дуге', async () => { await refresh(t); await home(t); });
      await state(t, '2 бой, способы одной цены', async () => { await take(t, 'Улучшенная волшебная рука'); });
      await cancel(t);
      await gmShot('5 ноль в свой ход, мастер', async () => { await turnTo(t, me); await heal(t, me, 0); await settle(f); await table.waitForTimeout(700); });
      await state(t, '5 ноль в свой ход, игрок', () => page.waitForTimeout(900));
      await gmShot('6 быстрые правки в бою', () => choose(f, one.name));
      await table.keyboard.press('Escape');
      await heal(t, me, 20);
      await gmShot('7 свой моб ходит', async () => { await turnTo(t, foe); await table.waitForTimeout(700); });
      // Между боями цены нет, и «быстро» от обычного отличает только знак.
      await endFight(stand, 'plain'); await enterMap(phone);
      const acts = page.getByRole('button', { name: 'Действия', exact: true });
      if (await acts.isVisible()) await acts.tap();
      if (!viewOf(f).field?.length) { await take(t, 'mage-hand'); await touch(t, at(6, 5)); await page.locator('[data-main][data-yes]').tap(); await settle(f); await until('рука на поле снова', () => viewOf(f).field?.length); }
      for (const size of phoneSizes) {
        const s: Take = { ...t, size }, way = page.locator('[data-part=aim-way] [data-key]');
        await look.at(page, size);
        await state(s, '8 между боями, способы списком', async () => { await cancel(s); if (await acts.isVisible()) await acts.tap(); await take(s, 'Улучшенная волшебная рука'); });
        await state(s, '9 между боями, вскрывает', async () => { await way.filter({ hasText: /^Рука вскрывает$/ }).tap({ timeout: 2500 }); await touch(s, at(5, 4)); });
        await state(s, '10 между боями, ряд раскрыт', () => page.locator('[data-part=aim-way-now]').tap({ timeout: 2500 }));
        await state(s, '11 между боями, вскрывает быстро', () => way.filter({ hasText: 'вскрывает, быстро' }).tap({ timeout: 2500 }));
      }
    } else {
      await ownDice(f, one.name, 'hand');
      await turnTo(t, me);
      await state(t, '8 благословение наложено', async () => { await take(t, 'bless'); await touch(t, at(3, 4)); await page.locator('[data-main][data-yes]').tap(); await settle(f); await page.waitForTimeout(700); });
      await heal(t, me, tokenOf(f, one.name).health!.current - 5);
      await until('вопрос о концентрации', () => viewOf(f).prompts?.length);
      await state(t, '9 концентрация одним броском, игрок', () => page.waitForTimeout(700));
      await gmShot('9 концентрация одним броском, мастер', () => table.waitForTimeout(300));
      await settle(f);
    }
    console.log('Снимки: ' + look.folder);
    if (first) return;
    await rest(f, 'long');
    await gmShot('10 второй долгий отдых за сутки', async () => { await asGm(stand, async line => { await line.send({ type: 'rest', change: { kind: 'call', what: 'long' } } as Command); }); await table.waitForTimeout(800); });
    await gmShot('11 разрешили, ждём игрока', async () => { await table.locator('[data-part=seat][data-id=ready]').first().click(); await table.waitForTimeout(700); });
    await state(t, '11 разрешили, вопрос у игрока', () => page.waitForTimeout(500));
  }
}, { audit: false });
