/** Двое сразу, перезапуск посреди хода и отмена. Сама себя проверяет: node spikes/server/hero-live-together.ts */
import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gridOf } from './find.ts';
import { asGm, curtain, endTurn, enterMap, joinByFile, live, makeCampaign, makeHero, makeLocation, openHome, openPhone, restart, shot, startFight, takeToGame, tapCell, turnOf, until, type Phone } from './hero-live.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { act, actPage, battle, doIt, no, pick, yes } from './hud.ts';

// Стол — отдельный процесс: следующие грани он берёт из файла, дальше снова случай.
const rig = mkdtempSync(join(tmpdir(), 'vtt-dice-')), faces = join(rig, 'faces.json');
writeFileSync(faces, '[]');
writeFileSync(join(rig, 'rig.mjs'), `import crypto from 'node:crypto'; import { syncBuiltinESMExports } from 'node:module'; import { readFileSync, writeFileSync } from 'node:fs';
const real = crypto.randomInt; crypto.randomInt = (...args) => { const left = JSON.parse(readFileSync(${JSON.stringify(faces)}, 'utf8')); if (!left.length) return real(...args);
  const face = left.shift(); writeFileSync(${JSON.stringify(faces)}, JSON.stringify(left)); return face; }; syncBuiltinESMExports();`);
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import ${join(rig, 'rig.mjs')}`;
const dice = (...next: number[]) => writeFileSync(faces, JSON.stringify(next));

const known = (classId: string, ...ids: string[]) => ids.map(id => ({ id, classId, prepared: true }));
const hero = (key: string, name: string, more: object): LiveHero => ({ key, name, marks: [], text: JSON.stringify({ v: 1, id: 'live-' + key, name, created: true, createdAt: 1_790_000_000_000,
  updatedAt: 1_790_000_000_000, raceId: 'human', backgroundId: 'acolyte', hp: { current: 60, temp: 0, maxOverride: null }, ...more }) });
const party = [
  hero('lia', 'Лия', { base: { str: 9, dex: 13, con: 13, int: 17, wis: 17, cha: 10 }, classes: [{ classId: 'druid', subclassId: 'land', level: 7, hpRolls: [] }, { classId: 'wizard', subclassId: 'evocation', level: 7, hpRolls: [] }],
    spells: [...known('druid', 'call-lightning'), ...known('wizard', 'shield', 'counterspell', 'darkness')] }),
  hero('brand', 'Бранд', { base: { str: 16, dex: 10, con: 14, int: 13, wis: 12, cha: 17 }, classes: [{ classId: 'paladin', subclassId: 'devotion', level: 9, hpRolls: [] }, { classId: 'wizard', subclassId: 'abjuration', level: 7, hpRolls: [] }],
    inventory: [{ uid: 'sword', baseId: 'longsword', magicId: null, custom: null, qty: 1, equipped: true, attuned: false }], spells: known('wizard', 'shield', 'counterspell') }),
];

await live(async stand => {
  const { gm, tv } = stand;
  await makeCampaign(stand, 'Застава');
  await makeLocation(stand, { name: 'Застава', cols: 18, rows: 11, entry: [{ x: 2, y: 4 }, { x: 4, y: 6 }], enemies: [['veteran', { x: 9, y: 4 }], ['mage', { x: 13, y: 7 }]] }, true);
  await curtain(stand, false);
  const phones: Phone[] = [];
  for (const one of party) {
    const home = await openHome(stand, one);
    await makeHero(home);
    const file = await takeToGame(stand, home), phone = await openPhone(stand, one);
    await joinByFile(stand, phone, file, one.key);
    phones.push(phone);
  }
  const [lia, brand] = phones as [Phone, Phone];
  await startFight(stand, 'Застава', phones.map((phone): [Phone] => [phone]));
  for (const phone of phones) await enterMap(phone);

  const view = () => gm.ear.view!, tok = (name: string) => view().tokens.find(t => t.name === name)!, wait = (ms = 700) => gm.page.waitForTimeout(ms);
  const line = (command: (now: typeof gm.ear.view & {}) => object) => asGm(stand, seat => seat.send(command(seat.view as never) as never));
  const put = async (name: string, x: number, y: number) => {
    const { id, x: fromX, y: fromY } = tok(name);
    if (fromX !== x || fromY !== y) await line(({ turn }) => ({ type: 'move', id, turn, relocate: true, from: { x: fromX, y: fromY }, at: { x, y } }));
  };
  const health = (name: string, change: object) => line(() => ({ type: 'health', id: tok(name).id, revision: tok(name).healthRevision ?? 0, change }));
  const answer = (choice: string) => line(({ prompts, locationId }) => ({ type: 'answerPrompt', id: prompts![0]!.to, prompt: prompts![0]!.id, choice, context: locationId! }));
  const pass = async () => { for (let n = 0; n < 6 && view().prompts?.length; n++) { await answer(view().prompts![0]!.choices!.some(c => c.id === 'roll') ? 'roll' : 'pass'); await wait(400); } };
  const undo = async () => { const last = view().log!.findLast(e => e.cause !== 'undo' && e.cause !== 'advance' && !e.undone && !e.locked)!; await line(() => ({ type: 'undo', id: last.id })); await wait(); };
  const asked = () => (view().prompts ?? []).map(q => view().tokens.find(t => t.id === q.to)?.name + ' · ' + q.label);
  const slot = (name: string, level: number) => tok(name).slots!.levels[level - 1]!.current, spent = (name: string) => tok(name).actions;
  /** Всё, что решает ход: кто где, хиты, ячейки, потраченное, действия эффектов, места и вопросы. */
  const all = () => JSON.stringify([view().turn, view().initiative?.round, view().tokens.map(t => [t.name, t.x, t.y, t.health, t.slots?.levels.map(s => s.current), t.actions?.action, t.actions?.bonus, t.actions?.reaction, t.effects?.map(e => e.name)]),
    view().field?.map(f => [f.name, f.cells.length]), asked()]);
  /** Стол убит посреди хода, телефон перезагружен: всё то же, ничего не списано дважды. */
  const kill = async (what: string) => { const before = all(); await restart(stand, 'SIGKILL'); await lia.page.reload(); await enterMap(lia); assert.equal(all(), before, what); };
  const press = async (id: string, x: number, y: number) => {
    const screen = gm.page.getByTestId(testId('next-gm')), box = async () => (await screen.getByTestId(testId('next-field')).locator('> div').first().boundingBox())!;
    await screen.locator('[data-id="' + id + '"]').first().click();
    const { x: left, y: top, width, height } = await box(), { cols, rows } = gridOf(view());
    await gm.page.mouse.click(left + (x + .5) * width / cols, top + (y + .5) * height / rows);
  };
  const turn = async (hero: LiveHero) => { await turnOf(stand, hero); await pass(); };
  const step = (name: string) => console.log('■ ' + name);
  await health('Ветеран', { kind: 'set', current: 200, max: 200, temp: 0 });
  await health('Маг', { kind: 'set', current: 200, max: 200, temp: 0 });
  const mageTurn = async () => { for (let n = 0; n < 8 && view().turn !== tok('Маг').id; n++) { await endTurn(stand); await wait(200); if (view().turn !== tok('Маг').id) await pass(); } };

  step('Контрзаклинание: спрашивают по одному, перезапуск при открытом вопросе, игрок и мастер отвечают разом');
  await put('Лия', 8, 6); await put('Бранд', 8, 8);
  await mageTurn();
  await press('fireball', 8, 7);
  await until('вопрос первому', () => asked().length === 1);
  const first = asked()[0]!.split(' ')[0]!, circle = slot(first, 3);
  await kill('вопрос о реакции пережил перезапуск');
  const phone = phones.find(p => p.owner.name === first)!;
  await battle(phone.page).locator('[data-part=ask] [data-main]').waitFor();
  await shot(stand, phone, 'вопрос после перезапуска');
  await Promise.allSettled([battle(phone.page).locator('[data-part=ask] [data-main]').tap(), answer('pass')]);
  await until('ответ принят', () => !asked().some(q => q.startsWith(first)));
  await wait();
  assert.equal(!!spent(first)?.reaction, slot(first, 3) < circle, 'Реакция и ячейка идут вместе');
  assert(circle - slot(first, 3) <= 1, 'Ячейка списана дважды');
  await pass();

  step('О заклинании своего союзника не спрашивают. Тьма: перезапуск, затем отмена');
  await turn(party[0]!);
  const second = slot('Лия', 2);
  await pick(lia.page, '2', 'Тьма');
  await tapCell(lia, { x: 10, y: 4 });
  await doIt(lia.page);
  await until('тьма на поле', () => !!view().field?.length || !!asked().length);
  assert(!asked().some(q => q.startsWith('Бранд')), 'Бранда спросили о заклинании Лии');
  await pass();
  await until('тьма на поле', () => !!view().field?.length);
  assert(tv.ear.view!.field![0]!.dark, 'Тьма чёрная');
  await shot(stand, tv, 'тьма');
  await kill('концентрация с областью пережила перезапуск');
  await undo();
  assert.deepEqual([view().field?.length ?? 0, slot('Лия', 2), !!spent('Лия')?.action, tok('Лия').effects?.length ?? 0], [0, second, false, 0], 'Отмена вернула всё');

  step('Второй удар тучи не тратит ячейку');
  await pick(lia.page, '3', 'Призыв молнии');
  await doIt(lia.page);
  await until('туча', () => !!view().field?.length || !!asked().length);
  await pass(); await wait();
  const third = slot('Лия', 3);
  await endTurn(stand); await pass();
  await turn(party[0]!);
  await actPage(lia.page, '3');
  await act(lia.page, 'Призыв молнии: удар').waitFor();
  await pick(lia.page, '3', 'Призыв молнии: удар');
  await shot(stand, lia, 'второй удар');
  await doIt(lia.page); await wait(); await pass();
  assert.deepEqual([slot('Лия', 3), !!spent('Лия')?.action], [third, true]);

  step('Маг погиб, пока Лия решала: вопроса нет, реакция цела');
  await mageTurn();
  await press('fireball', 8, 7);
  await until('вопрос', () => asked().length === 1);
  const to = asked()[0]!.split(' ')[0]!, whole = slot(to, 3);
  await health('Маг', { kind: 'damage', amount: 999 });
  await until('вопрос снят', () => !asked().length);
  assert.deepEqual([slot(to, 3), !!spent(to)?.reaction], [whole, false]);

  step('Цель увели в миг удара: действие цело');
  await turn(party[1]!);
  await put('Ветеран', 9, 8);
  await pick(brand.page, 'atk', 'Длинный меч');
  await tapCell(brand, { x: 9, y: 8 });
  dice(15, 5);
  await put('Ветеран', 14, 2);
  await battle(brand.page).filter({ hasText: 'Дальше 5 фт' }).waitFor();
  assert(!await yes(brand.page).isEnabled());
  assert(!spent('Бранд')?.action);
  await no(brand.page).tap();
  dice();
  console.log('Всё сошлось: ' + stand.folder);
});
