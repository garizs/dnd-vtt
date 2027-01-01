/** Гость без листа: какую клетку выбрали для удара вслепую. */
import { gather, type Fight } from './battle-table.ts';
import { live, shot, until } from './hero-live.ts';
import { at, take, touch, turnTo, type Take } from './look-hand.ts';
await live(async stand => {
  const f: Fight = await gather(stand, { name: 'Поляна', cols: 14, rows: 9, heroes: [], guests: [['Гость', at(2, 5)]], enemies: [['ogre', at(9, 3)]] });
  const phone = f.phones.get('Гость')!, t = { f, phone, page: phone.page } as unknown as Take;
  await turnTo(t, phone.ear.view!.self!);
  // Без листа по клетке можно только коснуться вещи, которой нет на карте фигурой.
  const loose = phone.ear.view!.battle!.flatMap(b => b.cards).find(c => c.aim.loose || c.aim.strike);
  if (!loose) throw Error('По клетке бить нечем: ' + JSON.stringify(phone.ear.view!.battle!.flatMap(b => b.cards.map(c => [c.name, c.part, c.art, c.aim.kind]))));
  await take(t, loose.art!);
  await phone.page.locator(`[data-part=aim-way] [data-key="${loose.id}"]`).tap();
  for (const [cell, look, name] of [[at(3, 5), 'jump', 'гость рядом'], [at(6, 5), 'hazard', 'гость далеко']] as const) {
    await touch(t, cell);
    await until(name, async () => await phone.page.locator(`[data-look=${look}]`).count() > 0, 4000).catch(e => f.gaps.push((e as Error).message));
    await shot(stand, phone, name);
  }
  if (f.gaps.length) throw Error(f.gaps.join('; '));
}, { audit: false });
