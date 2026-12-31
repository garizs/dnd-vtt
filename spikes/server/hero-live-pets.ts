/** Телефон в бою: «Призыв животных», звери на поле и ход зверя. Запуск: look-hand.ts. */
import { gather, heroOf, say, settle } from './battle-table.ts';
import { live, until } from './hero-live.ts';
import { at, cancel, clean, close, home, main, mine, refresh, shoot, state, take, touch, turnTo, yes } from './look-hand.ts';

const priest = heroOf('look-priest', 'Ольха', [['cleric', 'life', 6], ['druid', 'land', 5]], { base: { str: 10, dex: 12, con: 14, int: 8, wis: 15, cha: 10 }, asi: { wis: 2 }, items: ['mace', 'shield', 'chain-shirt'],
  spells: ['sacred-flame', 'healing-word', 'bless', 'spiritual-weapon', 'mass-healing-word', 'conjure-animals', 'produce-flame'] });

await live(async stand => {
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: [[priest, at(3, 4)]], enemies: [['ogre', at(8, 4)]] });
  await shoot(f, 'pets', async t => {
    const me = mine(t).id, pets = () => t.phone.ear.view!.tokens.filter(one => one.master?.id === me);
    await home(t);
    await state(t, '01 прицел', async () => { await take(t, 'conjure-animals'); await touch(t, at(5, 3)); });
    await state(t, '02 первый вопрос', async () => { await yes(t); await t.page.waitForTimeout(900); });
    for (let n = 3; n < 8 && t.phone.ear.view!.prompts?.length; n++) await state(t, `0${n} ответ`, () => main(t));
    await settle(f);
    await until('звери на поле', () => pets().length).catch(() => say(f, '!! зверей нет'));
    await state(t, '10 звери на поле', () => home(t));
    const [pet] = pets();
    if (pet) {
      await state(t, '11 коснулся зверя', () => touch(t, at(pet.x, pet.y)));
      await close(t);
      await state(t, '12 приказ', async () => { await take(t, 'Призванные звери'); });
      await yes(t);
      await settle(f);
      await state(t, '13 ход зверя', async () => { await turnTo(t, pet.id); await t.page.waitForTimeout(500); });
      await state(t, '14 куда идти зверю', () => touch(t, at(pet.x, pet.y + 2)));
      await cancel(t);
    }
    await clean(t, me);
    await refresh(t);
  });
}, { audit: false });
