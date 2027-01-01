/** Кусок симуляции: таблица шагов по номерам сценария. Кто, что делает, какие грани выпадут и что должно быть у кого.
 *
 *   await play({ name: 'К2', from: 'К1', heroes: [torvald(4)], build: s => …, steps: [
 *     { n: '2.10', who: 'Рябой', does: 'Мультиатака по Лису', dice: [[20, [14, 9], 'Сабля']],
 *       run: s => deed(s, { use: 'Мультиатака' }), gm: { 'хиты Лиса меньше': v => … }, unseen: ['Медвежатник'] },
 *   ], save: 'К2' });
 *
 * Начало: файл прошлого куска из .work/sim, а нет его — та же расстановка через build, и об этом сказано.
 * После каждого шага стенд сам сверяет секреты, согласие экранов, обрезанные кнопки и ошибки консоли. Ошибка записана со
 * снимком, игра идёт дальше, список в конце. Кости заданы наперёд все, см. hero-live-dice.ts.
 *
 * Часть куска: слова после «--», номер или номера от и до: 2.10 или 2.10-2.12. Шаги до неё делает quick, у кого он есть.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { View } from '@vtt/shared/table/protocol.ts';
import { openFight, orderOf, say, sheet, viewOf, type Fight } from './battle-table.ts';
import { differences, live, openCampaign, saveCampaign, shot, simFile, stringsIn, until, returnHero, type Screen, type Stand } from './hero-live.ts';
import { seedDice, stepDice, thrownDice, type Given, type Thrown } from './hero-live-dice.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { everyone } from './prep-hand.ts';
import { chosenSteps, disagreements, hiddenHeard, lateTile, unlike } from './sim-checks.ts';
import { css } from './find.ts';
import { codeKey, measure } from './sim-trace.ts';

/** Чем бросают, что выпадет, у какого броска: «Сабля» или «Рябой: Сабля». */
export type Throw = readonly [d: number, face: number | readonly number[], title?: string];
type Look = Readonly<Record<string, (view: View, s: Sim) => unknown>>;
export interface Step {
  /** Номер из сценария. */ n: string; /** Мастер, герой или моб по имени на столе. */ who: string; does: string;
  dice?: readonly Throw[]; run?(s: Sim): Promise<unknown>;
  /** Короткий путь к тому же, когда играют только часть дальше этого шага. Грани шага заданы и ему. */ quick?(s: Sim): Promise<unknown>;
  /** Что должно быть у мастера, у этого игрока, у остальных телефонов и на ТВ. */ gm?: Look; own?: Look; others?: Look; tv?: Look;
  /** Слова, которых не должно быть ни на телефонах, ни на ТВ. */ unseen?: readonly string[];
}
export interface Piece {
  name: string; /** Чей файл открыть в начале. */ from?: string; heroes?: readonly LiveHero[];
  /** Герои придут к столу в самом куске: в файле их ещё нет. */ later?: true;
  /** Та же расстановка без файла. */ build?(s: Sim): Promise<unknown>; steps: readonly Step[]; /** Под каким именем сложить файл в конце. */ save?: string;
  /** Проба самого стенда, а не кусок симуляции. */ trial?: true;
  /** Интернета нет ни у стола, ни у экранов. Кто просился наружу, назван в ошибках. */ offline?: true;
}
/** Бой, идущий кусок и всё, что по дороге не сошлось. */
export interface Sim extends Fight { piece: Piece; /** Сказать об ошибке и играть дальше. */ wrong(text: string): void }

/** Первая строка и кого ждали: «не нажалось» без имени кнопки ничего не говорит. */
const problems = (error: unknown) => {
  const lines = (error as Error).message.replace(/\u001b\[\d+m/g, '').split('\n'), awaited = lines.find(line => /waiting for (?!element)/.test(line));
  return lines[0]! + (awaited ? ' ' + awaited.replace(/^[\s-]+/, '').slice(0, 220) : '');
};

// ── Состояние целиком ──

/** Последняя запись открытой кампании: в ней всё, что стол помнит, и скрытое тоже. */
function savedState({ base }: Stand): object {
  const main = join(base, 'table.sqlite'), read = <T>(file: string, ask: (db: DatabaseSync) => T) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try { return ask(db); } finally { db.close(); }
  };
  const id = read(main, db => db.prepare('SELECT id FROM games WHERE active=1').get()?.id);
  const own = readdirSync(base).find(file => file.endsWith('.sqlite') && file.includes(String(id)));
  return JSON.parse(String(read(own ? join(base, own) : main, db => db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!.snapshot)));
}
/** Запись стола и то, что показано на каждом экране. */
export const wholeState = (s: Sim) => ({ стол: savedState(s.stand), ...Object.fromEntries([s.stand.gm, s.stand.tv, ...s.phones.values()].map(({ name, ear }) => [name, structuredClone(ear.view)])) });
/** Сделать несколько дел, столько же раз отменить и сравнить всё до последнего поля. */
export async function thereAndBack(s: Sim, acts: readonly (() => Promise<unknown>)[], undo: (times: number) => Promise<string[]>) {
  const before = wholeState(s);
  for (const act of acts) await act();
  const changed = unlike(before, wholeState(s)), gone = await undo(acts.length);
  let left: string[] = [];
  // Экраны догоняют запись стола за доли секунды.
  await until('состояние вернулось', () => !(left = unlike(before, wholeState(s))).length, 4000).catch(() => {});
  say(s, `Сделано и отменено: ${gone.join(', ')}. Полей менялось ${changed.length}, не вернулось ${left.length}`);
  if (!changed.length) s.wrong('Дела перед отменой ничего не изменили');
  for (const one of left.slice(0, 40)) s.wrong('После отмен осталось: ' + one);
}

// ── После каждого шага ──

/** Кнопки, у которых не видно края или слова. */
async function cutButtons({ page }: Screen): Promise<string[]> {
  return page.locator('button:visible, [role=button]:visible, [role=tab]:visible').evaluateAll(list => list.flatMap(el => {
    const root = el.ownerDocument, win = root.defaultView!, box = el.getBoundingClientRect(), name = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    // Фигуры карты живут по её законам, под открытым окном кнопок не нажать.
    if (!box.width || !box.height || el.closest('[data-token], [data-part=cells], [inert]')) return [];
    const open = [...root.querySelectorAll('dialog[open]')].at(-1);
    if (open && !open.contains(el)) return [];
    // По каждой оси отдельно: до чего можно домотать, то не обрезано, а чего не видно совсем, того и не нажимают.
    const axis = (from: 'left' | 'top', to: 'right' | 'bottom', flow: 'overflowX' | 'overflowY', full: 'scrollWidth' | 'scrollHeight', shown: 'clientWidth' | 'clientHeight') => {
      let [low, high] = [0, from === 'left' ? win.innerWidth : win.innerHeight], fixed = false;
      for (let up = el as typeof el | null; up && up !== root.body; up = up.parentElement) {
        const style = win.getComputedStyle(up);
        fixed ||= style.position === 'fixed';
        if (up === el) continue;
        if (/auto|scroll/.test(style[flow]) && up[full] > up[shown] + 1) return 0;
        if (/hidden|clip/.test(style[flow])) { const r = up.getBoundingClientRect(); low = Math.max(low, r[from]); high = Math.min(high, r[to]); }
      }
      const page = root.scrollingElement!, lost = Math.max(low - box[from], box[to] - high);
      return !fixed && page[full] > page[shown] + 1 ? 0 : lost >= box[to] - box[from] ? Infinity : lost;
    };
    const bad: string[] = [], lost = Math.max(axis('left', 'right', 'overflowX', 'scrollWidth', 'clientWidth'), axis('top', 'bottom', 'overflowY', 'scrollHeight', 'clientHeight'));
    if (lost === Infinity) return [];
    if (lost > 2) bad.push(`кнопка обрезана на ${Math.round(lost)}`);
    for (const node of [el, ...el.querySelectorAll('*')]) {
      if (![...node.childNodes].some(child => child.nodeType === 3 && child.textContent!.trim())) continue;
      const style = win.getComputedStyle(node);
      if (style.textOverflow === 'ellipsis' || !Number(style.opacity) || style.visibility === 'hidden' || node.closest('[data-hint-box]')) continue;
      if (/hidden|clip/.test(style.overflowX) && node.clientWidth > 1 && node.scrollWidth > node.clientWidth + 2) bad.push('слово обрезано: ' + node.textContent!.trim().slice(0, 40));
    }
    return bad.map(text => `«${name}»: ${text}`);
  }));
}
/** Секреты, согласие экранов, обрезанные кнопки, ошибки консоли. Одно и то же дважды не повторяется. */
function watcher(s: Sim) {
  const { stand } = s, told = new Set<string>(); let heard = 0, errors = 0;
  const once = (text: string) => { if (!told.has(text)) { told.add(text); s.wrong(text); } };
  return async () => {
    const players = [stand.tv, ...s.phones.values()], every = [stand.gm, ...players], view = () => viewOf(s);
    for (const { name, watch } of stand.watched ?? []) for (const text of watch.problems) once(`Секрет, ${name}: ${text}`);
    for (const { name, page, ear } of players) if (ear.view) {
      const words = await page.locator('body').innerText().catch(() => '');
      for (const text of hiddenHeard(view(), ear.view, words)) once(`Секрет, ${name}: ${text}`);
    }
    let apart: string[] = [];
    const agree = () => !(apart = players.flatMap(({ name, ear }) => disagreements(view(), ear.view).map(text => `${name}: ${text}`))).length;
    await until('экраны согласны', agree, 4000).catch(() => { for (const text of apart) once('Экраны расходятся, ' + text); });
    for (const screen of every) for (const text of await cutButtons(screen).catch(() => [] as string[])) once(`Обрезано, ${screen.name}: ${text}`);
    for (const text of stand.errors.slice(errors)) once('Ошибка страницы, ' + text);
    for (const text of stand.noise.slice(heard)) if (!lateTile(text, every.find(({ name }) => text.startsWith(name + ': '))?.ear.view)) once('Ошибка консоли, ' + text);
    if (stand.offline) for (const text of stand.outside) once('Просится в интернет, ' + text);
    [errors, heard] = [stand.errors.length, stand.noise.length];
  };
}

// ── Игра по таблице ──

const given = (s: Sim, dice: readonly Throw[] = []): Given[] => dice.flatMap(([d, faces, on]) => {
  const at = on?.indexOf(': ') ?? -1, who = at > 0 ? everyone(viewOf(s)).find(({ name }) => name === on!.slice(0, at))?.id : undefined;
  if (at > 0 && !who) throw Error(`Грань к${d} задана тому, кого нет: «${on!.slice(0, at)}»`);
  return [faces].flat().map(face => ({ d, face, ...(on && { title: on.slice(at > 0 ? at + 2 : 0) }), ...(who && { who }) }));
});
const nameOf = (s: Sim, { title, who }: Thrown) => (who ? everyone(viewOf(s)).find(({ id }) => id === who)?.name ?? '?' : 'стол') + ': ' + title;
/** Хиты, очередь, ход и журнал: по ним сверяют два прогона одного куска. */
const trace = (s: Sim) => {
  const view = viewOf(s);
  return { ход: view.tokens.find(({ id }) => id === view.turn)?.name, круг: view.initiative?.round, очередь: orderOf(s),
    хиты: Object.fromEntries(view.tokens.map(({ name, x, y, health }) => [name, [x, y, health?.current, health?.max, health?.temp]])) };
};

export async function play(piece: Piece) {
  const chosen = chosenSteps(piece.steps.map(({ n }) => n), process.argv[2]), started = piece.steps.filter(({ n }) => chosen.has(n));
  await live(async stand => {
    let step = 'начало', list: string[] = [];
    const s: Sim = { ...openFight(stand), piece, wrong(text) { list.push(text); say(s, `!! ${step}: ${text}`); } }, result = new Map<string, string[]>();
    // Чего не вышло у рук боя, тоже ошибка этого шага.
    s.gaps = new Proxy(s.gaps, { get: (gaps, key) => key === 'push' ? (...texts: string[]) => { list.push(...texts); return gaps.push(...texts); } : Reflect.get(gaps, key) });
    const look = watcher(s), screens = () => [stand.gm, stand.tv, ...stand.phones], traces: Record<string, unknown> = {};
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      const before = list.length;
      try { await run(); } catch (error) { s.wrong(problems(error)); }
      if (list.length > before) for (const screen of screens()) await shot(stand, screen, 'ошибка ' + what).catch(() => {});
      // Окно, на котором шаг споткнулся, закрывают: иначе за ним упадёт всё остальное.
      // Сама «Подготовка» тоже такое окно: выкинуть из неё мастера — значит уронить все шаги до конца вечера.
      const { page } = stand.gm, open = page.locator(`dialog[open]:not(${css('prep-screen')})`);
      if (list.length > before) for (let n = 0; n < 3 && await open.count().catch(() => 0); n++) { await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(200).catch(() => {}); }
    };
    await stand.gm.page.setViewportSize({ width: 1366, height: 768 });
    seedDice(piece.name);
    stepDice('начало');
    await attempt('в начале', async () => {
      const file = piece.from && simFile(piece.from + '.zip');
      if (file && existsSync(file)) {
        await openCampaign(stand, file);
        for (const hero of piece.later ? [] : piece.heroes ?? []) s.phones.set(hero.name, await returnHero(stand, hero));
        say(s, `Кампания открыта из файла прошлого куска «${piece.from}», героев вернулось: ${s.phones.size}`);
      } else {
        if (piece.from) say(s, `Файла прошлого куска «${piece.from}» нет: стенд собирает ту же расстановку сам`);
        await piece.build?.(s);
      }
      await look();
    });
    result.set('начало', list);
    for (const one of piece.steps) {
      if (!chosen.has(one.n)) { if (one.quick && Number(one.n.split('.')[1]) < Number(started[0]!.n.split('.')[1])) await attempt('до ' + one.n, async () => { stepDice(one.n, given(s, one.dice)); await one.quick!(s); }); continue; }
      [step, list] = [one.n, []];
      const logged = new Set(viewOf(s).log?.map(({ id }) => id)), thrown = thrownDice().length;
      say(s, `■ ${one.n} ${one.who}: ${one.does}`);
      await attempt(one.n, async () => {
        stepDice(one.n, given(s, one.dice));
        await one.run?.(s);
        await expect(s, one);
        await look();
      });
      const rolls = thrownDice().slice(thrown);
      for (const roll of rolls) say(s, `   к${roll.d} ${roll.face}, ${nameOf(s, roll)}${roll.from === 'посев' ? '. Грань не задана, взята из посева' : ''}`);
      for (const { d, face, title } of stepDice(one.n + ' после')) s.wrong(`Заданная грань к${d} ${face}${title ? ` для «${title}»` : ''} никому не понадобилась. Броски шага: ${rolls.map(roll => `к${roll.d} ${nameOf(s, roll)}`).join('; ') || 'ни одного'}`);
      traces[one.n] = { ...trace(s), кости: rolls.map(roll => [nameOf(s, roll), roll.d, roll.face]),
        журнал: (viewOf(s).log ?? []).filter(({ id }) => !logged.has(id)).reverse().map(({ title, amount, on }) => [title, amount, on?.map(({ name }) => name)]) };
      result.set(one.n, list);
    }
    [step, list] = ['конец', []];
    await attempt('в конце', async () => {
      await sheet(s, 'конец куска');
      if (piece.save && started.length === piece.steps.length) say(s, 'Кампания сложена файлом: ' + await saveCampaign(stand, piece.save));
      // Упавший прогон ничего не доказывает и меркой для следующего не служит.
      if (![...result.values(), list].some(texts => texts.length)) compare(s, traces);
    });
    result.set('конец', list);
    const bad = [...result].filter(([, texts]) => texts.length);
    console.log('\nИтог по номерам\n' + piece.steps.map(({ n, who, does }) => `  ${!result.has(n) ? 'не играли' : result.get(n)!.length ? 'ОШИБКА   ' : 'сошлось  '} ${n.padEnd(5)} ${who}: ${does}`).join('\n'));
    console.log(bad.length ? 'Не сошлось:\n' + bad.flatMap(([n, texts]) => texts.map(text => ` • ${n}: ${text}`)).join('\n') : 'Сошлось всё, шагов ' + started.length);
    assert.equal(bad.length, 0, 'Есть несделанное');
  }, { audit: true, offline: piece.offline });
}
/** Столбцы таблицы: у мастера, у этого игрока, у остальных, на ТВ и чего не видно никому. */
async function expect(s: Sim, { who, gm, own, others, tv, unseen = [] }: Step) {
  const { stand } = s, mine = s.phones.get(who), rest = [...s.phones.values()].filter(phone => phone !== mine);
  const sees = async (screen: Screen, look: Look = {}) => {
    for (const [what, test] of Object.entries(look)) await until(what, () => test(screen.ear.view!, s), 5000).catch(() => s.wrong(`${screen.name}, должно быть: ${what}`));
  };
  await sees(stand.gm, gm);
  if (own) { if (mine) await sees(mine, own); else s.wrong(`Телефона у «${who}» нет, столбец игрока не проверен`); }
  for (const phone of rest) await sees(phone, others);
  await sees(stand.tv, tv);
  for (const { name, page, ear } of [stand.tv, ...s.phones.values()]) {
    const told = [...stringsIn(ear.view)], text = await page.locator('body').innerText();
    for (const word of unseen) {
      const where = told.find(([, value]) => value.includes(word)), line = text.split('\n').find(row => row.includes(word));
      if (where || line) s.wrong(`${name}: видно «${word}»: ${line ? 'на экране, ' + line.trim().slice(0, 80) : 'в данных стола,' + where![0] + ' = ' + where![1].slice(0, 80)}`);
    }
  }
}
/** Тот же кусок второй раз: хиты, очередь, кости и журнал те же до числа. */
function compare(s: Sim, now: Record<string, unknown>) {
  const scene = process.argv[1]!, started = s.piece.from && existsSync(simFile(s.piece.from + '.zip')) ? 'из файла' : 'сам';
  const { say: words, wrong } = measure(simFile(`${basename(scene, '.ts')}${process.argv[2] ? ' ' + process.argv[2] : ''}.след.json`), codeKey(scene, [basename(process.env.STAND_BUILD ?? ''), started]), now, differences);
  say(s, words);
  for (const one of wrong) s.wrong(one);
}
