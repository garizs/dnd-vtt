// The page in place of a table that does not open. It works while the table is down: plain node:http, one page without files.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { activeGame, inspect, offersFor, openNext, rebuild } from '@vtt/server/rebuild.ts';
import { momentWord } from '@vtt/server/saves-api.ts';
import { dayOf } from '@vtt/shared/table/saves.ts';
import { serveHttps } from './https.mjs';
import { lockProfile } from './lock.mjs';

const bodyLimit = 4096;
/** The browser on this computer may have the TV or a player's page open as well. */
const shared = /^\/(?:display|play|j|sheet)(?:\/|$)/;

/* ── Words ── */
const escape = text => String(text).replace(/[&<>"']/g, sign => `&#${sign.charCodeAt(0)};`);
const plural = (n, one, few, many) => {
  const tens = n % 100, ones = n % 10;
  return n + ' ' + (tens > 10 && tens < 20 ? many : ones === 1 ? one : ones > 1 && ones < 5 ? few : many);
};
function earlier(at, last) {
  const minutes = Math.round((last - at) / 60_000), hours = Math.round(minutes / 60);
  if (minutes < 1) return 'меньше чем на минуту';
  if (minutes < 60) return 'на ' + plural(minutes, 'минуту', 'минуты', 'минут');
  return 'на ' + (hours < 48 ? plural(hours, 'час', 'часа', 'часов') : plural(Math.round(hours / 24), 'день', 'дня', 'дней'));
}
const kinds = {
  auto: 'Автосохранение', own: 'Своё сохранение', fight: 'Перед боем', fought: 'После боя', scene: 'Перед переходом', rest: 'Перед отдыхом',
  level: 'Перед новым уровнем', file: 'Перед файлом героя', delete: 'Перед удалением', return: 'Перед возвратом', left: 'Игроки ушли',
  closed: 'Закрыли программу', switched: 'Открыли другую кампанию', update: 'Перед обновлением программы',
};
const clock = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
function dayTitle(day) {
  const today = dayOf(Date.now()), before = new Date(today + 'T12:00');
  before.setDate(before.getDate() - 1);
  if (day === today) return 'Сегодня';
  return new Date(day + 'T12:00').getTime() === before.getTime() ? 'Вчера'
    : date.format(new Date(day + 'T12:00')) + (day.slice(0, 4) === today.slice(0, 4) ? '' : ' ' + day.slice(0, 4));
}
const placeOf = ({ about }) => !about ? 'прежняя версия программы'
  : [about.scene, about.round !== undefined ? 'раунд ' + about.round : about.gather && 'сбор инициативы'].filter(Boolean).join(', ');
const heroesOf = ({ about }) => (about?.heroes ?? [])
  .map(({ name, hp, dead }) => dead ? name + ': погиб' : hp ? `${name} ${hp.current}/${hp.max}` : name).join(', ');
const lineOf = row => [clock.format(row.at), row.kind === 'own' && row.name || kinds[row.kind], placeOf(row)].filter(Boolean).join(' · ');

/* ── The page ── */
const style = `
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 16px 12px; background: #101617; color: #f4f1e9; font: 15px/1.45 Inter, system-ui, sans-serif; overflow-wrap: anywhere; }
main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; width: min(560px, 100%); padding: 18px 18px 20px; border: 1px solid #7d6a48; border-radius: 14px; background: #121a25; }
h1, h2, h3, p, ul { margin: 0; }
h1 { font: 700 20px/1.3 Lora, Georgia, serif; }
h2, summary { font: 700 16px/1.25 Lora, Georgia, serif; }
h3 { margin-top: 12px; color: #aabbd0; font: 600 13px/1.3 Inter, system-ui, sans-serif; }
small { color: #aabbd0; font-size: 13px; line-height: 1.35; }
small[data-tone] { color: #efcf97; }
.moment { display: grid; gap: 2px; padding: 10px 12px; border-radius: 10px; background: #0c1219; }
.moment b { font-weight: 600; }
.error { padding: 7px 11px; border-radius: 10px; background: #3a2120; color: #ff9d8a; }
[role=status]:empty { display: none; }
[role=status] { color: #efcf97; scroll-margin-block: 16px; }
button { flex: none; min-height: 44px; padding: 5px 18px; border: 1px solid #3a4759; border-radius: 9px; background: #0f1620; color: inherit; font: 600 14px/1.25 Inter, system-ui, sans-serif; cursor: pointer; touch-action: manipulation; }
button:hover { border-color: #7d6a48; }
main > button { justify-self: start; }
button.primary { min-height: 46px; border-color: #ebcb91; background: #ebcb91; color: #241c12; font-size: 15px; }
button:focus-visible, summary:focus-visible { outline: 2px solid #efcf97; outline-offset: 2px; }
button:disabled { opacity: .55; cursor: progress; }
details, section { border-top: 1px solid #2c3849; }
summary { padding: 12px 0; cursor: pointer; }
section { padding-top: 12px; }
details > p { margin-bottom: 12px; }
.list { max-height: 44dvh; overflow-y: auto; scrollbar-width: thin; }
ul { padding: 0; list-style: none; }
li { display: flex; align-items: center; gap: 12px; padding: 9px 2px; }
li + li { border-top: 1px solid #2c3849; }
li > div { flex: 1; display: grid; gap: 2px; min-width: 0; }
li b { font: 600 14px/1.3 Inter, system-ui, sans-serif; font-variant-numeric: tabular-nums; }
.aside { width: auto; max-width: 900px; border: 0; background: none; text-align: center; }
.aside h1 { font-size: clamp(22px, 4vw, 64px); }
.aside p { color: #aabbd0; font-size: clamp(16px, 2vw, 32px); }
@media (max-width: 420px) { main > button { justify-self: stretch; } details > button { width: 100%; } li { gap: 8px; } li button { padding-inline: 12px; } }
`;
/* The page is made again by the server each time, so the script only sends the press and asks whether the table is back.
 * An answer that was asked for before the press says nothing about it. */
const script = `
const page = document.documentElement, status = document.querySelector('[role=status]');
let waiting = 'busy' in page.dataset, silent = 0;
// The answer stands at the top, and the button may be far below it.
history.scrollRestoration = 'manual';
function lock(word) {
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  if (status) status.textContent = word;
}
async function ask() {
  const waited = waiting;
  try {
    const answer = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (answer.ok) return location.reload();
    const word = answer.headers.get('x-repair');
    silent = 0;
    if (word) { waiting = true; lock(decodeURIComponent(word)); }
    else if (waited) return location.reload();
  } catch {
    if (waited) lock(++silent < 60 ? 'Запускаем стол…' : 'Стол ещё не ответил. Большая кампания открывается несколько минут. Проверьте окно программы.');
  }
  setTimeout(ask, 1000);
}
addEventListener('click', async ({ target }) => {
  const button = target.closest('button[data-act]');
  if (!button) return;
  const { act, id } = button.dataset;
  lock(button.dataset.wait);
  status?.scrollIntoView({ block: 'nearest' });
  try { await fetch('/api/repair', { method: 'POST', cache: 'no-store', body: JSON.stringify({ key: page.dataset.key, act, id }) }); } catch {}
  waiting = true;
});
setTimeout(ask, 1000);
`;

function documentOf(nonce, body, { key, busy } = {}) {
  return `<!doctype html>
<html lang="ru"${key ? ` data-key="${key}"` : ''}${busy ? ' data-busy' : ''}><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Стол</title><style nonce="${nonce}">${style}</style></head><body>${body}<script nonce="${nonce}">${script}</script></body></html>`;
}
const waitingPage = '<main class="aside"><h1>Мастер чинит стол</h1><p>Страница вернётся сама</p></main>';

const collecting = 'Собираем копию…', starting = 'Запускаем стол…', switching = 'Открываем кампанию…';
const button = (act, id, words, { wait = collecting, label, primary } = {}) =>
  `<button type="button"${primary ? ' class="primary"' : ''} data-act="${act}"${id ? ` data-id="${escape(id)}"` : ''} data-wait="${wait}"${label ? ` aria-label="${escape(label)}"` : ''}>${words}</button>`;
const lacks = row => (row.missing?.length ? `<small data-tone="note">Без карт: ${escape(row.missing.join(', '))}</small>` : '')
  + (row.only ? '<small data-tone="note">Только во второй папке</small>' : '');
function copyList(rows) {
  const days = Map.groupBy(rows, row => row.day);
  return [...days].map(([day, rows]) => `<h3>${escape(dayTitle(day))}</h3><ul>${rows.map(row => {
    const heroes = heroesOf(row);
    return `<li><div><b>${escape(lineOf(row))}</b>${heroes && `<small>${escape(heroes)}</small>`}${lacks(row)}</div>${
      button('copy', row.id, 'Продолжить', { label: 'Продолжить с копии от ' + momentWord(row.at) })}</li>`;
  }).join('')}</ul>`).join('');
}

/* Copies may lie where nobody can read them now, and the GM may play without them. What is promised here the table keeps: the numbers
 * of the game that begins anew go on from after those copies, see rebuild.ts. */
const back = unseen => unseen.length > 1 ? 'когда папки вернутся' : unseen[0] === 'first' ? 'когда папка снова прочитается' : 'когда папка вернётся';
function withoutCopies({ kind, maybeWhole }, unseen) {
  const many = unseen.length > 1, unknown = unseen.includes('settings');
  const kept = kind === 'missing' ? '. ' : `: ${maybeWhole ? 'нынешний' : 'испорченный'} файл останется в папке damaged. `;
  const words = unknown ? 'Копии могли остаться во второй папке. Играть можно и без них' + kept
      + 'Когда найдёте папку, игру из неё можно открыть отдельной кампанией: «Кампании», «Открыть из папки с копиями».'
    : `Копии могли остаться в ${many ? 'этих папках' : 'этой папке'}. Играть можно и без ${many ? 'них' : 'неё'}${kept}`
      + `К${back(unseen).slice(1)}, её копии появятся в «Сохранениях».`.replace('её', many ? 'их' : 'её');
  return { title: unseen.join() === 'second' ? 'Папки больше нет' : 'Играть без этих копий', words };
}
/** Above the other campaigns. The first file holds the list of them, so it is put together before any of them opens. */
function otherNote({ kind, maybeWhole }, { copies, failed, unseen }) {
  const own = maybeWhole ? 'Если файл этой кампании так и не откроется, она ' : 'Повреждённая ';
  if (copies.length) return own + (maybeWhole ? 'продолжится с последней копии.' : 'тоже вернётся в список, с последней копии.');
  if (!failed) return own + (maybeWhole ? 'начнётся заново.' : 'останется в списке и начнётся заново.');
  return own + (unseen.includes('settings') ? 'начнётся заново, без прежних копий.'
    : `начнётся заново, а её копии появятся в «Сохранениях», ${back(unseen)}.`);
}

/** What the GM reads and presses. offer: { copies, others, open, newer }, with failed and unseen if there are no copies because they could
 * not be read. open: another campaign was being played. newer: there may be later copies than the first one. */
function masterPage(trouble, game, offer, error) {
  const { kind, last, name, maybeWhole } = trouble, { copies, others, open, failed, unseen, newer } = offer, [latest, ...rest] = copies;
  const parts = [`<h1>${escape(trouble.message)}</h1>`];
  if (open) parts.push(`<p>${escape(`Открыта была «${open.name}»` + (open.trouble ? '. ' + open.trouble : ', её файл цел.'))}</p>`);
  // Two campaigns are named here, so the copy tells whose it is.
  const whose = name ? `кампании «${name}»` : 'первой кампании';
  if (error) parts.push(`<p class="error" role="alert">${escape(error)}</p>`);
  if (failed) parts.push(`<p class="error">${escape('Не удалось прочитать копии. ' + failed)}</p>`);
  const again = primary => button('retry', '', 'Попробовать ещё раз', { wait: starting, primary });
  const anew = primary => button('anew', '', 'Начать заново', { wait: 'Начинаем заново…', primary });
  const folded = (title, words) => `<details${error ? ' open' : ''}><summary>${title}</summary><p>${escape(words)}</p>${anew()}</details>`;
  const none = `Копий ${open ? whose : 'этой кампании'} нет.`;
  const status = '<p role="status"></p>';
  // The words of a newer file already tell what to do.
  if (kind === 'newer') parts.push(status);
  else if (kind === 'loop') parts.push(again(true), status);
  else if (latest) {
    const heroes = heroesOf(latest), before = last !== undefined && last >= latest.at ? `, это ${earlier(latest.at, last)} раньше` : '';
    const copy = `Есть копия ${open ? whose + ' ' : ''}от ${momentWord(latest.at)}${before}.`;
    const moment = `<div class="moment"><b>${escape(placeOf(latest))}</b>${heroes && `<small>${escape(heroes)}</small>`}${lacks(latest)}${
      newer ? `<small data-tone="note">${escape(newer)}</small>` : ''}</div>`;
    // A file that may be whole is worth another try before anything takes its place.
    parts.push(...maybeWhole ? ['<p>Файл может быть цел.</p>', again(true), status,
      `<p>${escape(copy)} Если файл так и не откроется, продолжить можно с неё: нынешний останется в папке damaged.</p>`, moment, button('copy', latest.id, 'Продолжить с копии')]
      : [`<p>${escape(copy)} Продолжить с неё?</p>`, moment, button('copy', latest.id, 'Продолжить', { primary: true }), newer ? again() : '', status]);
  } else if (failed) {
    const { title, words } = withoutCopies(trouble, unseen);
    parts.push(maybeWhole ? '<p>Файл может быть цел.</p>' : '', again(true), status, folded(title, words));
  } else if (maybeWhole) {
    parts.push('<p>Файл может быть цел.</p>', again(true), status,
      folded('Файл так и не открывается', none + ' Можно начать её заново: нынешний файл останется в папке damaged.'));
  } else {
    parts.push(`<p>${escape(none)} Начать её заново?${kind === 'missing' ? '' : ' Испорченный файл останется в папке damaged.'}</p>`, anew(true), status);
  }
  const older = kind === 'loop' ? copies : rest;
  const saves = !older.length ? '' : `<details${error || kind === 'loop' ? ' open' : ''}><summary>${kind === 'loop' ? 'Копии раньше' : 'Другие копии'}</summary><div class="list">${copyList(older)}</div></details>`;
  const note = game !== 'home' || kind === 'loop' ? '' : `<small>${escape(otherNote(trouble, offer))}</small>`;
  const games = !others.length ? '' : `<section><h2>Другие кампании</h2>${note}<div class="list"><ul>${others.map(({ id, name, at }) =>
    `<li><div><b>${escape(name)}</b>${at === undefined ? '' : `<small>${escape(momentWord(at))}</small>`}</div>${
      button('open', id, 'Открыть', { wait: switching, label: 'Открыть: ' + name })}</li>`).join('')}</ul></div></section>`;
  // The campaign that was open must not get lost under the copies of another one.
  parts.push(...open ? [games, saves] : [saves, games]);
  return `<main>${parts.join('')}</main>`;
}
const busyPage = (trouble, word) => `<main><h1>${escape(trouble.message)}</h1><p role="status">${escape(word)}</p></main>`;

/* ── The server ── */
async function bodyOf(req) {
  const parts = [];
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > bodyLimit) return undefined;
    parts.push(part);
  }
  return Buffer.concat(parts).toString();
}
/** The reason goes on after a colon. An answer of the system in English stays as it is. */
const reasonOf = ({ message }) => /^[А-ЯЁ][а-яё ]/.test(message) ? message[0].toLowerCase() + message.slice(1) : message;

/** Holds the port and the addresses of a table that does not open. Buttons are only for the browser of this computer.
 * read(main, game) tells the copies or why they cannot be read, the other campaigns and which of those was open, fix(main, game, id)
 * puts one together from a copy or, without an id, from nothing, check(main, game) throws if a file is still not good,
 * pass(main, game) tells the table which campaign to open, retry() starts the table again. ticket: the one-time address the GM comes in by, the table will accept it too.
 * secure: { origin, port, cert, key } of the table with a certificate. */
export async function createRepair({
  port, hosts, home, trouble, retry, say = () => {}, read = offersFor, fix = rebuild, pass = openNext,
  check = (main, game) => inspect(main, game, { whole: true }), ticket, secure,
}) {
  const main = join(home, 'rehearsal.sqlite');
  // The watchman does not know which campaign was open when the table fell.
  const playing = trouble.kind === 'loop' ? activeGame(main) : undefined, game = playing?.id ?? trouble.game;
  /** newer: the first file holds the list, and nothing here may touch it. */
  const nothing = { copies: [], others: [] }, closed = trouble.kind === 'newer';
  let offer, word = '', error = '', key = randomBytes(24).toString('hex'), work = Promise.resolve(), closing, bound = port;
  const reading = (closed && game === 'home' ? Promise.resolve(nothing) : read(main, game)).then(
    found => {
      offer = closed ? { copies: [], others: found.others, open: found.open } : { unseen: ['first'], ...found };
    },
    cause => { offer = { ...nothing, failed: cause.message, unseen: ['first'] }; });

  /** Nobody else writes into this folder meanwhile, not even a table that is still closing. */
  async function alone(run) {
    let lock;
    try { lock = await lockProfile(home, 'table', 10_000); }
    catch (cause) { throw Error('Прежний стол ещё закрывается. Подождите минуту и повторите.', { cause }); }
    try { await run(); } finally { await lock.close(); }
  }
  /** Whatever was open before, the table opens what the button stands by. */
  const mend = id => alone(async () => {
    await fix(main, game, id);
    await pass(main, game);
  });
  function answers() {
    try { check(main, 'home'); return true; } catch { return false; }
  }
  /** The work behind a button, if the page has offered it. */
  function jobOf({ act, id }) {
    if (!offer) return;
    const { copies, others, failed, newer } = offer, { kind, maybeWhole } = trouble;
    const failure = 'Не удалось собрать копию: ', row = act === 'copy' && copies.find(row => row.id === id);
    if (row) return { word: collecting, failure, done: 'Собрана копия от ' + momentWord(row.at) + '.', run: () => mend(id) };
    if (act === 'retry' && (kind === 'loop' || kind !== 'newer' && (failed || newer || maybeWhole))) return { word: starting, run() {} };
    if (act === 'anew' && !copies.length && (kind === 'damaged' || kind === 'missing')) {
      return { word: 'Начинаем заново…', failure: 'Не удалось начать заново: ', run: () => mend('') };
    }
    if (act === 'open' && others.some(row => row.id === id)) return { word: switching, failure: 'Не удалось открыть кампанию: ',
      run: () => alone(async () => {
        // The list of campaigns is in the broken file. One that answers by now is not replaced: the GM has not asked for that.
        if (game === 'home' && kind !== 'loop' && !(maybeWhole && answers())) await fix(main, game, copies[0]?.id ?? '');
        await pass(main, id);
      }) };
  }
  function start(job, sent) {
    word = job.word;
    error = '';
    work = (async () => {
      // The answer goes out before its server closes.
      await sent;
      try {
        await job.run();
        if (job.done) say(job.done);
        return true;
      } catch (cause) {
        error = job.failure + reasonOf(cause);
        say(error);
        key = randomBytes(24).toString('hex');
        word = '';
        return false;
      }
    })();
    void work.then(async ready => {
      if (!ready) return;
      await close();
      await retry();
    }).catch(cause => say('Не удалось запустить стол. ' + cause.message));
  }

  async function press(req, res, own) {
    const end = status => res.writeHead(status).end();
    if (!own || req.headers.origin !== 'http://' + req.headers.host) return end(403);
    const body = await bodyOf(req);
    if (body === undefined) return end(413);
    let command;
    try { command = JSON.parse(body); } catch { return end(400); }
    if (typeof command !== 'object' || command?.key !== key) return end(403);
    // Pressed twice, or in two windows: the same work.
    if (word) return end(202);
    if (closing) return end(503);
    const job = jobOf(command);
    if (!job) return end(409);
    start(job, new Promise(done => res.once('close', done)));
    end(202);
  }
  async function answer(req, res) {
    const path = req.url.split('?', 1)[0], { host } = req.headers;
    // The address of the socket, not of a header. The name must be ours as well: another site can lead its own one here.
    const own = !req.socket.encrypted && req.socket.remoteAddress === '127.0.0.1' && [`127.0.0.1:${bound}`, `localhost:${bound}`].includes(host);
    const nonce = randomBytes(16).toString('base64');
    for (const [name, value] of Object.entries({
      'Cache-Control': 'no-store', Connection: 'close', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    })) res.setHeader(name, value);
    if (path === '/api/health') {
      const busy = word || (offer ? '' : 'Ищем копии…');
      if (own && busy) res.setHeader('X-Repair', encodeURIComponent(busy));
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, repair: true }));
    }
    if (req.method === 'POST') return press(req, res, own);
    const master = own && !shared.test(path);
    // Usually the copies are read by then, and the page comes whole at once.
    if (master && !offer) await Promise.race([reading, new Promise(done => setTimeout(done, 2000))]);
    res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(!master ? documentOf(nonce, waitingPage)
      : word || !offer ? documentOf(nonce, busyPage(trouble, word || 'Ищем копии…'), { key, busy: true })
      : documentOf(nonce, masterPage(trouble, game, offer, error), { key }));
  }

  const servers = [];
  function handle(req, res) {
    answer(req, res).catch(cause => {
      say('Страница починки не ответила. ' + cause.message);
      res.destroy();
    });
  }
  function stop() {
    return Promise.all(servers.map(server => new Promise(done => {
      server.close(() => done());
      server.closeAllConnections();
    })));
  }
  try {
    for (const host of hosts) {
      const server = createServer(handle);
      server.on('upgrade', (_, socket) => socket.destroy());
      await new Promise((ok, fail) => server.once('error', fail).listen(bound, host, ok));
      servers.push(server);
      bound = server.address().port;
    }
  } catch (cause) {
    await stop();
    throw cause;
  }
  // The phones wait behind the certificate. Without it the GM still has the page.
  if (secure) try { servers.push(await serveHttps({ server: servers[0] }, secure)); }
  catch (cause) { say('Страница починки не открылась по HTTPS. ' + cause.message); }

  /** Waits for the work: a file half put together must not be left behind. */
  const close = () => closing ??= work.then(stop).then(() => {});
  const origin = 'http://127.0.0.1:' + bound;
  return { origin, link: origin + (ticket ? '/gm/open/' + ticket : ''), close };
}
