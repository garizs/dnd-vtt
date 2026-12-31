/** Общий стол живых боёв. Для повторяемости заданы грани кубиков,
 * но вопрос, выбор и отказ проходят через настоящую плашку на телефоне. */
import assert from 'node:assert/strict';
import type { View } from '@vtt/shared/table/protocol.ts';
import { asGm, curtain, enterMap, joinByFile, makeCampaign, makeHero, makeLocation, openHome, openPhone,
  restart, shot, startFight, takeToGame, turnPhone, until, type Phone, type Place, type Screen, type Stand } from './hero-live.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { battle } from './hud.ts';
import type { Seat } from './seat.ts';

export const hero = (key: string, name: string, classId: string, subclassId: string, weapons: string[], more: object = {}): LiveHero => ({
  key, name, marks: [], text: JSON.stringify({
    v: 1, id: 'live-' + key, name, created: true, createdAt: 1_790_000_000_000, updatedAt: 1_790_000_000_000,
    raceId: 'human', backgroundId: 'acolyte', base: { str: 15, dex: 12, con: 14, int: 8, wis: 14, cha: 14 },
    classes: [{ classId, subclassId, level: 10, hpRolls: [] }], hp: { current: 50, temp: 0, maxOverride: null },
    inventory: weapons.map(baseId => ({ uid: baseId, baseId, magicId: null, custom: null, equipped: true, attuned: false, qty: 1 })),
    ...more,
  }),
});

/** Проверяем и промежуточные сообщения, в том числе после переподключения.
 * Удар врага можно объявлять суммой, его грани и прибавки остаются у мастера. */
export function watch({ page, name }: Screen) {
  let views = 0, events = 0;
  const leaks = new Set<string>();
  const forbid = (value: object | undefined, ...keys: string[]) => {
    if (value) for (const key of keys) if (key in value) leaks.add(key);
  };
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    const message = JSON.parse(payload.toString());
    if (message.type !== 'view') return;
    const view: View = message.view;
    views++;
    for (const q of view.prompts ?? []) {
      if (q.to !== view.self) leaks.add('чужой вопрос');
      forbid(q, 'dc', 'secret', 'words');
    }
    const foes = view.tokens.filter(t => t.kind === 'mob');
    for (const foe of foes) {
      forbid(foe, 'health', 'stats', 'effects', 'wards', 'slots', 'record', 'ac', 'dc');
      forbid(foe.enemy, 'ac', 'dc', 'bonus', 'health', 'attacks');
      if (foe.enemy?.hp?.mode === 'exact') leaks.add('хиты');
    }
    const event = view.outcome;
    if (!event) return;
    events++;
    const fromFoe = foes.some(t => t.id === event.actor);
    if (fromFoe && event.shared && event.shared.kind !== 'sum') leaks.add('общие кости врага');
    for (const row of event.results) {
      forbid(row, 'ac', 'dc', 'why', 'uses', 'absorbed', 'applied');
      if (foes.some(t => t.id === row.id)) {
        forbid(row, 'save');
        forbid(row.after, 'save');
      }
      if (fromFoe) {
        if (row.attack && row.attack.kind !== 'sum') leaks.add('бросок врага');
        forbid(row, 'damage', 'damageParts', 'check');
        forbid(row.after, 'dc', 'why', 'damage', 'absorbed', 'applied');
      }
    }
  }));
  return () => {
    assert(views && events, 'Не было сообщений боя на экране ' + name);
    assert.deepEqual([...leaks], [], 'Секреты на экране ' + name);
    console.log(name, 'проверено сообщений', views, 'с исходом', events);
  };
}

/** Прочие участники отказываются. Стол не должен требовать никаких дополнительных решений. */
export async function continueTo(line: Seat, card?: string) {
  for (let n = 0; n < 20; n++) {
    const q = line.view.prompts?.[0];
    if (!q) { assert(!card, 'Не предложили ' + card); return; }
    if (q.choices.some(c => c.id === card)) return;
    const pass = q.choices.find(c => c.pass);
    assert(pass, 'Неожиданный вопрос ' + q.label);
    await line.send({ type: 'answerPrompt', id: q.to, prompt: q.id, choice: pass.id });
  }
  assert.fail('Не завершилась цепочка ответов');
}

export async function table(stand: Stand, place: Place, party: LiveHero[]) {
  const { gm, tv, phones } = stand, checks = [watch(tv)];
  await gm.page.setViewportSize({ width: 1366, height: 768 });
  await tv.page.reload();
  await makeCampaign(stand, place.name);
  await makeLocation(stand, place, true);
  await curtain(stand, false);
  for (const owner of party) {
    const home = await openHome(stand, owner);
    await makeHero(home);
    const file = await takeToGame(stand, home);
    await home.page.context().close();
    const phone = await openPhone(stand, owner);
    checks.push(watch(phone));
    await joinByFile(stand, phone, file, owner.key);
  }
  await startFight(stand, place.name, phones.map(phone => [phone]));
  for (const phone of phones) await enterMap(phone);
  const view = () => gm.ear.view!;
  const token = (id: string) => view().tokens.find(t => t.id === id)!;
  const who = (phone: Phone) => phone.ear.view!.self!;
  const me = (phone: Phone) => token(who(phone));
  const line = <T>(run: (gm: Seat) => Promise<T>) => asGm(stand, run);
  const turn = (id: string) => line(async seat => {
    for (let n = 0; seat.view.turn !== id; n++) {
      assert(n < seat.view.tokens.length, 'Не наступил ход ' + id);
      await seat.send({ type: 'advance', id: seat.view.turn!, revision: seat.view.initiative!.revision });
    }
    await until('смена хода', () => view().turn === id);
  });
  const placeAt = (id: string, x: number, y: number) => line(async seat => {
    const from = seat.view.tokens.find(t => t.id === id)!;
    if (from.x !== x || from.y !== y) await seat.send({ type: 'move', id, turn: seat.view.turn, relocate: true, from: { x: from.x, y: from.y }, at: { x, y } });
  });
  const ask = (phone: Phone) => battle(phone.page).locator('[data-part=ask]');
  async function answer(phone: Phone, card: string, why: RegExp, yes: boolean, reboot = false) {
    const q = await until(card, () => phone.ear.view!.prompts?.find(q => q.choices.some(c => c.id === card)));
    assert.equal(q.to, who(phone));
    await until('у мастера тот же вопрос', () => view().prompts?.[0]?.id === q.id);
    assert(q.choices.some(c => c.pass));
    if (reboot) {
      await restart(stand);
      assert.deepEqual(phone.ear.view!.prompts?.[0], q, 'Пропал или изменился вопрос');
    }
    const panel = ask(phone), chosen = panel.locator('[data-answer="' + card + '"]');
    await panel.locator('[data-main]').waitFor();
    if (!await chosen.isVisible()) await panel.locator('[data-key="' + card + '"]').tap();
    await chosen.waitFor();
    const choice = q.choices.find(c => c.id === card)!;
    assert(choice.label && (await chosen.innerText()).includes(choice.label), 'Не назван ответ ' + choice.label);
    assert.match(await chosen.innerText(), why);
    for (const other of phones) if (other !== phone) await ask(other).waitFor({ state: 'hidden' });
    if (yes) {
      await shot(stand, phone, card);
      if (reboot) {
        for (const screen of [gm, tv]) await shot(stand, screen, card);
        await turnPhone(phone, false);
        await shot(stand, phone, card + ' стоя');
        await turnPhone(phone, true);
        await chosen.waitFor();
      }
    }
    await panel.locator(yes ? '[data-main]' : '[data-cancel]').tap();
    await until('ответ ' + card, () => !view().prompts?.some(p => p.id === q.id));
    return choice;
  }
  return { phones, view, token, who, me, line, turn, placeAt, answer, check: () => checks.forEach(verify => verify()) };
}
