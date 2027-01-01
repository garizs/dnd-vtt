/** Проба стенда: что сработало само на смене хода. Руна будится в конце чужого хода, тролль лечится в начале своего.
 * ТВ и журнал мастера говорят, чьё это и как называется. */
import { testId } from '@vtt/shared/table/test-ids.ts';
import { curtain, makeCampaign, makeLocation, shot, until } from './hero-live.ts';
import { beginFight, bringHeroes, endTurn, rollInitiative, settle, takePlaces, tokenOf, turnTo, viewOf } from './battle-table.ts';
import { torvald } from './sim-heroes.ts';
import { play, type Sim } from './sim-steps.ts';

const heroes = [torvald(7)];
/** Последняя строка журнала с этим названием и чья она. */
const said = (title: string, who: string) => (_: unknown, s: Sim) => viewOf(s).log?.findLast(e => e.outcome?.results.length)?.outcome?.label === title
  && viewOf(s).log!.findLast(e => e.outcome?.results.length)!.actor === tokenOf(s, who).id;
const told = async (s: Sim, title: string) => {
  await endTurn(s);
  await settle(s);
  const { gm, tv } = s.stand, phone = s.phones.get('Торвальд')!;
  // Табличку телефон ставит только о бросках своего героя, здесь у него знак над фигурой: сверяем сказанное ему.
  await until(title + ' пришла на телефон', () => phone.ear.view?.outcome?.label === title, 4000).catch(e => s.wrong((e as Error).message));
  await shot(s.stand, phone, title);
  await until(title + ' на ТВ', async () => (await tv.page.getByTestId(testId('next-tv')).innerText()).includes(title), 9000).catch(e => s.wrong((e as Error).message));
  await shot(s.stand, tv, title);
  await shot(s.stand, gm, title);
};
await play({ name: 'Проба: смена хода', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба смены хода');
    await makeLocation(s.stand, { name: 'Поляна', cols: 12, rows: 8, entry: [{ x: 1, y: 2 }, { x: 3, y: 5 }], enemies: [['troll', { x: 6, y: 3 }]] }, true);
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
    await takePlaces(s, 'Поляна', [['Торвальд']]);
    await rollInitiative(s, 'Торвальд');
    await beginFight(s);
  },
  steps: [
    { n: '1.1', who: 'Тролль', does: 'Кончает ход, Торвальд будит Каменную руну', dice: [[20, 2]], run: async s => { await turnTo(s, 'Тролль'); await told(s, 'Каменная руна'); },
      gm: { 'руна подписана Торвальдом': said('Каменная руна', 'Торвальд') } },
    { n: '1.2', who: 'Торвальд', does: 'Кончает ход, тролль лечится сам', run: async s => { await turnTo(s, 'Торвальд'); await told(s, 'Регенерация'); },
      gm: { 'лечение подписано троллем': said('Регенерация', 'Тролль') } },
  ] });
