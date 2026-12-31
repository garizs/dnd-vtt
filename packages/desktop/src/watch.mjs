export const defaults = {
  ping: 2000, misses: 5,
  start: 180_000, perGiB: 300_000,
  delays: [0, 1000, 2000, 4000, 5000], falls: 3, within: 60_000, calm: 30_000,
  stop: 30_000, busy: 10_000,
};

/** Keeps one table process alive on one port. It knows nothing of the window, the folder and the browser.
 * spawn(port, { restarted?, saved? }) starts the process, repair(port, trouble) stands in for a table that does not open,
 * pick(start) chooses another port. Its page is { origin, link?, close() }, link is the address for the GM.
 * open() and retry() work again after the repair page, with a clean count of falls.
 * saved is the check before an update by an earlier process that never became ready: its full copy, or null when there was
 * nothing to copy. A process that gets it does not check again. */
export function createWatch({ spawn, repair, pick = start => start(0), say = () => {}, online = () => {}, entered = () => {}, limits }) {
  const limit = { ...defaults, ...limits };
  let child, port, page, saved, up = false, over = false, stopping, wake = () => {};
  let falls = [], tries = 0;
  const links = [];

  const tell = (proc, type) => proc.send?.({ type }, () => {});
  const pause = ms => new Promise(done => {
    const timer = setTimeout(done, ms);
    wake = () => { clearTimeout(timer); done(); };
  });
  const check = () => { if (over) throw Object.assign(Error('Стол остановлен.'), { code: 'STOPPED' }); };

  /** One process, from its start to { origin }, { busy }, { trouble } or {} for a death without a word. */
  function live(at, restarted) {
    return new Promise(resolve => {
      const proc = child = spawn(at, { ...(restarted && { restarted }), ...(saved !== undefined && { saved }) });
      const result = {};
      let missed = 0, working = true, leaving = false, deadline, beat, calm, gone = false;
      const kill = () => proc.kill('SIGKILL');
      const within = ms => { clearTimeout(deadline); deadline = setTimeout(kill, ms); };
      const leave = () => { leaving = working = true; within(limit.stop); };
      const receive = {
        checked(message) { saved = message.saved; },
        ready({ origin }) {
          if (result.origin) return;
          clearTimeout(deadline);
          result.origin = origin;
          port = Number(new URL(origin).port);
          working = false;
          up = true;
          calm = setTimeout(() => { falls = []; tries = 0; }, limit.calm);
          // Unanswered pings are counted, not the time: after the sleep of the computer this timer fires only once.
          beat = setInterval(() => {
            if (working || over) return;
            if (missed >= limit.misses) return kill();
            missed++;
            tell(proc, 'ping');
          }, limit.ping);
          links.forEach(() => tell(proc, 'link'));
          resolve({ origin, saved });
          saved = undefined;
        },
        pong() { missed = 0; },
        long({ bytes }) {
          if (leaving) return;
          working = true;
          within(limit.start + limit.perGiB * bytes / 2 ** 30);
        },
        idle() {
          if (leaving) return;
          working = !up;
          missed = 0;
          if (up) clearTimeout(deadline);
          else within(limit.start);
        },
        // After these two the table leaves by itself.
        busy(message) { result.busy = { port: message.port }; leave(); },
        broken({ trouble }) { result.trouble = trouble; leave(); },
        online({ n }) { online(n); },
        // The player presses the same button again. The table has already dealt with this fault by itself.
        skipped() { falls = []; tries = 0; },
        link({ url }) { links.shift()?.(url); },
        entered() { entered(); },
      };
      function end() {
        if (gone) return;
        gone = true;
        clearTimeout(deadline);
        clearTimeout(calm);
        clearInterval(beat);
        up = false;
        child = undefined;
        if (!result.origin) return resolve(result);
        if (!over) void fallen(result.trouble).catch(error => { if (!over) say('Не удалось перезапустить стол. ' + error.message); });
      }
      within(limit.start);
      proc.on('message', message => receive[message.type]?.(message));
      // 'exit' may come before the last message, 'close' waits for the channel. Without a process there is neither.
      proc.once('close', end);
      proc.on('error', () => { if (proc.pid === undefined) end(); });
    });
  }

  /** Counts a fall. The answer is the reason not to start again. A fall before ready does not grow old: such a start may
   * take longer than the whole window, and only calm work or open() forgets it. */
  function fell(early) {
    const now = performance.now();
    falls = falls.filter(fall => fall.early || now - fall.at < limit.within);
    falls.push({ at: now, early });
    if (falls.length >= limit.falls) return { kind: 'loop', game: 'home', message: 'Стол трижды подряд остановился при запуске.' };
    say('Стол перезапускается…');
    return undefined;
  }
  const rest = () => pause(limit.delays[Math.min(tries++, limit.delays.length - 1)]);

  /** The table or the repair page on this port. Only a taken port and stop() are errors. */
  async function raise(at, restarted) {
    for (;;) {
      check();
      const result = await live(at, restarted);
      check();
      if (result.origin) return result;
      if (result.busy) throw Object.assign(Error('Порт занят.'), { code: 'EADDRINUSE', syscall: 'listen', port: result.busy.port });
      const trouble = result.trouble ?? fell(true);
      if (trouble) return mend(at, trouble);
      await rest();
      restarted = Date.now();
    }
  }

  async function mend(at, trouble) {
    const opened = await repair(at, trouble);
    if (over) await opened.close();
    check();
    page = opened;
    // A table that has never opened yet starts here after the repair.
    port ??= Number(new URL(page.origin).port);
    // Nobody is at the table until it opens again.
    online(0);
    say('Стол не открывается. ' + trouble.message);
    for (const done of links.splice(0)) done(page.link ?? page.origin);
    return { origin: page.origin, trouble };
  }

  /** The table died after it had been open. */
  async function fallen(trouble) {
    trouble ??= fell(false);
    if (trouble) {
      try { return await mend(port, trouble); }
      catch (error) { if (error.code !== 'EADDRINUSE') throw error; }
      return mend(0, trouble);
    }
    await rest();
    return again(true);
  }

  /** Starts on the same port, or on another one while a different program holds it. The answer is that of raise. */
  async function again(fall) {
    const before = port;
    let until;
    const start = at => raise(at, fall ? Date.now() : undefined);
    for (let told = false; ;) {
      try {
        const result = await start(before);
        if (!result.trouble) say('Стол снова работает.');
        return result;
      } catch (error) { if (error.code !== 'EADDRINUSE') throw error; }
      // Долгий запуск процесса ещё не означает, что адрес был занят всё это время.
      // Даём прежнему порту освободиться с первого EADDRINUSE.
      until ??= performance.now() + limit.busy;
      if (performance.now() >= until) {
        try {
          const result = await pick(start);
          if (result.trouble) return result;
          if (port === before) say('Стол снова работает.');
          else {
            say('Порт занят другой программой. Новый адрес ' + result.origin);
            say('Введите M и нажмите Enter, чтобы открыть стол мастера. Игрокам нужен новый QR.');
          }
          return result;
        } catch (error) {
          if (error.code !== 'EADDRINUSE') throw error;
          // The port was named by the user or belongs to the certificate: there is no other address to offer.
          if (!told) say('Порт ' + (error.port ?? before) + ' занят другой программой. Стол откроется, когда он освободится.');
          told = true;
        }
      }
      await pause(told ? limit.delays.at(-1) : limit.delays[1] ?? limit.delays[0]);
    }
  }

  async function leavePage() {
    await page?.close();
    page = undefined;
    falls = [];
    tries = 0;
  }

  return {
    async open(at) {
      await leavePage();
      return raise(at);
    },
    /** The repair is done: the usual start at the same address. Nothing when the program is being closed. */
    async retry() {
      try {
        await leavePage();
        return await again(false);
      } catch (error) { if (!over) throw error; }
    },
    /** A one-time address for the GM, or the repair page. It waits for a table that is on its way back. */
    link() {
      if (over) return Promise.resolve(undefined);
      if (page) return Promise.resolve(page.link ?? page.origin);
      return new Promise(done => {
        links.push(done);
        if (up) tell(child, 'link');
      });
    },
    stop() {
      if (stopping) return stopping;
      over = true;
      wake();
      for (const done of links.splice(0)) done(undefined);
      const proc = child;
      return stopping = Promise.all([page?.close(), proc && new Promise(done => {
        const timer = setTimeout(() => proc.kill('SIGKILL'), limit.stop);
        proc.once('close', () => { clearTimeout(timer); done(); });
        tell(proc, 'stop');
      })]).then(() => {});
    },
  };
}
