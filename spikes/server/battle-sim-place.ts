/** Проба стенда: какую клетку выбрали. Скакун занимает четыре клетки, балор девять. Годное место отмечено сразу, негодное красное и с причиной.
 * Телефон и мастер видят одно и то же. */
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { curtain, enterMap, makeCampaign, makeLocation, shot, turnPhone, until, type Phone } from './hero-live.ts';
import { beginFight, bringHeroes, calmDeed, rollInitiative, takePlaces, tokenOf, turnTo, viewOf } from './battle-table.ts';
import { gridOf } from './find.ts';
import { battle } from './hud.ts';
import { cancel, take, touch, type Take } from './look-hand.ts';
import { aurelia, les } from './sim-heroes.ts';
import { play, type Sim } from './sim-steps.ts';

const heroes = [aurelia(9), les(9)];
const handOf = (s: Sim, phone: Phone) => ({ f: s, phone, page: phone.page }) as unknown as Take;
/** Сколько клеток отмечено и каким видом: его читают на самом поле. */
async function marked(s: Sim, screen: Phone | Sim['stand']['gm'], title: string, look: 'jump' | 'hazard', cells: number, why?: string) {
  const mark = screen.page.locator(`[data-look=${look}] path`), words = screen.page.getByTestId(testId(screen === s.stand.gm ? 'next-gm' : 'next-phone'));
  const drawn = async () => (await mark.evaluateAll(list => list.map(one => (one.getAttribute('d')!.match(/M/g) ?? []).length))).includes(cells);
  await until(`${title}: ${look}, клеток ${cells}`, drawn, 4000).catch(e => s.wrong((e as Error).message));
  if (why) await until(`${title}: «${why}»`, async () => (await words.innerText()).includes(why), 3000).catch(e => s.wrong((e as Error).message));
  await shot(s.stand, screen, title);
}
/** Мышь мастера над клеткой, без нажатия. */
async function over(s: Sim, cell: Cell) {
  const { page, ear } = s.stand.gm, box = (await page.getByTestId(testId('next-field')).locator('> div').first().boundingBox())!, { cols, rows } = gridOf(ear.view!);
  await page.mouse.move(box.x + (cell.x + .5) * box.width / cols, box.y + (cell.y + .5) * box.height / rows, { steps: 3 });
}
await play({ name: 'Проба: выбранная клетка', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба клетки');
    await makeLocation(s.stand, { name: 'Поляна', cols: 14, rows: 9, entry: [{ x: 1, y: 1 }, { x: 4, y: 6 }], enemies: [['balor', { x: 9, y: 3 }]] }, true);
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
  },
  steps: [
    { n: '1.1', who: 'Аврелия', does: 'Выбирает место скакуну до боя', run: async s => {
      const phone = s.phones.get('Аврелия')!, t = handOf(s, phone), acts = battle(phone.page).getByRole('button', { name: 'Действия', exact: true });
      await turnPhone(phone, true);
      await enterMap(phone);
      if (await acts.isVisible()) await acts.tap();
      await take(t, 'find-steed');
      const mate = tokenOf(s, 'Лесь'), wide = { x: mate.x + 2, y: mate.y };
      await touch(t, wide);
      await marked(s, phone, 'место коню', 'jump', 4);
      await touch(t, { x: mate.x, y: mate.y });
      await marked(s, phone, 'место занято', 'hazard', 4, 'Место занято');
      // Клетка над товарищем свободна, а место для коня заходит на него самого.
      await touch(t, { x: mate.x, y: mate.y - 1 });
      await marked(s, phone, 'тесно, встанет пони', 'jump', 1);
      await cancel(t);
      await calmDeed(s, 'Аврелия', { use: 'find-steed', to: wide });
    }, gm: { 'конь занял четыре клетки': (v, s) => v.tokens.some(t => t.figure?.size === 'large' && t.x === tokenOf(s, 'Лесь').x + 2 && t.y === tokenOf(s, 'Лесь').y) } },
    { n: '1.2', who: 'Лесь', does: 'Отвечает на вопрос, где встать зверю', run: async s => {
      const phone = s.phones.get('Лесь')!;
      s.answer = q => q.choices.find(c => c.label === 'Волк')?.id;
      s.before = async q => {
        if (q.input?.kind !== 'point') return;
        const { x, y } = tokenOf(s, 'Аврелия');
        await touch(handOf(s, phone), { x, y });
        await marked(s, phone, 'зверю занято', 'hazard', 1, 'Место занято');
      };
      await calmDeed(s, 'Лесь', { use: 'beast-master-rangers-companion' });
      s.before = undefined;
    } },
    { n: '1.3', who: 'Мастер', does: 'Выбирает, куда перенести балора', run: async s => {
      const { gm } = s.stand;
      await takePlaces(s, 'Поляна', heroes.map(({ name }) => [name] as const));
      for (const { name } of heroes) await rollInitiative(s, name);
      await beginFight(s);
      await turnTo(s, 'Балор');
      const card = viewOf(s).battle!.find(b => b.id === tokenOf(s, 'Балор').id)!.cards.find(c => c.aim.kind === 'point')!;
      await gm.page.locator(`[data-part=bench] [data-id="${card.id}"]`).first().click();
      await over(s, { x: 10, y: 5 });
      await marked(s, gm, 'место балору', 'jump', 9);
      const { x, y } = tokenOf(s, 'Лесь');
      await over(s, { x, y });
      await marked(s, gm, 'балору тесно', 'hazard', 9, 'Место занято');
      await gm.page.keyboard.press('Escape');
    } },
  ] });
