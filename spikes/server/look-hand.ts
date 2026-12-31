/** Руки для съёмки телефона в бою по состояниям: открыть карточку, коснуться клетки, отдать ход, поставить фигуру и эффект.
 * Каждая сцена снимает одно дело: node run/fight.mjs N <сцена> "зачем" -- стало [844|740|568]
 *   relief  опасный путь, уступ, подъём, падение, цель за укрытием      flurry  удар, «Шквал» и отказ от второй атаки
 *   ready   «Подготовка» и её исполнение в чужой ход                    pets    призванные звери, свой ход зверя
 *   twice   «Духовное оружие», наложенное второй раз, делёж лечения     foe     удар врага по герою, концентрация
 * Снимки в .work/look/телефон-<сцена>, смотреть через look.ts */
import type { Page } from 'playwright';
import type { Cell, Command, Token, View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { monsterDetails } from '../../packages/server/src/srd/catalog.ts';
import { gridOf } from './find.ts';
import { say, settle, viewOf, type Fight } from './battle-table.ts';
import { asGm, tapCell, until, type Phone } from './hero-live.ts';
import { battle } from './hud.ts';
import { heroBadge } from './sheet-page.ts';
import { album, phoneSizes, type Album, type Size } from './look.ts';

export const at = (x: number, y: number): Cell => ({ x, y });
/** Состояние снимается само по себе: одно не вышло, остальные идут дальше. */
export type Take = { f: Fight; phone: Phone; page: Page; look: Album; size: Size };
export async function state(t: Take, name: string, run: () => Promise<unknown>) {
  try { await run(); await t.look.snap(t.page, name); }
  catch (error) { say(t.f, `!! ${name} · ${t.size[0]}: ${(error as Error).message.split('\n')[0]!.slice(0, 200)}`); await t.look.snap(t.page, 'не вышло, ' + name).catch(() => {}); }
}
export const mine = (t: Take): Token => t.phone.ear.view!.tokens.find(one => one.id === t.phone.ear.view!.self)!;
export const gm = (t: Take, run: (send: (cmd: Command) => Promise<unknown>, view: () => View) => Promise<unknown>) => asGm(t.f.stand, async line => { await run(cmd => line.send(cmd), () => line.view); });
export const tile = (t: Take, use: string, level?: number) => t.phone.ear.view!.battle?.find(b => b.id === mine(t).id)?.cards.find(c => (c.art === use || c.weapon === use || c.name?.startsWith(use)) && (level === undefined || c.level === level));

/** Открывает страницу, где лежит карточка, и касается её. */
export async function take(t: Take, use: string, level?: number) {
  const card = tile(t, use, level);
  if (!card) throw Error('Нет карточки ' + use + '. Есть: ' + [...new Set(t.phone.ear.view!.battle?.flatMap(b => b.cards.map(c => c.name)).reverse())].join(', '));
  const field = battle(t.page), one = field.locator(`[data-key="${card.id}"]`).first(), pages = field.getByRole('navigation').locator('[data-key]'), more = field.locator('[data-more]');
  const leaf = async () => { for (let i = 0; !await one.isVisible() && await more.isVisible() && i < 4; i++) { await more.tap(); await t.page.waitForTimeout(120); } };
  await leaf();
  for (let i = 0; !await one.isVisible() && i < await pages.count(); i++) { await pages.nth(i).tap(); await t.page.waitForTimeout(120); await leaf(); }
  await one.tap();
}
export const yes = (t: Take) => battle(t.page).locator('[data-main][data-yes]').tap();
export const cancel = async (t: Take) => { const no = battle(t.page).locator('[data-cancel]').first(); if (await no.isVisible()) await no.tap(); await t.page.waitForTimeout(150); };
export const pageOf = (t: Take, key: string) => battle(t.page).getByRole('navigation').locator(`[data-key="${key}"]`).tap();
export const home = async (t: Take) => { await battle(t.page).locator('[data-part=home]').tap(); await t.page.waitForTimeout(650); };
/** Палец в клетку. Лежит под панелью — так и сказать: это и есть то, что ищут. */
export async function touch(t: Take, cell: Cell) {
  const { page, phone } = t, world = page.getByTestId(testId('next-field')).locator('> div').first(), { cols, rows } = gridOf(phone.ear.view!), box = (await world.boundingBox())!;
  const x = box.x + (cell.x + .5) * box.width / cols, y = box.y + (cell.y + .5) * box.height / rows;
  if (!await page.getByTestId(testId('next-field')).evaluate((el, p) => el.contains(el.ownerDocument.elementFromPoint(p.x, p.y)), { x, y })) {
    // Так сделает и человек: чью фигуру закрыло, того берут за портрет в очереди.
    const who = phone.ear.view!.tokens.find(one => one.x <= cell.x && one.y <= cell.y && one.x + 2 > cell.x && one.y + 2 > cell.y && !one.away);
    if (!who) throw Error(`Клетка ${cell.x}:${cell.y} под панелью`);
    say(t.f, `клетка ${cell.x}:${cell.y} под панелью, взят портрет: ${who.name}`);
    await battle(page).locator(`[data-part=queue] [data-id="${who.id}"] button`).first().tap({ timeout: 2500 });
    await page.waitForTimeout(500);
    return;
  }
  await tapCell(phone, cell);
  await page.waitForTimeout(160);
}
/** Ход у того, кого зовут так. За всех остальных ходит строка мастера, вопросы закрывает она же. */
export async function turnTo(t: Take, id: string) {
  for (let n = 0; n < 40 && viewOf(t.f).turn !== id; n++) {
    if (viewOf(t.f).prompts?.length) await settle(t.f);
    await gm(t, async (send, view) => { await send({ type: 'advance', id: view().turn!, revision: view().initiative!.revision }); });
    await until('ход перешёл', () => t.phone.ear.view!.turn === viewOf(t.f).turn);
  }
  if (viewOf(t.f).turn === mine(t).id) await until('карточки героя', () => t.phone.ear.view!.battle?.some(b => b.id === id && b.cards.length)).catch(() => {});
}
/** Полный круг: действие, движение и реакция снова на месте. */
export async function refresh(t: Take, id = mine(t).id) {
  const was = viewOf(t.f).initiative!.revision;
  await gm(t, async (send, view) => { await send({ type: 'advance', id: view().turn!, revision: view().initiative!.revision }); });
  await until('ход перешёл', () => viewOf(t.f).initiative!.revision !== was);
  await turnTo(t, id);
  await t.page.waitForTimeout(200);
}
export const put = (t: Take, id: string, to: Cell) => gm(t, async (send, view) => {
  const { x, y } = view().tokens.find(one => one.id === id)!;
  if (x !== to.x || y !== to.y) await send({ type: 'move', id, turn: view().turn ?? null, from: at(x, y), at: to, relocate: true, override: true } as Command);
});
export const add = (t: Take, kind: string, to: Cell, hidden = false) => gm(t, async send => { await send({ ...monsterDetails(kind)!.mob, type: 'add', at: to, hidden } as Command); });
export const lay = async (t: Take, ids: string[], ...what: object[]) => { for (const one of what) await asGm(t.f.stand, async line => { const r = await line.try({ type: 'effect', change: { kind: 'add', targets: ids, what: one } } as Command); if (r.type === 'reject') say(t.f, 'эффект не лёг: ' + JSON.stringify(one) + ' ' + r.reason); }); };
// Одно держит другое: конец «Ускорения» сам снимает и его следы.
export const clean = (t: Take, id: string) => asGm(t.f.stand, async line => { for (let n = 0; n < 2; n++) for (const { uid } of line.view.tokens.find(one => one.id === id)?.effects ?? []) await line.try({ type: 'effect', change: { kind: 'end', uids: [uid] } } as Command); });
export const heal = (t: Take, id: string, to: number) => gm(t, async (send, view) => {
  const { health, healthRevision: revision = 0 } = view().tokens.find(one => one.id === id)!, by = to - health!.current;
  if (by) await send({ type: 'health', id, revision, change: by > 0 ? { kind: 'heal', amount: by } : { kind: 'damage', amount: -by } } as Command);
});
export const close = async (t: Take) => { await t.page.keyboard.press('Escape'); await t.page.waitForTimeout(250); };
export const button = (t: Take, name: string | RegExp) => battle(t.page).getByRole('button', { name }).first();

/** Мастер просит проверку, она и ждёт на телефоне. */
export const check = async (t: Take) => {
  await gm(t, async send => { await send({ type: 'askCheck', ids: [mine(t).id], skill: 'perception', dc: null, secret: false } as Command); });
  await until('вопрос на телефоне', () => t.phone.ear.view!.prompts?.length);
};
export const other = async (t: Take) => { await heroBadge(battle(t.page)).first().tap(); await t.page.getByRole('dialog').getByRole('button', { name: /руку$/ }).tap(); await close(t); };

/** Одно дело на всех размерах: первый герой поля, снимки в папке сцены. */
export async function shoot(f: Fight, scene: string, run: (t: Take) => Promise<unknown>) {
  const [label = 'стало', width] = process.argv.slice(2), phone = [...f.phones.values()][0]!, look = album('телефон-' + scene, label);
  look.fresh();
  for (const size of phoneSizes.filter(([w]) => !width || String(w) === width)) {
    const t: Take = { f, phone, page: phone.page, look, size };
    await look.at(phone.page, size);
    await turnTo(t, mine(t).id);
    await run(t);
  }
  say(f, 'Снимки: ' + look.folder);
}
/** Первая кнопка вопроса или плашки, как нажал бы большой палец. */
export const main = async (t: Take, wait = 900) => { await battle(t.page).locator('[data-main]').first().tap({ timeout: 3000 }); await t.page.waitForTimeout(wait); };
export const asked = (t: Take) => until('вопрос на телефоне', () => t.phone.ear.view!.prompts?.length, 6000);
/** Мастер бьёт рукой моба: карточка и цель те же, что отдал бы его экран. */
export const strike = (t: Take, from: string, to: string) => gm(t, async (send, view) => {
  const turn = view().battle?.find(one => one.id === from), card = turn?.cards.find(c => !c.reason && c.weapon && c.aim.targets?.includes(to)) ?? turn?.cards.find(c => !c.reason && c.category === 'creature' && c.aim.targets?.includes(to));
  if (!turn || !card) throw Error('Мобу нечем бить: ' + JSON.stringify(turn?.cards.map(c => [c.name, c.category, c.reason])));
  await send({ type: 'battle', id: from, revision: turn.revision, initiativeRevision: turn.initiativeRevision, card: card.id, pick: { targets: [to] } } as Command);
});
/** Каким способом герой двигается: ходьба, лазание, полёт. */
export const travel = (t: Take, mode: string) => gm(t, async (send, view) => {
  const { id, actions } = view().tokens.find(one => one.id === mine(t).id)!;
  await send({ type: 'action', id, revision: actions?.revision ?? 0, initiativeRevision: view().initiative!.revision, change: { kind: 'mode', mode } } as Command);
});
