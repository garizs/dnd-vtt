// The road of a hero between home and the table, without a browser: the personal sheet with every book, the sheet of the
// table with the SRD alone and the real server, joined by nothing but files.
//
//   node tools/sheet/hero-road.mjs            a quarter of a minute, everything stays in a temporary folder
//
// dnd-sheet has to lie beside this checkout. What the windows look like is for spikes/server/hero-live.ts to say.
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../../packages/server/src/app.ts';
import { liveHeroes, marksOf } from '../../spikes/server/hero-live-heroes.ts';
import { differences } from '../../spikes/server/hero-live.ts';
import { Seat } from '../../spikes/server/seat.ts';
import { openSheet } from '../../spikes/server/sheet-heroes.ts';

const folder = mkdtempSync(join(tmpdir(), 'vtt-road-')), started = performance.now();
const say = text => console.log(((performance.now() - started) / 1000).toFixed(1).padStart(5) + ' с  ' + text);
const plain = value => JSON.parse(JSON.stringify(value));

// ── Two browsers: the sheets are different programs with storages of their own ──

const [homeSheet, tableSheet] = await Promise.all([openSheet(false), openSheet(true)]);
const storages = { home: new Map(), table: new Map() };
let browser = 'table';
const localStorage = {
  getItem: key => storages[browser].get(key) ?? null, setItem: (key, text) => { storages[browser].set(key, String(text)); },
  removeItem: key => { storages[browser].delete(key); }, key: i => [...storages[browser].keys()][i] ?? null, get length() { return storages[browser].size; },
};
const parts = ['/src/state/store.ts', '/src/table/heroHome.ts', '/src/table/heroFile.ts', '/src/rules/character.ts', '/src/rules/derive.ts'];
const H = Object.assign({}, ...await Promise.all(parts.map(path => homeSheet.load(path))));
const T = Object.assign({}, ...await Promise.all([...parts, '/src/table/host.ts'].map(path => tableSheet.load(path))));
const { createSeatedHero } = await tableSheet.load(resolve(import.meta.dirname, '../../packages/web/sheet/seated-hero.ts').replaceAll('\\', '/'));
const { createShelf } = await tableSheet.load(resolve(import.meta.dirname, '../../packages/web/sheet/hero-records.ts').replaceAll('\\', '/'));
// Only now: while they are loaded, the components take a window for a whole browser.
globalThis.window = { localStorage, addEventListener() {} };
Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true });

/** Everything at home is done at once, so the storage is that of home for a moment. */
function atHome(act) {
  browser = 'home';
  try { return act(H); } finally { browser = 'table'; }
}
const homeHero = id => plain(H.useStore.getState().chars[id]);
const edit = (id, change) => atHome(() => H.useStore.getState().update(id, change));
const saveAtHome = id => atHome(() => H.writeHeroFile(H.useStore.getState().chars[id]));
/** «Открыть файл» at home. */
const openAtHome = text => atHome(() => {
  const { characters: [hero], quarantined, saved, noTexts } = H.openFile(text);
  assert.deepEqual(quarantined, []);
  return { hero, saved, noTexts };
});

// ── A phone at the table ──

const waitFor = async (what, ready) => {
  for (const until = Date.now() + 15_000; ; await delay(15)) {
    const value = ready();
    if (value) return value;
    if (Date.now() > until) throw Error('Не дождались: ' + what);
  }
};
let origin, gmKey;
/** The page with the hero, the same way as Session.tsx keeps him. */
function pageOf(seat, key, brought) {
  let line = {}, off, lose = false;
  const { useStore, seatHero, leaveTable } = T, shown = () => { const { seated, chars } = useStore.getState(); return seated ? chars[seated.id] : undefined; };
  const door = createSeatedHero({
    send(command, done, fail) {
      void seat.try(command).then(reply => {
        see();
        if (lose) { lose = false; fail?.('lost'); }
        else if (reply.type === 'ack') done?.(reply.id, reply);
        else fail?.(reply.reason);
      });
    },
    async fetch(view, path, init = {}) {
      if (off) throw Error('offline');
      return fetch(origin + '/api/table/hero' + path, { ...init, headers: { authorization: 'Bearer ' + key, 'x-hero-root': view.sheet.root + ' ' + view.sheet.epoch,
        ...(init.body && { 'content-type': 'application/json' }) } });
    },
    shown, show: seatHero, brought: () => brought, shelf: createShelf(localStorage), changed() {}, fit: async picture => picture,
    wait: (ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
  });
  function see() { door.see({ view: seat.view, line, closed: off }); }
  const clock = setInterval(see, 20);
  return {
    seat, key, door, hero: () => plain(shown()),
    ready: () => waitFor('герой со стола на телефоне', () => { see(); return door.kept && shown()?.id === seat.view.sheet?.characterId; }),
    network(on) { off = on ? undefined : 'Нет связи со столом.'; see(); },
    loseNext() { lose = true; },
    /** The key opens another hero now: his line is a new one. */
    async follow() {
      const { characterId } = await waitFor('место у другого героя', () => seat.view.sheet);
      line = {};
      await waitFor('другой герой на экране', () => { see(); return shown()?.id === characterId; });
    },
    write: text => { useStore.getState().writeNotes(shown().id, text); door.see(); },
    save: () => T.writeHeroFile(shown()),
    leave() { clearInterval(clock); door.leave(); door.close(); leaveTable(); seat.close(); },
  };
}
/** The way in with a file, as the form sends it. */
async function enter(text, nickname, code) {
  const { character: c, exportedAt, transferId } = T.readGameFile(text), profile = { ...plain(T.heroProfile(c, undefined, true)), transferId }, seat = new Seat(origin);
  const { key, admission } = await seat.send({ type: 'join', code, name: profile.name, speed: profile.speed, color: '#68dcca', profile, portrait: c.portrait,
    source: { nickname, exportedAt, character: T.campaignCharacter(c) } });
  return pageOf(seat, key, admission?.character ? undefined : { hero: c, all: false });
}
/** Another phone: only the code and the nickname. */
async function comeBack(nickname, code) {
  const seat = new Seat(origin), { key } = await seat.send({ type: 'returnHero', code, nickname });
  return pageOf(seat, key);
}

// ── What must be the same ──

/** Every field that travels. The books are cut anew by every program for what it lacks: that he opens proves them. A blow
 * or an answer readied on one device, the mark of the last rest and the number of a file stay where they are. */
const heroIn = c => {
  const hero = Object.fromEntries(Object.entries(plain(c)).filter(([name]) => T.heroFields[name].goes === 'file' && name !== 'supplement'));
  // What is switched off and what has never been switched on is the same.
  return { ...hero, toggles: Object.fromEntries(Object.entries(hero.toggles).filter(([, on]) => on)) };
};
/** The hero of a file is exactly this one, whichever program has written it and whichever reads. */
function same(shown, text, where) {
  const { hero } = where === 'home' ? openAtHome(text) : T.readHeroFile(text);
  assert.deepEqual(differences(heroIn(hero), heroIn(shown)), [], where === 'home' ? 'Дома не тот герой, что в файле' : 'За столом не тот герой, что в файле');
}
/** The spells of friends upon him, with the names of the friends. */
const helped = c => (c.vitals?.active ?? []).filter(e => e.key === 'bless').map(e => e.from).sort();

const { app, gm: secret, origin: address } = await createApp({ root: folder, db: join(folder, 'road.sqlite'), port: 0, address: '127.0.0.1' });
[origin, gmKey] = [address, secret];
const gm = new Seat(origin);
let phone, ally;
try {
  await gm.send({ type: 'login', key: gmKey });
  const { mira: drawn, lev } = await liveHeroes({ portraits: true }), { id, vitals: { active: [{ from: friend }] } } = JSON.parse(drawn.text);
  atHome(() => { for (const { text } of [drawn, lev]) H.addHero(H.openFile(text).characters[0]); });
  let file = saveAtHome(id);
  same(homeHero(id), file, 'home');
  assert.deepEqual(marksOf(drawn.text).filter(word => !/-(?:turn|ready|ready-response)-zq$/.test(word) && !file.includes(word)), [], 'В файл не попали записи');

  const code = gm.view.invite.slice(-4), heroes = () => gm.view.tokens.filter(t => t.kind === 'hero').map(t => t.name).sort();
  const named = async name => { await gm.settle(); return gm.view.tokens.find(t => t.name === name); };
  ally = await enter(saveAtHome('live-lev'), 'Борис', code);
  await ally.ready();
  ally.leave();
  const fight = async on => { await gm.send({ type: 'turn', id: on ? (await named('Лев')).id : null }); };
  await fight(true);
  phone = await enter(file, 'Аня', code);
  await phone.ready();
  same(phone.hero(), file, 'table');
  say('Мира вошла файлом посреди боя, вторая после Льва, такой, какой ушла из дома');

  for (const way of ['replace', 'copy']) {
    const { hero } = T.readHeroFile(file);
    assert.deepEqual(await phone.door.file(way, way === 'copy' ? { ...T.renumbered(hero), name: 'Мира (копия)' } : hero, 1), { why: 'После боя' });
  }
  await fight(false);
  phone.network(false);
  assert.deepEqual(await phone.door.file('replace', T.readHeroFile(file).hero, 1), { why: 'Нет связи со столом.' });
  phone.network(true);
  await phone.ready();
  say('В бою и без связи замены и копии нет, причина названа');

  const done = async work => assert.equal(await work, undefined);
  // ── Three times there and back ──
  const { id: figure } = await named('Мира'), sizes = [];
  for (const n of [1, 2, 3]) {
    // At the table: a wound, the blessing of Lev, the edits of the player, a level by the word of the GM.
    const { healthRevision: revision = 0 } = await named('Мира');
    await gm.send({ type: 'health', id: figure, revision, change: { kind: 'damage', amount: n } });
    // Till she fails a saving throw she holds a spell, PHB 2014 p. 203. Until the answer there is neither an edit nor another hero.
    if (homeHero(id).concentration) {
      const question = await waitFor('вопрос о концентрации', () => { void gm.settle(); return gm.view.prompts?.[0]; });
      if (n === 1) assert.match((await phone.door.file('replace', T.readHeroFile(file).hero, 1)).why, /Стол ждёт ответа/);
      await gm.send({ type: 'answerPrompt', id: question.to, prompt: question.id, choice: question.choices[0].id, context: gm.view.locationId });
    }
    await gm.send({ type: 'effect', change: { kind: 'add', targets: [figure], what: { known: 'bless' }, from: (await named('Лев')).id, until: [{ minutes: 10 }] } });
    if (n === 2) {
      await gm.send({ type: 'level', change: { kind: 'grant', heroes: [figure] } });
      await phone.seat.settle();
      // The die of hit points is not thrown yet and the new spells are not chosen: the player has been called away.
      await done(phone.door.commit(c => { c.classes[0].level = 6; c.classes[0].hpRolls.push(null); }));
      assert.equal(phone.hero().classes[0].level, 6);
    }
    await done(phone.door.commit(c => { c.inventory.find(item => item.uid === 'mira-staff').stats = { name: 'Посох ' + n }; c.money.gp += n; }));
    await done(phone.door.commit(c => { c.companions.raven.order = 'Лететь за столом ' + n; }));
    phone.write(phone.hero().notes + '\nЗа столом, вечер ' + n);
    await phone.ready();
    const away = phone.save();
    same(phone.hero(), away, 'table');
    assert.deepEqual(helped(phone.hero()).slice(-1), ['Лев'], 'Имя того, кто благословил');

    // At home.
    const { hero: came, noTexts } = openAtHome(away);
    assert.equal(noTexts, undefined);
    atHome(() => H.replaceHero(came));
    same(homeHero(id), away, 'home');
    assert(atHome(() => H.earlierHeroes(id)).length >= Math.min(n, 3), 'Прежний герой дома пропал');
    assert(homeHero(id).notes.endsWith('За столом, вечер ' + n) && homeHero(id).portrait, 'Дневник и портрет доехали');
    edit(id, c => {
      c.notes += '\nДома, день ' + n;
      c.story.bonds = 'Письмо ' + n;
      c.inventory.push({ uid: 'home-' + n, baseId: 'torch', magicId: null, custom: null, qty: n, equipped: false, attuned: false, notes: 'Из дома ' + n });
      c.slotsUsed = [n, 0, 1, 0, 0, 0, 0, 0, 0];
      c.hp.current = 20 + n;
      if (n === 3) { c.classes[0].level = 7; c.classes[0].hpRolls = [null, 4, 5, 3, 6, 2, 5]; }
    });
    file = saveAtHome(id);
    sizes.push(file.length);

    // And back. The answer of the table is lost once: the same press again changes nothing.
    const { hero, saved } = T.readHeroFile(file);
    phone.write(phone.hero().notes + '\nНабрано перед самой заменой');
    if (n === 1) {
      phone.loseNext();
      assert.match((await phone.door.file('replace', hero, saved)).why, /Стол не ответил/);
    }
    await done(phone.door.file('replace', hero, saved));
    await phone.ready();
    same(phone.hero(), file, 'table');
    assert((await phone.door.past('notes')).some(day => day.text.endsWith('Набрано перед самой заменой')), 'Последние слова прежнего героя пропали');
    assert.deepEqual([(await named('Мира')).id, heroes()], [figure, ['Лев', 'Мира']], 'Место за столом');
    // Ивар has blessed her at home, Лев every evening: each keeps his name, and nobody else is called.
    assert.deepEqual(helped(phone.hero()), [friend, ...Array(n).fill('Лев')], 'Кто помог герою');
    // Another phone shows the same hero, by the nickname alone or with an old file: nothing of it gets there by itself.
    phone.leave();
    phone = n === 3 ? await enter(away, 'Аня', code) : await comeBack('Аня', code);
    await phone.ready();
    same(phone.hero(), file, 'table');
    say(`Круг ${n}: стол → дом → стол, герой каждый раз ровно из файла. Уровень ${phone.hero().classes[0].level}, файл ${Math.round(file.length / 1024)} КиБ`);
  }
  // A number of an effect would grow by a tail at every crossing.
  const uids = c => c.vitals.active.map(e => e.uid);
  assert(uids(phone.hero()).every(uid => uid.split('|').length <= 2), 'Номера эффектов растут: ' + uids(phone.hero()).join(', '));
  assert(Math.max(...sizes) - Math.min(...sizes) < 64 * 1024, 'Файл растёт от поездок: ' + sizes);

  // ── A copy ──
  const { hero, saved } = T.readHeroFile(file), copy = { ...T.renumbered(hero), name: T.copyName(hero.name, [{ name: 'Мира' }, { name: 'Лев' }]) };
  phone.loseNext();
  assert.match((await phone.door.file('copy', copy, saved)).why, /второго героя от этого не будет/);
  await done(phone.door.file('copy', copy, saved));
  await phone.follow();
  await phone.ready();
  assert.equal(phone.hero().id, copy.id);
  assert.deepEqual(differences(heroIn({ ...copy, vitals: undefined }), heroIn({ ...phone.hero(), vitals: undefined })), []);
  assert.deepEqual([helped(phone.hero()), uids(phone.hero())], [helped(copy), uids(copy)]);
  await gm.settle();
  assert.deepEqual(heroes(), ['Лев', 'Мира', 'Мира (копия)']);
  assert.equal((await phone.door.file('copy', hero, saved)).taken, true);
  atHome(() => H.addHero(H.openFile(file).characters[0]));
  assert.deepEqual(Object.values(H.useStore.getState().chars).map(c => c.name).sort(), ['Лев', 'Мира', 'Мира (копия)']);
  say('Копия за столом и дома: ответ потерян, повтор второго героя не сделал, прежняя Мира в кампании');

  // ── A file without the books ──
  const bare = JSON.parse(file);
  delete bare.character.supplement;
  const words = 'В файле нет книг для подкласса героя. Сохраните файл заново в личном листе.';
  assert.throws(() => T.readHeroFile(JSON.stringify(bare)), error => {
    assert.deepEqual([error.message, error.who.name, error.who.level], [words, 'Мира', 7]);
    return true;
  });
  same(homeHero(id), JSON.stringify(bare), 'home');
  say('Файл без книг: стол называет причину и чей он, дом со своими книгами открывает');

  // ── The file of the GM ──
  await gm.settle();
  const given = await fetch(origin + '/api/table/hero/file?id=' + figure, { headers: { authorization: 'Bearer ' + gmKey } });
  assert.equal(given.status, 200);
  const text = await given.text(), { hero: byGm, noTexts } = openAtHome(text);
  assert.equal(noTexts, true);
  assert.deepEqual([byGm.name, byGm.hp, byGm.money, byGm.slotsUsed, byGm.classes], [hero.name, hero.hp, hero.money, hero.slotsUsed, hero.classes]);
  const own = marksOf({ notes: hero.notes, story: hero.story, appearance: hero.appearance, player: hero.player, things: hero.inventory.map(item => item.notes) });
  assert(own.length > 10);
  assert.deepEqual(own.filter(word => text.includes(word) || JSON.stringify(gm.view).includes(word)), [], 'Записи игрока у мастера');
  say('«Сохранить в файл» у мастера: те же числа, записей игрока нет');

  assert.deepEqual([...storages.table].filter(([, value]) => value.includes('Мира')), [], 'Телефон записал героя к себе');
  say('Готово');
} finally {
  phone?.leave();
  gm.close();
  await app.close();
  await Promise.all([homeSheet.close(), tableSheet.close()]);
  rmSync(folder, { recursive: true, force: true });
}
