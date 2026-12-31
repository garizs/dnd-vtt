import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { colors, type Command, type Response as Answer, type View } from '@vtt/shared/table/protocol.ts';
import { restCompanions, syncCompanions } from '../../server/src/companion-health.ts';
import { currentScene } from '../../server/src/locations.ts';
import { packSource } from '../../server/src/saved-hero.ts';
import { takeBuild } from '../../server/src/rest.ts';
import { monsterDetails } from '../../server/src/srd/catalog.ts';
import { answer as reply, play } from '../../server/test/battle-play.ts';
import { ack, connect, database, savesOf, gather, setup } from '../../server/test/table-fixture.ts';
import type { SeatedHero } from './seated-hero.ts';

/* The hero of a real sheet at a real table: he lives there, the page only shows him and sends the edits of the player.
 * The neighbouring checkout of the sheet gives its own store and its own rules. Without it there is nothing to check here. */
const sheet = new URL('../../../../dnd-sheet/src/', import.meta.url).href;
const parts = ['state/store.ts', 'state/saves.ts', 'table/profile.ts', 'table/resources.ts', 'table/tableRest.ts', 'table/transfer.ts', 'table/heroTexts.ts', 'state/heroFields.ts',
  'table/heroSupplement.ts', 'table/carry.ts', 'table/changeLines.ts', 'data/personal.ts', 'table/heroFile.ts', 'table/heroHome.ts', 'table/catalogWarnings.ts', 'rules/derive.ts', 'rules/rest.ts',
  'rules/character.ts', 'rules/spellSets.ts', 'data/catalog.ts', 'rules/profiles/ranger.ts', 'rules/vitals.ts', 'rules/resources.ts', 'ui/endHold.ts'];
const neighbour = async () => Object.assign({}, ...await Promise.all(parts.map(path => import(/* @vite-ignore */ sheet + path))));

type Host = any;
type Client = Awaited<ReturnType<typeof connect>>;
type Hero = any;
/** The usual second of vi.waitFor is not enough for a real table on a busy machine. */
const until = <T>(check: () => T) => vi.waitFor(check, { timeout: 20_000, interval: 10 });
const offline = 'Нет связи.', none = () => { throw Error('no answer yet'); };
const open: (() => void)[] = [];

/** One browser. A new page of it starts from what has been saved there. */
async function page(storage = new Map<string, string>()) {
  const local = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, text: string) => { storage.set(key, text); },
    removeItem: (key: string) => { storage.delete(key); } };
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('window', { localStorage: local, addEventListener() {} });
  vi.stubGlobal('history', { state: null, length: 1 });
  vi.resetModules();
  // Registered anew, or the page would get the store of the previous one instead of what has been saved.
  vi.doMock('@garizs/sheet-host', neighbour);
  const host: Host = await import('@garizs/sheet-host'), { createSeatedHero } = await import('./seated-hero.ts'), { createShelf } = await import('./hero-records.ts');
  const state = () => host.useStore.getState(), hero = (): Hero => state().chars[state().seated?.id];
  /** What the phone hears of the table. */
  let at: { app: FastifyInstance; player: Client; key: string; line: object } | undefined, away: string | undefined, brought: { hero: Hero; all: boolean } | undefined;
  const door: SeatedHero = createSeatedHero({
    send: (command, done, fail) => {
      const { player } = at!, from = player.traffic.length;
      // The view of somebody else's command may come first.
      // As connection.ts does.
      void player.send({ ...command, context: player.view.locationId }).catch(() => {}).then(() => until(() => player.traffic.slice(from).find(is => is.type !== 'view') ?? none())).then((answer: Answer) => {
        see();
        if (answer.type === 'ack') done?.(answer.id, answer);
        else if (answer.type === 'reject') fail?.(answer.reason);
      });
    },
    async fetch(_view, path, init) {
      if (away) throw Error('offline');
      const { app, key, player } = at!, { root, epoch } = player.view.sheet!;
      const { statusCode, body } = await app.inject({ url: '/api/table/hero' + path, method: (init?.method ?? 'GET') as 'GET', payload: init?.body as string,
        headers: { authorization: 'Bearer ' + key, 'x-hero-root': root + ' ' + epoch, ...(init?.body ? { 'content-type': 'application/json' } : {}) } });
      return new Response(statusCode === 204 ? null : body, { status: statusCode });
    },
    shown: hero, show: host.seatHero, brought: () => brought, shelf: createShelf(local), changed() {}, fit: async portrait => 'data:image/jpeg;base64,/9j/' + btoa(portrait.slice(-9)),
    // A pause is a pause, but nobody waits seconds here.
    wait: (ms, run) => { const timer = setTimeout(run, Math.min(ms, 15)); return () => clearTimeout(timer); },
  });
  open.push(() => door.close());
  function see(fight?: View) {
    door.see({ view: at!.player.view, fight, line: at!.line, closed: away });
    door.see();
  }
  const settled = async () => {
    const problem = await until(() => {
      see();
      // Если лист не открылся, дожидаемся ответа с причиной. Отказ не равен тайм-ауту.
      if (!hero() && door.problem) return door.problem;
      expect([hero() && door.problem, door.root, door.kept || !!away]).toEqual(['', at!.player.view.sheet!.root, true]);
    });
    if (problem) throw Error(problem);
  };
  function attach(app: FastifyInstance, player: Client, key: string, own?: { hero: Hero; all: boolean }) {
    at = { app, player, key, line: {} };
    brought = own;
    see();
  }
  return {
    host, hero, door, see, storage, settled, attach,
    /** Sits at the table over this line. */
    async line(...args: Parameters<typeof attach>) {
      attach(...args);
      await settled();
      host.installTableSession({ id: hero().id, commit: door.commit });
    },
    cut(why?: string) { away = why; see(); },
    write: (text: string, item?: string) => { state().writeNotes(hero().id, text, item); door.see(); },
  };
}
type Page = Awaited<ReturnType<typeof page>>;

function wizard(host: Host, change: (c: Hero) => void = () => {}): Hero {
  const c = host.blankCharacter();
  Object.assign(c, { name: 'Мира', created: true, xp: 0, classes: [{ classId: 'wizard', level: 5, subclassId: 'evocation', hpRolls: [] }] });
  c.base = { str: 10, dex: 12, con: 12, int: 16, wis: 14, cha: 14 };
  c.hp.current = 10;
  c.slotsUsed = [2, 1, 0, 0, 0, 0, 0, 0, 0];
  c.hitDiceUsed = { 6: 4 };
  c.used['arcane-recovery'] = 1;
  const spell = (id: string, prepared: boolean) => ({ id, classId: 'wizard', prepared });
  c.spells = [spell('magic-missile', true), spell('mage-armor', true), spell('burning-hands', false)];
  change(c);
  return c;
}

const me = (view: View) => view.tokens.find(t => t.id === view.self)!;
const say = async (client: Client, change: object) =>
  ack(await client.send({ type: 'rest', id: client.view.self, change } as Command));
const lonely = async (gm: Client) => { for (const { id } of [...gm.view.tokens]) ack(await gm.send({ type: 'remove', id })); };

/** The hero comes to a new table with everything the page has of him. */
async function sit(phone: Page, c: Hero, path?: string) {
  const { app, gm, tv, code, player, key: gmKey, bench } = await setup(path), { host } = phone, profile = host.heroProfile(c, undefined, true);
  await lonely(gm);
  const key = ack(await player.send({ type: 'join', code, name: c.name, speed: profile.speed, color: colors[0], profile,
    source: { nickname: 'mira', exportedAt: c.updatedAt, character: host.campaignCharacter(c) } })).key!;
  await phone.line(app, player, key, { hero: c, all: true });
  return { app, gm, tv, code, player, key, phone, gmKey, bench };
}
async function table(change?: (c: Hero) => void, path?: string) {
  const phone = await page();
  return sit(phone, wizard(phone.host, change), path);
}
/** The same hero on another phone, or on this one opened anew. */
async function another({ app, code }: { app: FastifyInstance; code: string }) {
  const player = await connect(app), phone = await page(), { key } = ack(await player.send({ type: 'returnHero', code, nickname: 'mira' }));
  await phone.line(app, player, key!);
  return { player, phone, key: key! };
}
const texts = async (app: FastifyInstance, key: string) => {
  const { texts } = (await app.inject({ url: '/api/table/hero', headers: { authorization: 'Bearer ' + key } })).json() as { texts: Record<string, { text: string }> };
  return Object.fromEntries(Object.entries(texts).map(([key, { text }]) => [key, text]));
};
const damage = async (gm: Client, player: Client, amount: number) =>
  ack(await gm.send({ type: 'health', id: player.view.self!, revision: me(player.view).healthRevision ?? 0, change: { kind: 'damage', amount } }));

/** The same as PlayRest.tsx: the sheet counts its rest from the numbers of the table. */
function answer(phone: Page, view: View, plan: object = {}) {
  phone.see();
  const { host } = phone, { rest } = view, c = phone.hero(), own = host.derive(c), { kind, id, dice = [], song } = rest!;
  const { next, problem } = host.projectTableRest(c, { ...host.tableRestPlan(c, own, kind), ...plan }, dice, song);
  expect(problem).toBeNull();
  const { profile, own: text, hero } = host.tableRestResult(c, next, id);
  return { kind: 'result', rest: id, done: true, result: { profile, own: text, character: host.campaignCharacter(hero),
    base: { sheet: view.sheet!.revision, health: me(view).healthRevision ?? 0, slots: me(view).slots!.revision } } };
}
const others = (c: Hero) => [{ id: 'magic-missile', classId: 'wizard', prepared: false }, ...c.spells.slice(1).map((s: Hero) => ({ ...s, prepared: true }))];
const numbers = (c: Hero) => ({ hp: c.hp, slots: c.slotsUsed, dice: c.hitDiceUsed, used: c.used['arcane-recovery'] ?? 0,
  spells: c.spells.filter((s: Hero) => s.prepared).map((s: Hero) => s.id), rest: c.vitals?.lastLongRest });
const sword = (more: object = {}) => ({ uid: 'sword', baseId: 'longsword', magicId: null, custom: null, qty: 1, equipped: true, attuned: false, ...more });

const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });
afterEach(() => { for (const close of open.splice(0)) close(); vi.unstubAllGlobals(); vi.resetModules(); });
const noSheet = !existsSync(fileURLToPath(sheet));

describe.skipIf(noSheet)('the hero lives at the table', () => {
  it('leaves nothing on the phone, and a reload, another phone and a restart show the same one', async () => {
    const path = database(), { app, gm, code, player, key, phone } = await table(c => { c.notes = 'Тайна Миры'; c.inventory = [sword({ notes: 'Меч отца' })]; }, path);
    expect(await phone.door.commit(c => { c.name = 'Мира Старшая'; c.hp.temp = 4; })).toBeUndefined();
    await damage(gm, player, 6);
    phone.write('Тайна Миры. День второй');
    phone.host.useStore.getState().select(phone.hero().id);
    phone.host.useStore.getState().pushRoll({ label: 'Бросок Миры', dice: '1d20', parts: [], total: 17 });
    phone.host.useStore.getState().markHint('any');
    await phone.settled();
    const now = { name: 'Мира Старшая', hp: { current: 8, temp: 0 }, notes: 'Тайна Миры. День второй', inventory: [{ uid: 'sword', notes: 'Меч отца' }] };
    expect(phone.hero()).toMatchObject(now);
    const written = [...phone.storage].join();
    expect(phone.storage.size).toBeGreaterThan(0);
    for (const word of ['Мир', 'Меч', 'Тайна', phone.hero().id, 'hp', 'slotsUsed', 'longsword']) expect(written).not.toContain(word);

    const reloaded = await page(phone.storage), line = await connect(app);
    ack(await line.send({ type: 'login', key }));
    await reloaded.line(app, line, key);
    expect(reloaded.hero()).toMatchObject(now);
    expect((await another({ app, code })).phone.hero()).toMatchObject(now);
    await app.close();

    const again = await setup(path), back = await connect(again.app), later = await page();
    const returned = ack(await back.send({ type: 'returnHero', code: again.code, nickname: 'mira' }));
    const old = await again.app.inject({ url: '/api/table/hero', headers: { authorization: 'Bearer ' + key } });
    expect([old.statusCode, old.json()]).toEqual([409, { taken: true }]);
    await later.line(again.app, back, returned.key!);
    expect(later.hero()).toMatchObject(now);
    expect(back.view.tokens.find(t => t.id === back.view.self)).toMatchObject({ name: 'Мира Старшая', health: { current: 8 } });
  }, 60_000);

  it('takes an edit and what the GM does at the same moment, both', async () => {
    const { gm, player, phone, app, code } = await table();
    const edit = phone.door.commit(c => { c.name = 'Мира Старшая'; c.base.str = 14; });
    await damage(gm, player, 3);
    expect(await edit).toBeUndefined();
    expect(phone.hero()).toMatchObject({ name: 'Мира Старшая', base: { str: 14 }, hp: { current: 7 } });
    // And the other way round: the phone has not seen the wound yet.
    await damage(gm, player, 2);
    expect(await phone.door.commit(c => { c.base.dex = 16; })).toBeUndefined();
    const { phone: other } = await another({ app, code });
    expect(other.hero()).toMatchObject({ base: { str: 14, dex: 16 }, hp: { current: 5 } });
  });

  it('counts the edits of one moment one from another, in a fight too', async () => {
    const { gm, player, phone } = await table(c => { c.money.gp = 10; c.inventory = [sword()]; });
    ack(await gm.send({ type: 'turn', id: player.view.self! }));
    phone.see();
    const spend = (c: Hero) => { c.money.gp -= 3; };
    expect(await Promise.all([phone.door.commit(spend), phone.door.commit(spend), phone.door.commit(c => { c.slotsUsed[0]++; }),
      phone.door.commit(c => { c.spells[2].prepared = true; }), phone.door.commit(c => { c.hp.temp = 5; })])).toEqual(Array(5).fill(undefined));
    expect(phone.hero()).toMatchObject({ money: { gp: 4 }, slotsUsed: [3, 1, 0, 0, 0, 0, 0, 0, 0], hp: { current: 10, temp: 5 } });
    expect(phone.hero().spells[2].prepared).toBe(true);
    expect(player.view.sheet!.money!.gp).toBe(4);
  });

  it('puts an edit once, however many times it has been sent', async () => {
    const { player, phone } = await table(), n = player.view.sheet!.n!;
    const send = player.send, sent: Command[] = [];
    player.send = async command => {
      if (command.type !== 'hero') return send(command);
      // The answer is lost, and the line sends the same command again.
      const again = { ...command, requestId: 'a0000000-0000-4000-8000-000000000001' };
      sent.push(again);
      await send(again);
      return send(again);
    };
    expect(await phone.door.commit(c => { c.base.str += 2; })).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect([phone.hero().base.str, player.view.sheet!.n]).toEqual([12, n + 1]);
  });

  it('is told to the GM in short lines, and nothing twice', async () => {
    const { gm, player, phone } = await table(c => { c.money.gp = 93; }), last = () => gm.view.log!.at(-1)!;
    const told = async (edit: (c: Hero) => void) => { expect(await phone.door.commit(edit)).toBeUndefined(); return [last().title, ...last().notes ?? []]; };
    const learn = (id: string, prepared: boolean) => (c: Hero) => { c.spells.push({ id, classId: 'wizard', prepared }); };
    expect(await told(learn('thunderwave', false))).toEqual(['Лист героя', 'книга заклинаний: + Волна грома']);
    // A prepared one is seen by the table itself.
    expect(await told(learn('shield', true))).toEqual(['Лист героя', 'Мира: заклинания: + Щит']);
    expect(await told(c => { c.money.gp = 43; })).toEqual(['Вещи и деньги', 'золото 93 → 43']);
    const cloak = { uid: 'cloak', baseId: null, magicId: 'cloak-of-protection', custom: null, qty: 1, equipped: false, attuned: false };
    expect(await told(c => { c.inventory.push({ ...cloak, notes: 'Подарок барона' }); })).toEqual(['Вещи и деньги', '+ Плащ защиты']);
    expect(await told(c => { Object.assign(c.inventory.at(-1), { equipped: true, attuned: true }); }))
      .toEqual(['Вещи и деньги', 'Мира: КД 11 → 12', 'надето: Плащ защиты', 'настройка: + Плащ защиты']);
    expect(JSON.stringify([gm.traffic, player.view.log])).not.toContain('Подарок барона');
  });

  it('stays an edit of the sheet, whatever words have come with it', async () => {
    const vial = { uid: 'vial', baseId: null, magicId: 'potion-of-healing-common', custom: null, qty: 2, equipped: false, attuned: false };
    const { gm, phone } = await table(c => { c.inventory = [vial, { ...vial, uid: 'own', magicId: null, custom: { name: 'Фляга деда' } }]; });
    const told = async (label?: string) => {
      expect(await phone.door.commit(c => { c.base.str += 1; }, label)).toBeUndefined();
      const { title, about, kind } = gm.view.log!.at(-1)!;
      return about === undefined ? [title, kind] : [about, kind];
    };
    const plain = ['Лист героя', 'party'];
    for (const label of [undefined, 'Портрет', 'Зелье лечения · Тайный друг', 'Создать ячейку · II']) expect(await told(label)).toEqual(plain);
    expect(JSON.stringify(gm.traffic)).not.toContain('Тайный друг');
  });

  it('says why an edit is not taken, and the number stays', async () => {
    const { gm, player, phone } = await table(), before = phone.hero();
    expect(await phone.door.commit(c => { c.classes[0].level = 6; })).toMatch(/уров/i);
    expect(await phone.door.commit(c => { c.xp += 100; })).toMatch(/мастер/);
    phone.cut(offline);
    expect(await phone.door.commit(c => { c.base.str = 20; })).toBe(offline);
    expect(phone.hero()).toEqual(before);
    phone.cut();
    ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [player.view.self!] } }));
    expect(await phone.door.commit(c => { c.classes[0].level = 6; })).toBeUndefined();
    expect([phone.hero().classes[0].level, player.view.sheet!.level]).toEqual([6, 6]);
  });
});

describe.skipIf(noSheet)('a file at the table', () => {
  /** The hero as a file has him, without what differs in every file. */
  const same = ({ updatedAt: _at, ...c }: Hero) => JSON.parse(JSON.stringify(c));
  const road = (host: Host, c: Hero, change: (c: Hero) => void = () => {}): Hero => {
    const { hero } = host.readHeroFile(host.writeHeroFile(c));
    change(hero);
    return host.readHeroFile(host.writeHeroFile(hero)).hero;
  };
  const pet = 'beast-master-rangers-companion';
  const ranger = (host: Host, more: object = {}) => {
    const c = host.blankCharacter();
    Object.assign(c, { name: 'Лия', created: true, xp: 0, classes: [{ classId: 'ranger', level: 5, subclassId: 'beast-master', hpRolls: [] }], ...more });
    c.hp.current = 10;
    return c;
  };
  /** Восемь часов до боя: PHB RU, с. 93. */
  async function befriend(player: Client) {
    ack(await play(player, player.view.self!, /Завести зверя/));
    ack(await reply(player, 'Да'));
    ack(await reply(player, 'Кабан'));
    ack(await reply(player, 'point', { point: { x: me(player.view).x + 1, y: me(player.view).y } }));
  }

  // PHB RU, с. 93, 257.
  it('Первый зверь приходит здоровым, отмена убирает и его, и запас. Хиты «Подмоги» домой не уходят', async () => {
    const phone = await page(), { gm, player } = await sit(phone, ranger(phone.host)), id = player.view.self!;
    const pool = () => player.view.sheet!.companionHp, mate = () => gm.view.tokens.find(t => t.master?.id === id);
    expect(pool()).toBeUndefined();
    await befriend(player);
    expect([pool(), mate()!.health]).toEqual([{ [pet]: { current: 20, temp: 0 } }, expect.objectContaining({ current: 20, max: 20 })]);
    while (mate()) ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
    expect(pool()).toBeUndefined();
    await befriend(player);
    ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [mate()!.id], what: { known: 'aid', slot: 2 }, from: id } } as Command));
    expect([mate()!.health, pool()]).toEqual([expect.objectContaining({ current: 25, max: 25 }), { [pet]: { current: 20, temp: 0 } }]);
    ack(await gm.send({ type: 'health', id: mate()!.id, revision: mate()!.healthRevision ?? 0, change: { kind: 'damage', amount: 8 } }));
    expect([mate()!.health, pool()]).toEqual([expect.objectContaining({ current: 17, max: 25 }), { [pet]: { current: 12, temp: 0 } }]);
  });

  // PHB RU, с. 93, 186, 198.
  it('Меньший предел обрезает хиты зверя, рост уровня не лечит, долгий отдых лечит по новому пределу', async () => {
    const phone = await page(), { gm, player, bench } = await sit(phone, ranger(phone.host)), id = player.view.self!;
    await befriend(player);
    const mate = gm.view.tokens.find(t => t.master?.id === id)!;
    ack(await gm.send({ type: 'health', id: mate.id, revision: mate.healthRevision ?? 0, change: { kind: 'set', current: 18, max: 20, temp: 4 } }));
    const campaign = structuredClone(bench.campaign()), scene = currentScene(campaign), hero = scene.tokens.find(t => t.id === id)!;
    function check(level: number | 'rest', current: number, max: number, temp: number) {
      const before = structuredClone(campaign);
      if (level === 'rest') restCompanions(campaign, hero);
      else {
        const c = ranger(phone.host, { classes: [{ classId: 'ranger', level, subclassId: 'beast-master', hpRolls: [] }] });
        c.id = campaign.sheets![id]!.profile.characterId;
        campaign.sheets![id]!.saved!.character = packSource(phone.host.campaignCharacter(c));
        takeBuild(campaign, scene, hero, phone.host.heroProfile(c, undefined, true));
      }
      syncCompanions(before, campaign, scene);
      expect(campaign.sheets![id]!.profile.companionHp).toEqual({ [pet]: { current, temp } });
      expect(scene.tokens.find(t => t.id === mate.id)!.health).toMatchObject({ current, max, temp });
    }
    check(4, 16, 16, 4);
    check(6, 16, 24, 4);
    check('rest', 24, 24, 0);
  });

  it('Рана зверя сохраняется при обрыве, в файле и на другом телефоне, кличка остаётся личной', async () => {
    const phone = await page(), { host } = phone, id = pet, beast = { name: 'Тайная кличка', hp: 7, temp: 3, max: 20, ac: 16 };
    const c = ranger(host, { companions: { [id]: beast } });
    const { app, gm, tv, player, code } = await sit(phone, c);
    expect(player.view.sheet!.companionHp).toEqual({ [id]: { current: 7, temp: 3 } });
    const v = player.view;
    await befriend(player);
    ack(await gm.send({ type: 'turn', id: v.self! }));
    const mate = gm.view.tokens.find(t => t.master?.id === v.self)!;
    expect(mate.health).toMatchObject({ current: 7, temp: 3, max: 20 });
    expect(JSON.stringify(tv.view)).not.toContain(beast.name);
    ack(await gm.send({ type: 'health', id: mate.id, revision: mate.healthRevision ?? 0, change: { kind: 'damage', amount: 10 } }));
    const now = { ...beast, hp: 0, temp: 0 };
    await until(() => { phone.see(); expect(phone.hero().companions[id]).toEqual(now); });
    phone.cut(offline);
    expect(road(host, phone.hero()).companions[id]).toEqual(now);
    expect([...phone.storage].join()).not.toContain(beast.name);
    ack(await gm.send({ type: 'turn', id: null }));
    const back = await another({ app, code });
    expect(back.player.view.sheet!.companionHp).toEqual({ [id]: { current: 0, temp: 0 } });
    expect(back.phone.hero().companions[id]).toEqual(now);
  });
  it('takes the place of the hero whole: numbers, records and level, after the rests of the table and the last words', async () => {
    const seat = await table(c => { c.notes = 'Старое'; c.inventory = [sword({ notes: 'От отца' })]; }), { app, gm, player, key, phone } = seat, { host } = phone;
    const file = road(host, phone.hero(), c => {
      Object.assign(c, { name: 'Мира Седая', notes: 'Дома', story: { bonds: 'Сестра' }, portrait: 'data:image/png;base64,AAAA', slotsUsed: [1, 2, 1, 0, 0, 0, 0, 0, 0], hitDiceUsed: { 6: 5 } });
      c.classes[0].level = 6;
      c.inventory.push({ ...sword({ uid: 'lamp', baseId: 'lamp', equipped: false, notes: 'Масла на час' }) });
      c.hp.current = 7;
      c.used['arcane-recovery'] = 1;
    });
    // The group has rested since, and the hero of the file has not been there.
    await say(player, { kind: 'call', what: 'long' });
    await say(player, answer(phone, player.view));
    await phone.settled();
    phone.write('Последние слова');
    expect(await phone.door.file('replace', file, 77)).toBeUndefined();
    await phone.settled();
    const now = phone.hero(), { portrait, ...rested } = same(now), { portrait: _png, ...whole } = same(file);
    expect(portrait).toMatch(/^data:image.jpeg/);
    expect(rested).toEqual({ ...whole, created: true, tableRest: rested.tableRest });
    expect(await texts(app, key)).toMatchObject({ notes: 'Дома', 'story.bonds': 'Сестра', 'item:lamp': 'Масла на час' });
    // The words typed before are among the earlier ones, and the GM can bring the hero back.
    expect((await phone.door.past('notes')).some(day => day.text === 'Последние слова')).toBe(true);
    expect(gm.view.log!.at(-1)).toMatchObject({ cause: 'heroFile' });
    // A sheet that opens him anew has the same numbers.
    const other = await another(seat);
    expect(same(other.phone.hero())).toEqual(same(now));
  });
  it('waits in a fight and without a connection, and a repeat after a lost answer makes no second hero', async () => {
    const { gm, player, phone } = await table(), { host } = phone, file = road(host, phone.hero()), copy = { ...host.renumbered(file), name: 'Мира (копия)' };
    ack(await gm.send({ type: 'turn', id: player.view.self! }));
    phone.see();
    for (const way of ['replace', 'copy'] as const) expect(await phone.door.file(way, way === 'copy' ? copy : file, 0)).toEqual({ why: 'После боя' });
    ack(await gm.send({ type: 'turn', id: null }));
    phone.cut(offline);
    expect(await phone.door.file('replace', file, 0)).toEqual({ why: offline });
    phone.cut();
    const count = () => gm.view.tokens.filter(t => t.kind === 'hero').map(t => t.name).sort();
    expect(await phone.door.file('copy', copy, 0)).toBeUndefined();
    expect(player.view.sheet!.characterId).toBe(copy.id);
    expect(await phone.door.file('copy', copy, 0)).toBeUndefined();
    expect(count()).toEqual(['Мира', 'Мира (копия)']);
    // The file of the first hero, while the player has the copy.
    expect(await phone.door.file('copy', file, 0)).toMatchObject({ taken: true });
  });
  it('brings the night it has already had: the copy of a hero who has rested does not rest again at once', async () => {
    const { gm, player, phone } = await table(), { host } = phone, waits = async () => {
      ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
      const { id, heroes } = gm.view.rest!;
      ack(await gm.send({ type: 'rest', change: { kind: 'stop', rest: id } }));
      return heroes.map(({ name, why }) => [name, why]);
    };
    const file = () => { const { hero, nights } = host.readHeroFile(host.writeHeroFile(phone.hero())); return { hero: host.renumbered(hero), nights }; };
    const before = file();
    await say(player, { kind: 'call', what: 'long' });
    await say(player, answer(phone, player.view));
    await phone.settled();
    const after = file();
    expect(await phone.door.file('copy', { ...after.hero, name: 'Отдохнувшая' }, 0, after.nights)).toBeUndefined();
    phone.see();
    expect(await phone.door.file('copy', { ...before.hero, name: 'Прежняя' }, 0, before.nights)).toBeUndefined();
    expect(await waits()).toEqual([['Мира', 'soon'], ['Отдохнувшая', 'soon'], ['Прежняя', undefined]]);
  });
  it('says about the fight behind the curtain, and about the question only where no fight is told of', async () => {
    const seat = await table(), { gm, player } = seat;
    ack(await gm.send({ type: 'turn', id: player.view.self! }));
    ack(await gm.send({ type: 'curtain', closed: true }));
    const { phone, player: opened } = await another(seat), file = road(phone.host, phone.hero());
    // This phone has never seen the map: the table tells it of the fight by the sheet alone.
    expect([opened.view.initiative, opened.view.sheet!.fights]).toEqual([undefined, true]);
    for (const way of ['replace', 'copy'] as const) expect(await phone.door.file(way, way === 'copy' ? phone.host.renumbered(file) : file, 0)).toEqual({ why: 'После боя' });
    ack(await gm.send({ type: 'turn', id: null }));
    phone.see();
    expect(await phone.door.file('replace', file, 0)).toBeUndefined();
    // A gathering behind the curtain is the secret of the GM: no fight is named.
    ack(await gm.send({ type: 'curtain', closed: false }));
    await gather(gm);
    ack(await gm.send({ type: 'curtain', closed: true }));
    phone.see();
    expect(opened.view.sheet).not.toHaveProperty('fights');
    expect(await phone.door.file('replace', file, 0)).toEqual({ why: 'Стол ждёт ответа на вопрос. Взять героя из файла можно сразу после него.' });
  });
  it('stays here when it lacks a book, and the sheet of the hero is as it was', async () => {
    const { gm, phone } = await table(), { host } = phone, before = phone.hero(), entries = gm.view.log?.length;
    const { characters: [hero] } = host.openFile(JSON.stringify({ ...before, spells: [...before.spells, { id: 'of-another-book', classId: 'wizard', prepared: true }] }));
    const why = 'В файле нет книг для заклинаний героя. Сохраните файл заново в личном листе.';
    for (const file of [['replace', hero], ['copy', host.renumbered(hero)]] as const) expect(await phone.door.file(...file, 0)).toEqual({ why });
    phone.see();
    expect([phone.door.problem, phone.hero(), gm.view.log?.length]).toEqual(['', before, entries]);
  });
  it('is saved by the GM without the records, with the numbers of this moment', async () => {
    const { app, gm, player, phone, gmKey } = await table(c => { c.notes = 'Тайна'; c.inventory = [sword({ notes: 'От отца' })]; }), { host } = phone;
    await damage(gm, player, 4);
    ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [player.view.self!], what: { known: 'bless' }, until: [{ minutes: 1 }] } } as Command));
    phone.see();
    const body = (await app.inject({ url: '/api/table/hero/file?id=' + player.view.self, headers: { authorization: 'Bearer ' + gmKey } })).body;
    expect(body).not.toMatch(/Тайна|От отца/);
    const { hero, noTexts } = host.readHeroFile(body), own = road(host, phone.hero());
    expect(noTexts).toBe(true);
    // He has come without the books of his next levels: his own phone puts them into a file, the table has none to give.
    const bare = (c: Hero) => { const { notes: _n, supplement: _books, vitals, ...rest } = same(c); return { ...rest, vitals: vitals?.active, inventory: c.inventory.map(({ notes: _n, ...item }: Hero) => item) }; };
    expect(bare(hero)).toEqual(bare(own));
  });
});

describe.skipIf(noSheet)('a hero who has come to the table without his books', () => {
  const words = 'В файле нет книг для подкласса героя. Сохраните файл заново в личном листе.';
  it('is told in plain words on every phone, the sheet stays as it was, and the undo of the GM brings him back', async () => {
    const seat = await table(), { gm, player, phone } = seat, before = phone.hero(), { host } = phone;
    const profile = host.heroProfile(before, undefined, true), file = { ...JSON.parse(host.campaignCharacter(before)), classes: [{ ...before.classes[0], subclassId: 'of-another-book' }] };
    ack(await player.send({ type: 'heroFile', id: player.view.self!, way: 'replace', profile, character: JSON.stringify(file), books: null, short: true, portrait: null, texts: {}, saved: 0 }));
    await until(() => { phone.see(); expect(phone.door.problem).toBe(words); });
    expect(await phone.door.commit(c => { c.base.str = 20; })).toBe(words);
    expect(phone.hero()).toEqual(before);

    const other = await page(), again = await connect(seat.app), { key } = ack(await again.send({ type: 'returnHero', code: seat.code, nickname: 'mira' }));
    await expect(other.line(seat.app, again, key!)).rejects.toThrow(words);
    expect([other.hero(), other.door.problem]).toEqual([undefined, words]);

    ack(await gm.send({ type: 'undo', id: gm.view.log!.findLast(entry => entry.cause === 'heroFile')!.id }));
    await until(() => { other.see(); expect([other.door.problem, other.hero()?.classes[0].subclassId]).toEqual(['', 'evocation']); });
  });
  it('never names a field of the sheet, whatever an edit has run into', async () => {
    const { phone } = await table();
    expect(await phone.door.commit(() => { phone.host.normalizeCharacter({ classes: [] }); })).not.toMatch(/поле|classes/);
  });
});

describe.skipIf(noSheet)('the records of the hero', () => {
  it('are kept while there is no connection and go by themselves, behind the curtain and in the turn of another', async () => {
    const { app, gm, player, phone, key } = await table(c => { c.story = { history: 'Дорога' }; });
    phone.cut(offline);
    phone.write('Без связи');
    expect(phone.door.records).toBe('offline');
    // The word that is being typed while the views come stays too.
    phone.see();
    expect(phone.hero().notes).toBe('Без связи');
    expect(await texts(app, key)).toEqual({ 'story.history': 'Дорога' });
    phone.cut();
    await phone.settled();
    expect(await texts(app, key)).toEqual({ 'story.history': 'Дорога', notes: 'Без связи' });

    ack(await gm.send({ type: 'curtain', closed: true }));
    phone.write('Под занавесом');
    await phone.settled();
    expect(await texts(app, key)).toMatchObject({ notes: 'Под занавесом' });
    ack(await gm.send({ type: 'curtain', closed: false }));
    const foe = ack(await gm.send({ type: 'add', name: 'Гоблин', at: { x: 1, y: 1 }, color: colors[1], speed: 30, hidden: false, hp: 7, ac: 12, note: '' } as Command)).id!;
    ack(await gm.send({ type: 'turn', id: foe }));
    phone.host.useStore.getState().writeTexts(phone.hero().id, (c: Hero) => { c.story = { history: 'Дорога', bonds: 'Брат' }; c.appearance = { hair: 'рыжие' }; });
    await phone.settled();
    expect(player.view.turn).toBe(foe);
    expect(Object.values(await texts(app, key))).toEqual(expect.arrayContaining(['Дорога', 'Брат', 'рыжие', 'Под занавесом']));
  });

  it('are joined when two phones have written, and a note to a thing that is gone goes to the diary', async () => {
    const { app, phone, code } = await table(c => { c.notes = 'Начало'; c.inventory = [sword({ stats: { name: 'Вдова' }, notes: 'Меч отца' })]; });
    phone.cut(offline);
    phone.write('Начало. Первый');
    const other = await another({ app, code });
    other.phone.write('Начало. Второй');
    await other.phone.settled();
    const back = await connect(app);
    ack(await back.send({ type: 'login', key: other.key }));
    phone.cut();
    await phone.line(app, back, other.key);
    const { notes } = await texts(app, other.key);
    expect(notes).toContain('Первый');
    expect(notes).toContain('Второй');

    expect(await phone.door.commit(c => { c.inventory = []; })).toBeUndefined();
    await phone.settled();
    expect(phone.hero()).toMatchObject({ inventory: [], notes: notes + '\nВдова — Меч отца' });
    await phone.settled();
    expect(await texts(app, other.key)).toEqual({ 'item:sword': '', notes: notes + '\nВдова — Меч отца' });
  });

  describe('when the table has saved them and its answer has been lost', () => {
    const first = 'Башня мага. Ключ у трактирщика.', sent = 'Башня мага. Ключ у трактирщика Бо.', last = 'Башня мага. Ключ у трактирщика Боба.';
    /** The table writes `sent` down, the phone hears nothing of it, and `then` happens before the next try. */
    async function lost(then: (at: Awaited<ReturnType<typeof table>>) => unknown, was = first) {
      const at = await table(c => { c.notes = was; }), { app, phone } = at, inject = app.inject.bind(app) as any;
      let lose = true, done = false;
      app.inject = (async (ask: any) => {
        const answer = await inject(ask);
        if (lose && ask.method === 'PUT' && ask.url.endsWith('/texts')) {
          lose = false;
          await then(at);
          done = true;
          throw Error('lost');
        }
        return answer;
      }) as never;
      phone.write(sent);
      await until(() => expect(done).toBe(true));
      return at;
    }

    it('are the last words of the player, once', async () => {
      const { app, key, phone } = await lost(({ phone }) => phone.write(last));
      await phone.settled();
      expect([await texts(app, key), phone.hero().notes]).toEqual([{ notes: last }, last]);
    });

    it.each([first, ''])('are the former words when the player has put them back: «%s»', async was => {
      const { app, key, phone } = await lost(({ phone }) => phone.write(was), was);
      await phone.settled();
      expect([await texts(app, key), phone.hero().notes]).toEqual([{ notes: was }, was]);
    });

    it('are the last words after the return of the connection too', async () => {
      const { app, key, phone } = await lost(({ phone }) => { phone.cut(offline); phone.write(last); }), back = await connect(app);
      ack(await back.send({ type: 'login', key }));
      phone.cut();
      await phone.line(app, back, key);
      expect([await texts(app, key), phone.hero().notes]).toEqual([{ notes: last }, last]);
    });

    it('are still joined with what another phone has written after them', async () => {
      const { app, key, phone } = await lost(async ({ app, key, phone }) => {
        phone.write(last);
        const headers = { authorization: 'Bearer ' + key }, { root, epoch, texts } = (await app.inject({ url: '/api/table/hero/texts', headers })).json();
        expect((await app.inject({ url: '/api/table/hero/texts', method: 'PUT', headers: { ...headers, 'x-hero-root': root + ' ' + epoch },
          payload: { set: { notes: { text: 'С другого телефона', n: texts.notes.n } } } })).statusCode).toBe(200);
      });
      await phone.settled();
      const { notes } = await texts(app, key);
      expect(notes).toContain('С другого телефона');
      expect(notes).toContain(last);
      expect(phone.hero().notes).toBe(notes);
    });
  });

  it('typed while an edit is on its way stay, and the line of the thing that is gone comes to them', async () => {
    const { player, phone, app, key } = await table(c => { c.notes = 'Начало'; c.inventory = [sword({ notes: 'Меч отца' })]; }), send = player.send;
    player.send = async command => {
      if (['hero', 'inventory'].includes(command.type)) phone.write('Начало. Дописано');
      return send(command);
    };
    expect(await phone.door.commit(c => { c.inventory = []; })).toBeUndefined();
    await phone.settled();
    const { notes } = phone.hero();
    expect(notes).toBe('Начало. Дописано\nДлинный меч — Меч отца');
    expect(await texts(app, key)).toEqual({ 'item:sword': '', notes });
  });

  it('change by the edit itself, and only those it has changed', async () => {
    const { player, phone, app, key } = await table(c => { c.player = 'Аня'; c.inventory = [sword({ notes: 'Меч отца' })]; }), send = player.send;
    let typed = () => phone.write('Дописано');
    player.send = async command => {
      if (['hero', 'inventory'].includes(command.type)) typed();
      return send(command);
    };
    expect(await phone.door.commit(c => { c.base.str = 14; c.player = ''; c.alignment = 'neutral-good'; })).toBeUndefined();
    await phone.settled();
    expect(await texts(app, key)).toEqual({ player: '', alignment: 'neutral-good', notes: 'Дописано', 'item:sword': 'Меч отца' });
    // The note to the very thing that is being thrown away comes to the diary as it is now, and once.
    typed = () => phone.write('Меч отца, наточен', 'sword');
    expect(await phone.door.commit(c => { c.inventory = []; })).toBeUndefined();
    await phone.settled();
    expect(phone.hero()).toMatchObject({ player: '', alignment: 'neutral-good', inventory: [], notes: 'Дописано\nДлинный меч — Меч отца, наточен' });
  });

  describe('what the table has not taken yet', () => {
    const onPhone = (storage: Map<string, string>) => [...storage].filter(([key]) => key.startsWith('sheet.unsent')).map(([, text]) => text).join();
    /** The phone has thrown the page away and opened it anew. */
    async function reopened({ app, key, phone }: { app: FastifyInstance; key: string; phone: Page }) {
      phone.door.close();
      const later = await page(phone.storage), line = await connect(app);
      ack(await line.send({ type: 'login', key }));
      await later.line(app, line, key);
      return later;
    }

    it('lies on the phone with nothing else of the hero, is there on the next page and goes by itself', async () => {
      const at = await table(c => { c.notes = 'Дневник'; c.story = { history: 'Дорога' }; }), { app, key, phone } = at;
      phone.cut(offline);
      phone.write('Дневник. В тоннеле');
      phone.host.useStore.getState().writeTexts(phone.hero().id, (c: Hero) => { c.story = {}; });
      phone.see();
      expect(Object.values(JSON.parse(onPhone(phone.storage)) as Record<string, { rows: object }>).map(({ rows }) => rows))
        .toEqual([{ notes: { text: 'Дневник. В тоннеле', n: 1 }, 'story.history': { text: '', n: 1 } }]);
      const later = await reopened(at);
      expect(later.hero()).toMatchObject({ notes: 'Дневник. В тоннеле' });
      expect(await texts(app, key)).toEqual({ notes: 'Дневник. В тоннеле', 'story.history': '' });
      expect(onPhone(phone.storage)).toBe('');
    });

    it('is joined with what somebody else has written since, and its own former words are not', async () => {
      const at = await table(c => { c.notes = 'Башня'; }), { app, key, phone } = at, inject = app.inject.bind(app) as any;
      const put = async (text: string) => {
        const headers = { authorization: 'Bearer ' + key }, { root, epoch, texts } = (await inject({ url: '/api/table/hero/texts', headers })).json();
        expect((await inject({ url: '/api/table/hero/texts', method: 'PUT', headers: { ...headers, 'x-hero-root': root + ' ' + epoch },
          payload: { set: { notes: { text, n: texts.notes.n } } } })).statusCode).toBe(200);
      };
      // The table has written it down, and the page has died before the answer.
      let sent = false;
      app.inject = (async (ask: any) => {
        if (ask.method !== 'PUT') return inject(ask);
        if (!sent) { sent = true; await inject(ask); }
        throw Error('lost');
      }) as never;
      phone.write('Башня мага');
      await until(() => expect(sent).toBe(true));
      phone.write('Башня у реки');
      phone.door.close();
      app.inject = inject;
      const later = await reopened(at);
      expect(await texts(app, key)).toEqual({ notes: 'Башня у реки' });
      later.cut(offline);
      later.write('Башня у реки. Дождь');
      await put('С другого телефона');
      await reopened({ app, key, phone: later });
      const { notes } = await texts(app, key);
      expect(notes).toContain('С другого телефона');
      expect(notes).toContain('Башня у реки. Дождь');
    });

    it('waits for the player who has pressed «Отключиться», and is not kept when the table has taken it after all', async () => {
      const at = await table(c => { c.notes = 'Дневник'; }), { app, key, phone } = at, inject = app.inject.bind(app) as any;
      let answer!: (result: unknown) => void;
      app.inject = ((ask: any) => ask.method === 'PUT' ? new Promise(resolve => { answer = resolve; }) : inject(ask)) as never;
      phone.write('Дневник. Ушёл');
      phone.door.leave();
      phone.host.leaveTable();
      expect(onPhone(phone.storage)).toContain('Дневник. Ушёл');
      app.inject = inject;
      answer({ statusCode: 503, body: '{}' });
      await pause(20);
      expect(onPhone(phone.storage)).toContain('Дневник. Ушёл');
      const later = await reopened(at);
      expect(await texts(app, key)).toEqual({ notes: 'Дневник. Ушёл' });
      later.write('Дневник. Ушёл и вернулся');
      later.door.leave();
      await until(() => expect(onPhone(phone.storage)).toBe(''));
      expect(await texts(app, key)).toEqual({ notes: 'Дневник. Ушёл и вернулся' });
    });

    it('is dropped when a file has taken the place of the hero', async () => {
      const at = await table(c => { c.notes = 'Дневник'; }), { app, key, phone, player } = at, { host } = phone, hero = phone.hero();
      phone.cut(offline);
      phone.write('Дневник прежнего');
      ack(await player.send({ type: 'heroFile', id: player.view.self!, way: 'replace', profile: host.heroProfile(hero, undefined, true), character: host.campaignCharacter(hero),
        books: null, portrait: null, texts: { notes: 'Из файла' }, saved: 5 } as Command));
      const later = await reopened(at);
      expect([later.hero().notes, await texts(app, key), onPhone(phone.storage)]).toEqual(['Из файла', { notes: 'Из файла' }, '']);
    });
    it('is dropped on the open page too', async () => {
      const { app, key, phone, player } = await table(c => { c.notes = 'Дневник'; }), { host } = phone, hero = phone.hero();
      phone.cut(offline);
      phone.write('Дневник прежнего');
      ack(await player.send({ type: 'heroFile', id: player.view.self!, way: 'replace', profile: host.heroProfile(hero, undefined, true), character: host.campaignCharacter(hero),
        books: null, portrait: null, texts: { notes: 'Из файла' }, saved: 5 } as Command));
      phone.cut();
      await phone.settled();
      expect([phone.hero().notes, await texts(app, key), onPhone(phone.storage)]).toEqual(['Из файла', { notes: 'Из файла' }, '']);
    });
    it('reaches the table when the GM has brought the hero back to before the file', async () => {
      const { app, gm, key, phone, player, gmKey } = await table(c => { c.notes = 'Дневник'; }, database()), { host } = phone, hero = phone.hero();
      const call = savesOf({ app, gm, key: gmKey }), kept = (await call({ kind: 'save', name: 'Т' })).json().info.rows.find((r: any) => r.kind === 'own').id;
      ack(await player.send({ type: 'heroFile', id: player.view.self!, way: 'replace', profile: host.heroProfile(hero, undefined, true), character: host.campaignCharacter(hero),
        books: null, portrait: null, texts: { notes: 'Из файла' }, saved: 5 } as Command));
      await phone.settled();
      phone.cut(offline);
      phone.write('Нашли тайник');
      expect((await call({ kind: 'hero', id: kept, hero: player.view.self! })).statusCode).toBe(200);
      phone.cut();
      await phone.settled();
      expect([phone.hero().notes, await texts(app, key), onPhone(phone.storage)]).toEqual(['Нашли тайник', { notes: 'Нашли тайник' }, '']);
    }, 40_000);
  });

  it('a note to a new thing comes with the thing, whatever way the edit goes', async () => {
    const { app, key, phone } = await table(), blade = { uid: 'blade', baseId: 'longsword', magicId: null, custom: null, qty: 1, equipped: false, attuned: false, notes: 'Оружие договора' };
    expect(await phone.door.commit(c => { c.inventory.push(blade); })).toBeUndefined();
    expect(await phone.door.commit(c => { c.base.str = 14; c.inventory.push({ ...blade, uid: 'second', notes: 'Второе' }); })).toBeUndefined();
    await phone.settled();
    expect(phone.hero().inventory.map((i: Hero) => i.notes)).toEqual(['Оружие договора', 'Второе']);
    expect(await texts(app, key)).toEqual({ 'item:blade': 'Оружие договора', 'item:second': 'Второе' });
  });

  it('move from a phone of an earlier version once, and its copy stays until they are there', async () => {
    const { app, key, phone } = await table(), id = phone.hero().id, storage = new Map<string, string>(), old = await page(storage);
    const home = { ...phone.hero(), notes: 'Записи с телефона', hp: { current: 1, temp: 0, maxOverride: null } }, spare = { ...wizard(old.host), name: 'Запасной' };
    old.host.useStore.setState({ chars: { [id]: home, [spare.id]: spare }, currentId: id });
    const saved = () => JSON.parse([...storage.values()].find(text => text.includes('"chars"'))!).state.chars;
    const later = await page(storage), line = await connect(app), first = later.host.useStore.getState().chars[id];
    ack(await line.send({ type: 'login', key }));
    // The records cannot be written yet.
    const inject = app.inject.bind(app) as (ask: { method?: string }) => Promise<unknown>;
    let full = true, refused = 0;
    app.inject = ((ask: { method?: string }) => {
      if (!full || ask.method !== 'PUT') return inject(ask);
      refused++;
      return Promise.resolve({ statusCode: 503, body: '{}' });
    }) as never;
    later.attach(app, line, key, { hero: first, all: true });
    await until(() => {
      expect(refused).toBeGreaterThan(1);
      expect(later.door.records).toBe('offline');
    });
    expect(later.hero()).toMatchObject({ notes: 'Записи с телефона', hp: { current: 10 } });
    expect(later.door.kept).toBe(false);
    later.host.useStore.getState().markHint('any');
    expect(saved()[id]).toMatchObject({ notes: 'Записи с телефона', hp: { current: 1 } });

    full = false;
    await later.settled();
    expect(await texts(app, key)).toEqual({ notes: 'Записи с телефона' });
    later.host.forgetHome(id);
    expect(Object.keys(saved())).toEqual([spare.id]);
  });

  it('of a home hero go only where the table has none, and he stays at home as he was', async () => {
    const { app, key, phone } = await table(c => { c.notes = 'За столом'; }), storage = new Map<string, string>(), own = await page(storage);
    const { id } = phone.hero(), home = { ...phone.hero(), notes: 'Дома', story: { history: 'Из дома' }, hp: { current: 1, temp: 0, maxOverride: null } };
    own.host.useStore.setState({ chars: { [id]: home }, currentId: id });
    const line = await connect(app);
    ack(await line.send({ type: 'login', key }));
    await own.line(app, line, key, { hero: home, all: false });
    expect(own.hero()).toMatchObject({ notes: 'За столом', story: { history: 'Из дома' }, hp: { current: 10 } });
    expect(await own.door.commit(c => { c.name = 'Мира Старшая'; })).toBeUndefined();
    own.write('Новое за столом');
    await own.settled();
    own.door.leave();
    own.host.leaveTable();
    expect(own.host.useStore.getState().chars).toEqual({ [id]: home });
  });

  it('of a home hero to a thing he does not have at the table stay at home, however many times he comes', async () => {
    const { app, key, phone } = await table(c => { c.inventory = [sword()]; }), storage = new Map<string, string>(), { id } = phone.hero();
    const home = { ...phone.hero(), inventory: [sword({ notes: 'Меч отца' }), sword({ uid: 'home', notes: 'Куплен дома' })] };
    const visit = async () => {
      const own = await page(storage), line = await connect(app);
      own.host.useStore.setState({ chars: { [id]: home }, currentId: id });
      ack(await line.send({ type: 'login', key }));
      await own.line(app, line, key, { hero: home, all: false });
      return own;
    };
    const own = await visit();
    expect(await texts(app, key)).toEqual({ 'item:sword': 'Меч отца' });
    // The thing of the table is gone: its line comes to the diary, and what the player erases there does not come back.
    expect(await own.door.commit(c => { c.inventory = []; })).toBeUndefined();
    await own.settled();
    expect(await texts(app, key)).toEqual({ 'item:sword': '', notes: 'Длинный меч — Меч отца' });
    own.write('');
    await own.settled();
    own.door.leave();
    own.host.leaveTable();
    expect(own.host.useStore.getState().chars).toEqual({ [id]: home });
    const later = await visit();
    expect(later.hero().notes ?? '').toBe('');
    expect(await texts(app, key)).toEqual({ 'item:sword': '', notes: '' });
  });

  it('stay as they are when the same page comes back after «Отключиться», and what was on its way arrives', async () => {
    const { app, key, phone } = await table(c => { c.notes = 'Дневник Миры'; c.story = { history: 'Дорога' }; });
    const again = async () => {
      phone.door.leave();
      phone.host.leaveTable();
      const back = await connect(app);
      ack(await back.send({ type: 'login', key }));
      await phone.line(app, back, key);
    };
    await again();
    expect(await texts(app, key)).toEqual({ notes: 'Дневник Миры', 'story.history': 'Дорога' });
    expect(phone.hero()).toMatchObject({ notes: 'Дневник Миры', story: { history: 'Дорога' } });
    // The player has got up before the pause was over.
    phone.write('Дневник Миры. День второй');
    await again();
    expect(await texts(app, key)).toEqual({ notes: 'Дневник Миры. День второй', 'story.history': 'Дорога' });
    // What he erases himself is erased.
    phone.write('');
    await phone.settled();
    expect(await texts(app, key)).toEqual({ notes: '', 'story.history': 'Дорога' });
  });

  it('stay as they are when the same page has been in another campaign, and wait there for their table', async () => {
    const { app, player, key, phone } = await table(c => { c.notes = 'Дневник Миры'; c.story = { history: 'Дорога' }; });
    const { host } = phone, second = wizard(host, c => { c.notes = 'Другая дорога'; }), other = await setup(), profile = host.heroProfile(second, undefined, true);
    await lonely(other.gm);
    const there = ack(await other.player.send({ type: 'join', code: other.code, name: second.name, speed: profile.speed, color: colors[0], profile,
      source: { nickname: 'mira', exportedAt: second.updatedAt, character: host.campaignCharacter(second) } })).key!;
    const away = () => phone.line(other.app, other.player, there), back = async () => {
      await phone.line(app, player, key);
    };
    await away();
    await back();
    expect(await texts(app, key)).toEqual({ notes: 'Дневник Миры', 'story.history': 'Дорога' });
    expect(phone.hero()).toMatchObject({ notes: 'Дневник Миры', story: { history: 'Дорога' } });
    phone.cut(offline);
    phone.write('Дневник Миры. Без связи');
    phone.cut();
    await away();
    expect(await texts(app, key)).toMatchObject({ notes: 'Дневник Миры' });
    await back();
    expect(await texts(app, key)).toEqual({ notes: 'Дневник Миры. Без связи', 'story.history': 'Дорога' });
  });

  it('of the table stay when a home hero sits down on the same page again', async () => {
    const { app, key, phone } = await table(c => { c.notes = 'За столом'; }), own = await page();
    const { id } = phone.hero(), home = { ...phone.hero(), notes: 'Дома', story: { history: 'Из дома' } };
    own.host.useStore.setState({ chars: { [id]: home }, currentId: id });
    for (let time = 0; time < 2; time++) {
      const line = await connect(app);
      ack(await line.send({ type: 'login', key }));
      await own.line(app, line, key, { hero: home, all: false });
      expect(own.hero()).toMatchObject({ notes: 'За столом', story: { history: 'Из дома' } });
      expect(await texts(app, key)).toEqual({ notes: 'За столом', 'story.history': 'Из дома' });
      own.door.leave();
      own.host.leaveTable();
    }
  });
});

describe.skipIf(noSheet)('what is done with the sheet at the table', () => {
  it('a new name and a picture are seen by the GM, on the TV and by the other players, and what he writes is not', async () => {
    const { app, gm, tv, code, player, phone } = await table(c => { c.notes = 'Тайна Миры'; }), id = player.view.self!, friend = await connect(app);
    const portrait = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', { host } = phone;
    ack(await friend.send({ type: 'join', code, name: 'Лия', speed: 30, color: colors[1]! } as Command));
    expect(await phone.door.commit(c => { c.name = 'Мира Старшая'; c.portrait = portrait; })).toBeUndefined();
    host.useStore.getState().writeTexts(phone.hero().id, (c: Hero) => { c.appearance = { eyes: 'Серые' }; c.story = { history: 'Беглянка' }; });
    await phone.settled();
    for (const client of [gm, tv, friend]) {
      await until(() => expect(client.view.tokens.find(t => t.id === id)).toMatchObject({ name: 'Мира Старшая', portrait: expect.any(String) }));
      for (const word of ['Тайна', 'Серые', 'Беглянка']) expect(JSON.stringify(client.traffic)).not.toContain(word);
    }
    expect(await phone.door.commit(c => { c.portrait = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(200_000); })).toBe('Портрет слишком большой для стола. Выберите другой.');
    expect(phone.hero()).toMatchObject({ name: 'Мира Старшая', portrait });
  });

  it('the player lets go of a spell on himself from the sheet: the table ends what he holds and what it has done', async () => {
    const { phone, player } = await table(c => {
      c.concentration = 'blur'; c.concentrationSlot = 2;
      c.vitals = { effects: [{ id: 'blur', target: 'self', slot: 2, remaining: 60, concentration: true, cast: 1 }] };
    });
    expect([phone.hero().concentration, phone.hero().vitals.effects.length, player.view.sheet!.concentration?.id]).toEqual(['blur', 1, 'blur']);
    phone.host.endHold(phone.hero(), 'blur');
    await until(() => { phone.see(); expect([phone.hero().concentration, phone.hero().vitals?.effects ?? [], player.view.sheet!.concentration]).toEqual([null, [], null]); });
    expect(phone.host.useStore.getState().refusal).toBeNull();
  });

  it('a level above the one the GM has given is refused with the reason', async () => {
    const { phone } = await table();
    expect(await phone.door.commit(c => { c.classes[0].level = 6; })).toBe('Новый уровень за столом даёт мастер');
    expect(phone.hero().classes[0].level).toBe(5);
  });
});

describe.skipIf(noSheet)('a weapon is called the same in the sheet, by the GM and on the shared screen', () => {
  const written = (client: Client) => client.view.sheet!.inventory![0]!.own?.name;
  let foe = '';
  async function strike(gm: Client, player: Client) {
    ack(await gm.send({ type: 'turn', id: player.view.self! } as Command));
    ack(await play(player, player.view.self!, c => c.category === 'attack' && !!c.weapon, { targets: [foe] }));
    return gm.view.outcome?.label ?? gm.view.prompts?.[0]?.label;
  }
  it('when it gets a new name at the table, alone or with the rest of the sheet', async () => {
    const { gm, player, phone } = await table(c => { c.inventory = [sword({ stats: { name: 'Вдова' } })]; });
    foe = ack(await gm.send({ ...monsterDetails('ogre')!.mob, type: 'add', hidden: false, at: { x: me(player.view).x + 1, y: me(player.view).y } } as Command)).id!;
    expect(await phone.door.commit(c => { c.inventory[0].stats = { name: 'Медвежья смерть' }; })).toBeUndefined();
    expect([written(player), phone.hero().inventory[0].stats.name]).toEqual(['Медвежья смерть', 'Медвежья смерть']);
    expect(await phone.door.commit(c => { c.inventory[0].stats = { name: 'Вдова' }; c.base.str = 14; })).toBeUndefined();
    expect([written(player), await strike(gm, player)]).toEqual(['Вдова', 'Вдова']);
  });
});

describe.skipIf(noSheet)('a rest at the table', () => {
  it('comes into the sheet at the common end, on every page, and goes back with the undo', async () => {
    const seat = await table(c => { c.exhaustion = 2; }), { gm, player, phone } = seat, before = numbers(phone.hero());
    await say(player, { kind: 'call', what: 'long' });
    const result = answer(phone, player.view, { prepare: others(phone.hero()) });
    expect(numbers(phone.hero())).toEqual(before);
    await say(player, result);
    expect(player.view.rest!.phase).toBe('over');
    phone.see();
    const rested = numbers(phone.hero()), max = phone.host.derive(phone.hero()).hpMax.value;
    expect(rested).toMatchObject({ hp: { current: max, temp: 0 }, slots: Array(9).fill(0), dice: { 6: 2 }, used: 0, spells: ['mage-armor', 'burning-hands'], rest: 8 * 3600 });
    expect(phone.hero().exhaustion).toBe(1);

    await damage(gm, player, 9);
    await say(player, { kind: 'call', what: 'short' });
    await say(player, { kind: 'die', rest: player.view.rest!.id, die: 6, roll: { face: 4 } });
    await say(player, answer(phone, player.view));
    phone.see();
    expect(numbers(phone.hero()).dice).toEqual({ 6: 3 });
    for (const expected of [undefined, rested, before]) {
      ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
      phone.see();
      if (expected) expect(numbers(phone.hero())).toEqual(expected);
    }
    expect(phone.hero().exhaustion).toBe(2);
    // An edit after a rest that has been taken back is counted from the same hero.
    expect(await phone.door.commit(c => { c.base.cha = 16; })).toBeUndefined();
    const { phone: other } = await another(seat);
    expect(numbers(other.hero())).toEqual(before);
    expect(other.hero().base.cha).toBe(16);
  });

  // PHB, «Подмога»: максимум и текущие хиты больше на 5, ячейка выше даёт ещё по 5.
  it('keeps the gain of «Подмога» over an edit of the sheet in the middle of it, and loses it once with the spell', async () => {
    const { gm, player, phone } = await table(), hits = () => { phone.see(); return [me(player.view).health, phone.hero().hp.current, phone.host.derive(phone.hero()).hpMax.value]; };
    const [{ current, max }] = hits() as [{ current: number; max: number }], id = player.view.self!;
    ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [id], from: id, what: { known: 'aid', slot: 3 } } } as Command));
    const grown = [{ current: current + 10, max: max + 10, temp: 0 }, current + 10, max + 10];
    expect(hits()).toEqual(grown);
    expect(await phone.door.commit(c => { c.base.cha = 16; })).toBeUndefined();
    expect(await phone.door.commit(c => { c.base.dex = 14; })).toBeUndefined();
    expect(hits()).toEqual(grown);
    ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: me(gm.view.self ? gm.view : player.view).effects!.map(e => e.uid) } } as Command));
    expect(hits()).toEqual([{ current, max, temp: 0 }, current, max]);
  });

  it('reaches a phone that was off all the time', async () => {
    const { app, gm, player, key } = await table(c => { c.exhaustion = 2; });
    await player.close();
    ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
    if (gm.view.rest!.phase === 'gather') ack(await gm.send({ type: 'rest', change: { kind: 'seat', rest: gm.view.rest!.id, hero: gm.view.rest!.heroes[0]!.id, as: 'ready' } }));
    expect(gm.view.rest!.phase).toBe('over');
    const later = await page(), back = await connect(app);
    ack(await back.send({ type: 'login', key }));
    await later.line(app, back, key);
    expect(numbers(later.hero())).toMatchObject({ slots: Array(9).fill(0), dice: { 6: 2 }, spells: ['magic-missile', 'mage-armor'] });
    expect(later.hero().exhaustion).toBe(1);
  });

  it('counts the dice and the recovered slots of a short rest', async () => {
    const { player, phone } = await table(c => { c.used = {}; });
    await say(player, { kind: 'call', what: 'short' });
    await say(player, { kind: 'die', rest: player.view.rest!.id, die: 6, roll: { face: 4 } });
    await say(player, answer(phone, player.view, { slots: [1, 1, 0, 0, 0] }));
    phone.see();
    expect(numbers(phone.hero())).toMatchObject({ hp: { current: 15 }, dice: { 6: 5 }, used: 1 });
    expect(phone.hero().slotsUsed.slice(0, 2)).toEqual([1, 0]);
  });

  // PHB RU p. 186: an hour is longer than a minute of the song and of somebody else's blessing.
  it.each(['the player', 'the GM', 'the GM, with the phone off'])('warns of everything it ends and tells the same afterwards, finished by %s', async by => {
    const phone = await page(), rules = phone.host;
    const { gm, player } = await sit(phone, wizard(rules, c => {
      c.classes[0].subclassId = 'bladesinging';
      c.toggles.bladesong = true;
      rules.markFeatureEffect(c, 'bladesinging-bladesong', 'Песнь клинка', 48);
      rules.markFeatureEffect(c, 'long-one', 'Долгое умение', 4 * 3600);
      rules.markSpellEffect(c, 'longstrider', 1);
    })), id = player.view.self!;
    const add = async (more: object) => ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [id], ...more } } as Command));
    await add({ what: { known: 'bless' } });
    await add({ what: { condition: 'poisoned' }, until: [{ rest: 'short' }] });
    await add({ what: { condition: 'blinded' } });
    // Н-7. TCE RU, с. 78. Песнь учитывается на самой фигуре. В подписях её бонус второй раз не нужен.
    const song = () => gm.view.tokens.find(t => t.id === id)!.effects?.filter(e => e.key === 'bladesinging-bladesong') ?? [];
    const labels = () => (gm.view.heroCards![id]!.effectLabels ?? []).map(e => e.name);
    const singing = () => {
      expect(labels()).toEqual(['Долгое умение']);
      expect(song()).toMatchObject([{ name: 'Песнь клинка', from: id, on: id, until: [{ edge: { at: 'turnStart', of: 'source' }, rounds: 8 }] }]);
      expect(gm.view.heroCards![id]!.ac).toBe(14);
    };
    singing();
    phone.see();
    const c = phone.hero(), ends = ['Благословение', 'Отравлен', 'Песнь клинка', 'Скороход'];
    const warned: string[] = phone.host.projectTableRest(c, phone.host.tableRestPlan(c, phone.host.derive(c), 'short'), []).ended;
    expect([...warned].sort()).toEqual(ends);

    if (by === 'the GM, with the phone off') await player.close();
    ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'short' } }));
    const { id: rest } = gm.view.rest!;
    if (by !== 'the GM, with the phone off') {
      await say(player, { kind: 'join', rest });
      if (by === 'the player') await say(player, answer(phone, player.view));
      else ack(await gm.send({ type: 'rest', change: { kind: 'finish', rest } }));
      expect(player.view.rest!.gains!.flatMap(g => g.what === 'ended' ? [g.name] : []).sort()).toEqual(ends);
    } else if (gm.view.rest!.phase === 'gather') ack(await gm.send({ type: 'rest', change: { kind: 'seat', rest, hero: id, as: 'ready' } }));
    expect(gm.view.rest!.phase).toBe('over');
    const note = gm.view.log!.find(e => e.cause === 'rest')!.notes!.find(line => line.startsWith('Мира: '))!;
    expect([...note.split('закончилось: ')[1]!.matchAll(/«(.+?)»/g)].map(m => m[1]).sort()).toEqual(ends);
    expect(labels()).toEqual(['Долгое умение']);
    expect(song()).toEqual([]);
    expect(gm.view.heroCards![id]!.ac).toBe(11);
    if (by !== 'the GM, with the phone off') {
      phone.see();
      expect(phone.hero().toggles.bladesong).toBeFalsy();
      expect(phone.hero().conditions).toEqual(['blinded']);
    }
    ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
    singing();
  });

  it('prepares a set of a cleric that has been changed at the table, and another phone has the sets', async () => {
    const boss = ['bane', 'command'], ready = (at: Page) => at.host.preparedNow(at.hero(), at.host.derive(at.hero()).casting[0]);
    const seat = await table(c => {
      Object.assign(c, { name: 'Норин', classes: [{ classId: 'cleric', level: 11, subclassId: 'life', hpRolls: [] }], hitDiceUsed: { 8: 4 }, used: {} });
      c.spells = ['bane', 'aid'].map(id => ({ id, classId: 'cleric', prepared: true }));
      c.spellSets = [{ id: 'boss', classId: 'cleric', name: 'Против босса', spells: boss }, { id: 'talk', classId: 'cleric', name: 'Разговоры', spells: ['command'] }];
    }), { gm, player, phone } = seat, { host } = phone;
    host.useStore.getState().writeSpellSets(phone.hero().id, (sets: Hero[]) => sets.map(set => set.id === 'talk' ? { ...set, spells: ['command', 'zone-of-truth'] } : set));
    await until(() => expect(phone.hero().spellSets[1].spells).toEqual(['command', 'zone-of-truth']));
    const { spellSets: sets } = phone.hero();
    expect(ready(phone)).toEqual(['bane', 'aid']);
    await say(player, { kind: 'call', what: 'long' });
    const chosen = host.applySet(phone.hero(), host.derive(phone.hero()).casting[0], sets[0]);
    await say(player, answer(phone, player.view, { prepare: chosen.spells }));
    phone.see();
    expect([ready(phone).sort(), phone.hero().spellSets]).toEqual([boss, sets]);
    const { phone: other } = await another(seat);
    expect([ready(other).sort(), other.hero().spellSets]).toEqual([boss, sets]);
    ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
    other.see();
    expect([ready(other), other.hero().spellSets]).toEqual([['bane', 'aid'], sets]);
  });
});

// The last in the file: the page without a browser stays till its end.
describe.skipIf(noSheet)('a window of the sheet', () => {
  const beside = (path: string) => import(/* @vite-ignore */ new URL('../' + path, sheet).href);
  /** A window that spends a coin, with the very waiting of the windows of the sheet, in a page without a browser. */
  async function purse() {
    const phone = await page(), { installPage, send: event, walk } = await beside('tools/snapshot/dom.ts');
    installPage();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const seat = await sit(phone, wizard(phone.host, c => { c.money.gp = 5; }));
    const [{ useCommit }, { act, createElement, useState }, { createRoot }] = await Promise.all([beside('src/ui/useCommit.tsx'),
      beside('node_modules/react/index.js'), beside('node_modules/react-dom/client.js')]);
    const root = createRoot(document.body);
    const Purse = () => {
      const [opened, show] = useState(true), { pending, status, send } = useCommit(phone.door.commit);
      return opened && createElement('dialog', null, status, createElement('button', { disabled: pending, onClick: () => send((c: Hero) => {
        if (c.money.gp < 1) return false;
        c.money.gp--;
        return true;
      }, 'Монет не осталось', () => show(false)) }, 'Отдать'));
    };
    act(() => root.render(createElement(Purse)));
    open.push(() => act(() => root.unmount()));
    const has = (tag: string) => walk(document.body).filter((e: any) => e.nodeName === tag);
    return { ...seat, press: () => act(async () => { event('click', has('BUTTON').at(-1)); }), settle: (check: () => void) => act(() => until(check)),
      opened: () => has('DIALOG').length > 0, told: () => has('DIALOG')[0]?.textContent ?? '', coins: () => phone.hero().money.gp };
  }

  it('closes when the table has taken the edit, and one press spends one coin', async () => {
    const { player, press, settle, opened, coins } = await purse();
    await press();
    await press();
    await settle(() => expect(opened()).toBe(false));
    expect([coins(), player.view.sheet!.money!.gp]).toEqual([4, 4]);
  });

  it('stays with the reason of the table, and nothing is spent', async () => {
    const { phone, press, settle, opened, coins, told } = await purse();
    phone.cut(offline);
    await press();
    await settle(() => expect(told()).toContain(offline));
    expect([opened(), coins()]).toEqual([true, 5]);
    phone.cut();
    await phone.settled();
    await press();
    await settle(() => expect(opened()).toBe(false));
    expect(coins()).toBe(4);
  });
});
