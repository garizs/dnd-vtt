/**
 * A table with an ambush ready to begin: the real server, the built table and the built sheet, a base of its own.
 *
 *   node spikes/server/first-fight.ts           the players come with the three files of heroes, the GM starts the scene
 *   node spikes/server/first-fight.ts --party   the group is seated in the camp, the fight has not begun
 *   node spikes/server/first-fight.ts --fight   the group is seated and has fought two rounds
 *   node spikes/server/first-fight.ts --honest  the same ambush with lava, gas, smoke, hidden spikes and a door; the fight has just begun
 *   --honest --turn 2                           the first round is over: a spiritual weapon, an aura and a web are on the field
 *   --honest --party                            the group waits in the camp, the GM starts the fight
 *   --lan                                       telephones of this network can come too
 *   --sheet <folder>                            the checkout of dnd-sheet, by default the neighbour of this one
 *
 * Build the table first: pnpm --filter @vtt/web build. Ctrl+C stops it and removes everything it has made.
 */
import { randomInt } from 'node:crypto';
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from '@vtt/server/app.ts';
import { lanAddresses } from '@vtt/server/lan.ts';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { fallen, statesOf } from '@vtt/shared/table/effects.ts';
import { hostile } from '@vtt/shared/table/footprint.ts';
import { planMove } from '@vtt/shared/table/movement.ts';
import { colors, coord, type BattleCard, type BattlePick, type Cell, type Token } from '@vtt/shared/table/protocol.ts';
import type { DiceMode, PlaceChange } from '@vtt/shared/table/field.ts';
import { distanceToTarget } from '@vtt/shared/table/spell-distance.ts';
import { args, DATA, ensureDir } from './paths.ts';
import { Seat } from './seat.ts';
import { sheetHeroes, type Prepared, type StandHero } from './sheet-heroes.ts';

const options = args(), web = resolve(import.meta.dirname, '../../packages/web/dist');
for (const page of ['table.html', 'sheet/index.html']) if (!existsSync(resolve(web, page))) {
  console.error('Стол ещё не собран. Выполните pnpm --filter @vtt/web build');
  process.exit(1);
}

const at = (x: number, y: number): Cell => ({ x, y });
const honest = !!options.honest;
if (options.turn !== undefined && (!honest || options.turn !== '2' || options.party || options.fight)) {
  console.error('Ключ --turn 2 работает только вместе с --honest');
  process.exit(1);
}

/** Who throws the dice of this hero, and what the sheet has prepared for the places on the field. */
const dice: Readonly<Record<string, DiceMode>> = { mira: 'self', lev: 'hand', nor: 'table' };
const prepared: Prepared = { mira: { classId: 'wizard', ids: ['web', 'fog-cloud', 'thunderwave'] }, nor: { classId: 'cleric', ids: ['spiritual-weapon', 'spirit-guardians'] } };
/** Lava across the bridge with a cell to go around it, gas on the way there, smoke by the far wall, spikes nobody knows about. */
const places: readonly Extract<PlaceChange, { kind: 'put' }>[] = [
  { kind: 'put', what: { preset: 'lava' }, cells: [at(7, 3), at(7, 4)] },
  { kind: 'put', what: { preset: 'gas' }, dc: 13, cells: [at(4, 7), at(5, 7), at(4, 8), at(5, 8)] },
  { kind: 'put', what: { preset: 'smoke' }, cells: [at(14, 7), at(15, 7), at(14, 8), at(15, 8)] },
  // «Шипы», PHB RU p. 288: nothing of the kind is among the ready places of the GM, it is a spell.
  { kind: 'put', secret: true, cells: [at(5, 1), at(6, 1), at(5, 2), at(6, 2)],
    what: { custom: { name: 'Шипы', art: 'damage:piercing', damage: { dice: '2к4', type: 'piercing' }, difficult: true, height: 0 } } },
];

/** The camp where everybody waits and the ambush: walls of the bridge, a ruin to hide in, five enemies, one of them unseen. */
async function scenes(gm: Seat) {
  const former = gm.view.locationId!;
  const camp = (await gm.send({ type: 'createScene', name: 'Привал', music: null })).id!;
  await gm.send({ type: 'showScene', id: camp });
  await gm.send({ type: 'deleteScene', id: former });
  const ambush = (await gm.send({ type: 'createScene', name: 'Засада у моста', music: null })).id!;
  await gm.send({ type: 'selectScene', id: ambush, prep: true });
  for (const [layer, a, b] of [['entry', at(0, 2), at(3, 6)], ['cover', at(12, 1), at(13, 2)], ['cover', at(11, 7), at(13, 7)]] as const) {
    await gm.send({ type: 'zone', layer, on: true, mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [a, b], radius: 0 } });
  }
  for (const points of [[at(6, 3), at(10, 3)], [at(6, 6), at(10, 6)], [at(12, 1), at(12, 3)], [at(12, 1), at(14, 1)]]) {
    await gm.send({ type: 'terrain', revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!, change: { kind: 'draw', material: 'wall', points } });
  }
  if (honest) {
    await gm.send({ type: 'terrain', revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!, change: { kind: 'draw', material: 'door', closed: true, points: [at(12, 2), at(12, 3)] } });
    await gm.send({ type: 'zone', layer: 'cover', on: true, mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [at(3, 1), at(4, 1)], radius: 0 } });
    for (const change of places) await gm.send({ type: 'place', revision: gm.view.fieldRevision!, change });
  }
  // The second wolf in the open: what the group learns about one it knows about the other.
  for (const [kind, x, y, hidden] of honest
    ? [['veteran', 9, 4], ['cult-fanatic', 14, 3], ['hell-hound', 14, 5], ['wolf', 11, 3], ['wolf', 12, 5], ['wolf', 12, 7, true]] as const
    : [['veteran', 9, 4], ['cult-fanatic', 13, 2], ['hell-hound', 11, 5], ['wolf', 11, 3], ['wolf', 12, 7, true]] as const) {
    await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', at: at(x, y), hidden: !!hidden });
  }
  await gm.send({ type: 'selectScene', id: camp });
  return ambush;
}

/** What a hero does by itself in the two rounds, and from how far. */
const habits: Readonly<Record<string, { act: string; feet: number }>> = {
  mira: { act: 'Огненный снаряд', feet: 120 }, lev: { act: 'Психический кинжал', feet: 5 }, nor: { act: 'Священное пламя', feet: 60 },
};

/** Sits down the way a telephone with this sheet does. */
async function sit(origin: string, code: string, hero: StandHero, color: typeof colors[number]) {
  const seat = new Seat(origin), { profile, character, name } = hero;
  await seat.try({ type: 'join', code, name, color, speed: profile.speed, profile, source: { nickname: name, exportedAt: Date.now(), character } });
  await seat.settle();
  if (honest) await seat.send({ type: 'habit', id: seat.view.self!, dice: dice[hero.id]! });
  return seat;
}

async function fight(gm: Seat, ambush: string, players: readonly { hero: StandHero; seat: Seat }[]) {
  const all = () => Promise.all([gm, ...players.map(p => p.seat)].map(seat => seat.settle()));
  const token = (id: string, seat = gm): Token => seat.view.tokens.find(t => t.id === id)!;
  const owner = (id: string) => players.find(p => p.seat.view.self === id);
  const alternating = () => gm.view.alternating;
  await gm.send({ type: 'startScene', id: ambush });
  await all();
  for (const [i, { seat, hero }] of players.entries()) {
    const id = seat.view.self!;
    await seat.send({ type: 'placeHero', id, at: [at(2, 3), at(3, 4), at(2, 5)][i]!, call: seat.view.muster!.call });
    await seat.send({ type: 'initiativeRoll', id, call: seat.view.initiativeCall!.id, previous: null, roll: { kind: 'physical', total: (honest ? 20 : randomInt(1, 21)) + hero.profile.initiative } });
  }
  await all();
  await gm.send({ type: 'finishInitiative', call: gm.view.initiativeCall!.id, revision: gm.view.initiativeCall!.revision, start: true });

  if (honest) {
    // The GM lets the heroes begin: Норин, Лев, Мира. Otherwise the web may come too late for the wolves.
    const { order, revision, scores = {} } = gm.view.initiative!, heroes = ['nor', 'lev', 'mira'].map(id => players.find(p => p.hero.id === id)!.seat.view.self!);
    await gm.send({ type: 'initiative', revision, order: [...heroes, ...order.filter(id => !heroes.includes(id))],
      scores: { ...scores, ...Object.fromEntries(heroes.map((id, i) => [id, 32 - i])) } });
    await gm.send({ type: 'turn', id: heroes[0]! });
  }

  /** Nobody helps the table to decide: saves are thrown, reactions are kept, the fallen are finished. */
  async function answer() {
    const asked = () => gm.view.prompts?.find(p => p.kind !== 'mood');
    for (await all(); asked(); await all()) {
      const { id, to, choices } = asked()!, seat = owner(to)?.seat ?? gm;
      const choice = choices.find(c => c.id === 'roll' || c.id === 'strike') ?? choices.find(c => c.pass) ?? choices[0];
      // What appears on the map comes up beside the nearest foe.
      const foe = !choice && nearest(seat, to);
      await seat.send({ type: 'answerPrompt', id: to, prompt: id, choice: choice?.id ?? 'point', ...(foe && { point: at(foe.x - 1, foe.y) }) });
    }
  }
  const feet = (a: Token, b: Token) => distanceToTarget(a, b, alternating());
  /** The cards of this fighter as the seat sees them. */
  const cards = (seat: Seat, id: string) => seat.view.battle?.find(row => row.id === id);
  const reachOf = ({ aim }: BattleCard) => aim.kind === 'target' ? aim.range ?? 5 : 0;
  async function use(seat: Seat, id: string, card: BattleCard, pick: BattlePick) {
    const { revision, initiativeRevision } = cards(seat, id)!;
    const reply = await seat.try({ type: 'battle', id, revision, initiativeRevision, card: card.id, pick });
    await answer();
    return reply;
  }
  function nearest(seat: Seat, id: string) {
    const me = token(id, seat), foes = seat.view.tokens.filter(t => hostile(me, t) && !t.away && !t.defeated && !fallen(t));
    return foes.sort((a, b) => feet(me, a) - feet(me, b))[0];
  }
  async function approach(seat: Seat, id: string, target: Token, reach: number) {
    const me = token(id, seat), { view } = seat, still = feet(me, target);
    if (still <= reach) return;
    const way = (dest?: Cell) => planMove(view.tokens, me, view.turn, dest, seat === gm, view.grid, seat === gm ? undefined : view.fog,
      { ground: view.ground, alternating: view.alternating, strictness: view.strictness, field: view.field, ...(seat === gm ? { flyby: view.flyby } : { plainReach: true }) });
    const burning = way().dangerous();
    const steps = [...way().reachable.values()].map(({ at, cost }) => ({ at, cost, left: feet({ ...me, ...at }, target) }))
      .filter(step => step.left < still && !burning.has(coord(step.at))).sort((a, b) => a.left - b.left || a.cost - b.cost);
    const step = steps.find(({ at }) => !way(at).reason);
    if (step) await seat.try({ type: 'move', id, turn: view.turn, from: at(me.x, me.y), at: step.at,
      revision: actionsOf(me).revision, initiativeRevision: view.initiative!.revision });
    await answer();
  }
  async function mobTurn(id: string) {
    // Whoever hides waits for the GM. The others go for the strongest: after two rounds the group still stands.
    // In the honest fight nobody touches Мира, or the web would go with her concentration.
    const [target] = gm.view.tokens.filter(t => t.kind === 'hero' && !fallen(t) && !(honest && owner(t.id)?.hero.id === 'mira')).sort((a, b) => b.health!.current - a.health!.current);
    if (!target || token(id).hidden) return;
    const blows = () => cards(gm, id)?.cards.filter(card => !card.reason && card.category !== 'common' && card.aim.strike && card.aim.kind === 'target') ?? [];
    // The veteran keeps the bridge: from there the GM pushes it through the lava.
    if ((!honest || !mob('veteran').some(t => t.id === id)) && blows().length) await approach(gm, id, target, Math.min(...blows().map(reachOf)));
    // A multiattack lasts while the table allows one more blow.
    for (let left = 4; left && token(id) && !token(id).defeated && !fallen(token(target.id)); left--) {
      const blow = blows().find(row => reachOf(row) >= feet(token(id), token(target.id)));
      if (!blow) break;
      if ((await use(gm, id, blow, { targets: [target.id] })).type === 'reject') break;
    }
  }
  async function heroTurn(id: string) {
    const { seat, hero } = owner(id)!;
    if (fallen(token(id))) return void await seat.try({ type: 'health', id, revision: token(id, seat).healthRevision ?? 0, change: { kind: 'deathSave' } });
    const target = nearest(seat, id), habit = habits[hero.id]!;
    if (!target) return;
    await approach(seat, id, target, habit.feet);
    if (feet(token(id, seat), target) > habit.feet) return;
    const act = cards(seat, id)?.cards.find(card => !card.reason && card.name === habit.act);
    if (act) await use(seat, id, act, { targets: [target.id] });
  }
  async function cast(id: string, spell: string, pick: BattlePick) {
    const { seat, hero } = owner(id)!, act = cards(seat, id)?.cards.find(card => !card.reason && card.name === spell);
    if (!act) throw Error(`Нельзя сотворить «${spell}»: ${hero.name}`);
    const reply = await use(seat, id, act, pick);
    if (reply.type === 'reject') throw Error(`Стол не принял «${spell}»: ${hero.name}`);
  }
  const mob = (srd: string) => gm.view.tokens.filter(t => t.stats?.creature?.srd === srd && !t.hidden && !t.defeated);
  /** What each hero opens with: the weapon by the veteran, one wolf studied, both in the web. */
  async function opening(id: string) {
    const { seat, hero } = owner(id)!;
    if (hero.id === 'nor') await cast(id, 'Божественное оружие', { targets: [mob('veteran')[0]!.id] });
    else if (hero.id === 'mira') await cast(id, 'Паутина', { point: at(10, 4) });
    else {
      await seat.send({ type: 'study', id, target: mob('wolf')[0]!.id, way: 'lore', revision: actionsOf(token(id)).revision, initiativeRevision: seat.view.initiative!.revision });
      // Лев throws by hand and names a face that is always enough.
      const asked = seat.view.prompts?.find(p => p.to === id && p.choices.some(c => c.id === 'roll'));
      if (!asked) throw Error('Стол не спросил бросок осмотра');
      await seat.send({ type: 'answerPrompt', id, prompt: asked.id, choice: 'roll', roll: { by: 'hand', faces: [15] } });
      await answer();
    }
  }
  /** The dice decide who is caught. Till one wolf is, the GM gives the turn anew. */
  async function caught(id: string) {
    for (let left = 40; left && mob('wolf').some(t => t.id === id) && !mob('wolf').some(t => statesOf(t).includes('restrained')); left--) {
      await gm.send({ type: 'turn', id });
      await answer();
    }
  }
  if (honest) {
    if (options.turn !== '2') return void await all();
    for (await all(); gm.view.initiative && gm.view.initiative.round < 2; await all()) {
      const { turn, initiative } = gm.view, id = turn!;
      if (owner(id)) await opening(id);
      else {
        await caught(id);
        await mobTurn(id);
      }
      await answer();
      if (gm.view.turn === id) await gm.send({ type: 'advance', id, revision: gm.view.initiative?.revision ?? initiative.revision });
    }
    // The aura cannot go in the same turn as the weapon, PHB RU p. 202. An order is not a spell.
    const id = gm.view.turn!, { seat } = owner(id)!, foe = nearest(seat, id), order = cards(seat, id)?.cards.find(card => !card.reason && !card.level && card.name === 'Божественное оружие');
    if (foe && order) await use(seat, id, order, { targets: [foe.id] });
    await cast(id, 'Духовные стражи', {});
    await gm.send({ type: 'advance', id, revision: gm.view.initiative!.revision });
    await all();
    // A table that is not what the list below says must not look ready.
    const fields = gm.view.field?.map(one => one.name) ?? [], lacks = ['Божественное оружие', 'Паутина', 'Духовные стражи'].filter(name => !fields.includes(name));
    if (!mob('wolf').some(t => statesOf(t).includes('restrained'))) lacks.push('волк в паутине');
    if (!Object.keys(gm.view.known ?? {}).length) lacks.push('осмотренный волк');
    if (lacks.length) throw Error('Первый раунд прошёл не так, не хватает: ' + lacks.join(', '));
    return;
  }
  for (await all(); gm.view.initiative && gm.view.initiative.round < 3; await all()) {
    const { turn, initiative } = gm.view;
    if (owner(turn!)) await heroTurn(turn!);
    else await mobTurn(turn!);
    await answer();
    // Whoever has fallen in the own turn has already passed it on.
    if (gm.view.turn === turn && gm.view.initiative?.revision === initiative.revision) await gm.send({ type: 'advance', id: turn!, revision: initiative.revision });
  }
}

const heroes = await sheetHeroes(typeof options.sheet === 'string' ? resolve(options.sheet) : undefined, honest ? prepared : undefined);
// The server keeps its autosaves beside the base. In a folder of its own they never meet those of the real game.
const prefix = 'first-fight-', folder = ensureDir(resolve(DATA, prefix + new Date().toISOString().replace(/[:.]/g, '-')));
const remove = (path: string) => rmSync(path, { recursive: true, force: true, maxRetries: 5 });
// A run that was killed could not clean up after itself.
for (const old of readdirSync(DATA)) if (old.startsWith(prefix) && Date.now() - statSync(resolve(DATA, old)).mtimeMs > 24 * 3600_000) remove(resolve(DATA, old));

const tries = [
  'ГМ: «Толкнуть» ветерана с правого края моста влево, через лаву. Каждая клетка — своя запись, отменяется отдельно.',
  'ГМ: «Кубики», «Удары вслед»: бьют сами, решаю я, без них. Увести моба от героя в каждом режиме.',
  'ГМ: быстрые правки, просьба о проверке двум героям и спасбросок волку. Ход идёт дальше, сложности у игроков нет.',
  'Лев (кидает сам): осмотреть волка. Второй волк известен так же, третий спрятан, и о нём ни слова.',
  'Лев: у ГМа над мостом рамка «Скрыто от игроков», это шипы. Вплотную слева от них, во втором ряду сверху, укрытие: спрятаться там. Шаг вправо — остановка и рана, место теперь видно всему столу.',
  'Норин: «Божественное оружие», следующим ходом приказ, «Духовные стражи» действием. Гончая входит в ауру и медлит.',
  'Мира (считает сама): «Паутина», «Волна грома», «Туманное облако». Ранить её: сорвалась концентрация — ушло и место.',
  'Мира: «Туманное облако» на врагов. Лев: Дротик, касание клетки в тумане — карточка «Вслепую, с помехой». Пустая клетка и промах на телефоне и ТВ выглядят одинаково, у ГМа в журнале «Пустая клетка» и кубик.',
  'Герой ушёл в туман: соседу на телефоне он виден пунктиром. «Помощь» ему, стоящему и упавшему. Остальные телефоны о нём молчат.',
  'Проницательность в осмотре: у ГМа карточка «Намерение», бой не ждёт. У моба глазки знания: закрыть КД волков и открыть снова.',
  'Телефон: путь через мост ведёт в обход лавы. Перекрыть обход мобом: предупреждение и согласие. ГМ: дверь в стене руин, конец боя одним нажатием.',
];

async function host() {
  for (let left = 20; ; left--) {
    try {
      return await createApp({ root: web, db: resolve(folder, 'table.sqlite'), port: randomInt(20_000, 45_000), address: options.lan ? lanAddresses() : '127.0.0.1' });
    } catch (error) {
      // Somebody else has this port, or Windows keeps it for itself.
      if (!left || !['EADDRINUSE', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }
}
const { app, gm: key, origin } = await host();
let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  await app.close();
  remove(folder);
  process.exit(code);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stop());

try {
  const gm = new Seat(origin);
  for (const { file } of heroes) writeFileSync(resolve(folder, file.name), file.text);
  await gm.send({ type: 'login', key });
  const ambush = await scenes(gm), code = gm.view.invite!.slice(-4), phone = new URL(gm.view.invite!).origin;
  const begun = !!options.fight || (honest && !options.party), seated = begun || !!options.party, players = [];
  if (seated) for (const [i, hero] of heroes.entries()) players.push({ hero, seat: await sit(origin, code, hero, colors[i]!) });
  if (begun) await fight(gm, ambush, players);
  for (const { seat } of players) seat.close();
  console.log(['',
    'ГМ:        ' + origin + '/gm#' + key,
    'ТВ:        ' + origin + '/display#' + gm.view.displayKey,
    'Телефон:   ' + phone + '/sheet/?code=' + code,
    'Без листа: ' + phone + '/j/' + code,
    'Код стола ' + code, '',
    'Герои, файлы для «Выбрать файл героя»:', ...heroes.map(({ file }) => '  ' + resolve(folder, file.name)), '',
    ...seated ? ['Группа уже за столом, телефоны отключены. Сесть за героя без файла: на телефоне «Вернуться к герою», ник '
      + heroes.map(h => h.name).join(', ') + '. Герой из файла войдёт отдельной фигурой.'] : [],
    ...honest ? ['Что попробовать:', ...tries.map((line, i) => `  ${i + 1}. ${line}`), ''] : [],
    begun ? 'Идёт бой, раунд ' + gm.view.initiative?.round + '.' : 'Бой начинает сцена «Засада у моста».', '',
    'Остановить: Ctrl+C'].join('\n'));
  gm.close();
} catch (error) {
  console.error(error);
  await stop(1);
}
