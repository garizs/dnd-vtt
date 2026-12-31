/** Повышение уровня на телефоне: обычное окно листа, пройденное пальцем. Им пользуются hero-live-level.ts и sim-camp.ts. */
import { strict as assert } from 'node:assert';
import type { Locator, Page } from 'playwright';
import type { Phone, Stand } from './hero-live.ts';
import { levelStep } from './sheet-page.ts';

/** The round button of a spell not taken yet. */
export const adds = '[data-mechanic=row-choice][aria-pressed=false]:not([aria-disabled=true])';
/** The usual window of the sheet. */
export const raising = (page: Page) => page.getByRole('dialog').filter({ has: levelStep(page) });
export const levelOf = ({ gm: { ear: { view } } }: Stand, name: string) => view!.heroDesk![view!.tokens.find(token => token.name === name)!.id]!;

/** newClass: a second class. feat: a feat instead of the abilities. asi: the abilities to raise by one in the words of the screen, the same one twice for two: ['МДР', 'МДР']. */
export type Wants = { newClass?: boolean; feat?: string; asi?: readonly string[] };
/** From where it stands to the last page: the first of everything that has to be chosen. stop: the step to stay at. seen: every step as it opens. */
export async function chooseLevel({ page, ear }: Phone, { stop, seen, newClass, feat, asi = [] }: Wants & { stop?: string; seen?(step: string): Promise<unknown> } = {}) {
  const card = page.getByRole('dialog').last(), body = levelStep(page);
  const on = () => card.getByRole('button', { name: /^(?:Далее|К итогам|Повысить уровень)$/ });
  await on().waitFor();
  for (let i = 0; i < 12; i++) {
    const step = await body.count() ? await body.getAttribute('data-step') : 'spells';
    if (step === 'level' && newClass) {
      const classes = card.getByRole('combobox', { name: 'Повысить уровень класса', exact: true });
      await classes.selectOption((await classes.locator('optgroup option:enabled').first().getAttribute('value'))!);
    }
    if (step === 'asi' && feat) await takeFeat(card, feat);
    if (step === 'asi') for (const ability of asi) await card.getByRole('button', { name: new RegExp('^' + ability) }).tap();
    await seen?.(step!);
    if (step === stop) return;
    // The books have more of them than one screen: the first that is allowed.
    let tried = 0;
    while (!await on().isEnabled()) {
      const sub = card.getByRole('combobox', { name: 'Подкласс', exact: true });
      if (await sub.count() && !await sub.inputValue()) { await sub.selectOption({ index: 1 }); continue; }
      if (step === 'spells') { await card.locator(adds).first().tap(); continue; }
      // One after another: a radio button would let itself be chosen over and over.
      const line = card.locator('input:is([type=radio],[type=checkbox]):enabled:not(:checked), button[aria-pressed=false]:enabled').nth(tried++);
      assert(await line.count(), 'Шаг ' + step + ': выбирать нечего, а дальше нельзя. ' + await card.innerText());
      await line.tap();
    }
    if (step === 'spells') await seen?.('spells, выбрано');
    // Второе касание в то же место за четверть секунды окно считает случайным, см. Sheet.tsx.
    await page.waitForTimeout(300);
    await on().tap();
    if (step === 'review') return void await raising(page).waitFor({ state: 'detached' }).catch(async () => {
      const words = await page.locator('dialog[open], [role=dialog]').locator('[role=status], [role=alert], footer button').allInnerTexts();
      throw Error(`Повышение не закончилось: ${words.filter(Boolean).join(' · ')}. Телефон послал ${JSON.stringify(ear.sent).slice(0, 160)}, стол ответил ${JSON.stringify(ear.said).slice(0, 160)}`);
    });
  }
  throw Error('Повышение не дошло до конца');
}
/** A feat of a book the table does not have: the hero has brought it in his file. */
async function takeFeat(card: Locator, feat: string) {
  await card.getByRole('button', { name: 'Черта', exact: true }).or(card.getByRole('radio', { name: 'Черта', exact: true })).first().tap();
  await card.getByRole('combobox', { name: 'Выберите черту', exact: true }).selectOption(feat);
}
