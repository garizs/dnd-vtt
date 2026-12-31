/**
 * «Наложить» мастера на живом стенде: гость без листа держит «Удержание личности» и «Благословение», мастер записывает это
 * рукой. Снимки экрана мастера на ноутбуке, большом экране и планшете.
 *
 *   node spikes/server/lay-live.ts стало      две минуты, снимки в .work/look/наложить/<метка>
 *   node spikes/server/lay-live.ts было       на столе без окна: только панели правок
 */
import { strict as assert } from 'node:assert';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { curtain, live, makeCampaign, makeLocation, openGuest, startFight, until } from './hero-live.ts';
import { album, type Size } from './look.ts';
import { chooseFigure } from './master.ts';

const at = (x: number, y: number): Cell => ({ x, y }), label = process.argv[2] ?? 'стало', look = album('наложить', label);
const sizes: Size[] = [[1366, 768], [1600, 900], [1180, 820]], guest = 'Ивар', ogre = 'Медвежатник';

await live(async stand => {
  const { page, ear } = stand.gm, part = (name: string) => page.locator(`[data-part=${name}]`), item = (id: string) => part('lay-what').locator(`[data-id="${id}"]`);
  look.fresh();
  await makeCampaign(stand, 'Медный берег');
  await makeLocation(stand, { name: 'Засада', cols: 16, rows: 10, entry: [at(1, 3), at(4, 6)], enemies: [['bugbear', at(8, 4)]] }, true);
  await curtain(stand, false);
  const phone = await openGuest(stand, guest);
  const every = async (state: string) => { for (const size of sizes) { await look.at(page, size); await look.snap(page, state); } await look.at(page, sizes[0]!); };
  const effects = (name: string) => ear.view!.tokens.find(t => t.name === name)?.effects?.map(e => e.name) ?? [];

  await look.at(page, sizes[0]!);
  await chooseFigure(stand, guest);
  await every('правки героя без боя');
  await page.keyboard.press('Escape');
  await startFight(stand, 'Засада', [[phone]]);
  await chooseFigure(stand, guest);
  await every('правки героя в бою');
  await page.keyboard.press('Escape');
  await chooseFigure(stand, ogre);
  await every('правки моба в бою');
  if (label === 'было') return;

  await part('lay').click();
  await item('hold-person').waitFor();
  await every('окно пустое');
  assert(await part('lay-send').isDisabled(), 'без выбора накладывать нечего');
  await part('lay-what').locator('input').fill('удерж');
  await item('hold-person').click();
  await part('lay-source').selectOption({ label: guest });
  await part('lay-dc').fill('13');
  await every('удержание личности');
  await part('lay-send').click();
  await part('lay-window').waitFor({ state: 'detached' });
  await until('медвежатник обездвижен', () => effects(ogre).includes('Удержание личности'));
  await every('после удержания');

  await part('lay').click();
  await item('poisoned').click();
  await part('lay-saving').click();
  await every('состояние со спасброском без сложности');
  await item('exhaustion').click();
  await every('истощение');
  await item('hex').click();
  await every('сглаз с выбором и ячейкой');
  await part('lay-what').locator('input').fill('такого нет');
  await every('ничего не нашлось');
  await part('lay-what').locator('input').fill('');
  await item('bless').click();
  await part('lay-targets').getByRole('button', { name: new RegExp('^' + guest) }).click();
  await part('lay-targets').getByRole('button', { name: new RegExp('^' + ogre) }).click();
  await part('lay-source').selectOption({ label: guest });
  await part('lay-hidden').click();
  await every('благословение гостю');
  await part('lay-send').click();
  await part('lay-window').waitFor({ state: 'detached' });
  await until('благословение легло, прежняя концентрация кончилась', () => effects(guest).includes('Благословение') && !effects(ogre).includes('Удержание личности'));
}, { audit: true });
